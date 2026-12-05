import { checkAdminLimit, checkIpLimit } from "../security/rate-limit";
import { pushConfigured } from "../push/crypto";
import { FROM_NAME_RULE, normalizeFromName } from "../security/from-name";
import { EMAIL_RE, invalid, readJson } from "../security/validation";
import { HttpError } from "../types";
import { CLEARED_COOKIE, createSession, hashPassword, requireSession, sameSecret, sessionHash, verifyPassword } from "./auth";
import { deliveries, logs, stats } from "./stats";

export type Handler = (req: Request, env: Env) => Promise<Response>;

const invalidCredentials = () => new HttpError(401, "invalid_credentials", "Invalid email or password");
const adminRow = (db: D1Database) =>
  db.prepare("SELECT email, password_hash FROM admin_user WHERE id = 1").first<{ email: string; password_hash: string }>();

// With SameSite=Strict this is the CSRF guard: a cross-site form cannot send JSON without a CORS preflight.
function requireJson(req: Request): void {
  if (!req.headers.get("Content-Type")?.startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Content-Type must be application/json");
  }
}

function parseEmail(value: unknown): string {
  if (typeof value !== "string" || value.length > 254 || !EMAIL_RE.test(value)) invalid("email must be a valid email address");
  return value.toLowerCase();
}

function parseNewPassword(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 256) invalid(`${field} must be 12-256 characters`);
  return value;
}

async function startSession(env: Env, status: number, email: string): Promise<Response> {
  return Response.json({ email }, { status, headers: { "Set-Cookie": await createSession(env.DB) } });
}

export const withSession =
  (handler: Handler): Handler =>
  async (req, env) => {
    await requireSession(req, env.DB);
    return handler(req, env);
  };

async function me(req: Request, env: Env): Promise<Response> {
  const admin = await adminRow(env.DB);
  if (!admin) return Response.json({ registered: false, logged_in: false });
  if (!(await sessionHash(req, env.DB))) return Response.json({ registered: true, logged_in: false });
  return Response.json({ registered: true, logged_in: true, email: admin.email });
}

async function setup(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  await checkAdminLimit(env, req);
  const body = await readJson(req);
  // Without ADMIN_SETUP_TOKEN, setup stays closed instead of open to anyone.
  if (!env.ADMIN_SETUP_TOKEN || typeof body.setup_token !== "string" || !(await sameSecret(body.setup_token, env.ADMIN_SETUP_TOKEN))) {
    throw new HttpError(403, "invalid_setup_token", "Invalid setup token");
  }
  const email = parseEmail(body.email);
  const hash = await hashPassword(parseNewPassword(body.password, "password"));
  // id is always 1 (CHECK in the schema): a second or concurrent setup hits the primary key and changes nothing.
  const { meta } = await env.DB.prepare(
    "INSERT INTO admin_user (id, email, password_hash, created_at) VALUES (1, ?, ?, unixepoch()) ON CONFLICT DO NOTHING",
  )
    .bind(email, hash)
    .run();
  if (meta.changes === 0) throw new HttpError(409, "already_registered", "The admin account already exists");
  return startSession(env, 201, email);
}

async function login(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  await checkAdminLimit(env, req);
  const { email, password } = await readJson(req);
  const admin = await adminRow(env.DB);
  if (!admin || typeof email !== "string" || typeof password !== "string" || password.length > 256) throw invalidCredentials();
  // Password first, always: the response time does not reveal whether the email matched.
  if (!(await verifyPassword(password, admin.password_hash)) || admin.email !== email.toLowerCase()) throw invalidCredentials();
  return startSession(env, 200, admin.email);
}

async function logout(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  const hash = await sessionHash(req, env.DB);
  if (hash) await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(hash).run();
  return new Response(null, { status: 204, headers: { "Set-Cookie": CLEARED_COOKIE } });
}

async function changePassword(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  await checkAdminLimit(env, req);
  const current = await requireSession(req, env.DB);
  const body = await readJson(req);
  const next = parseNewPassword(body.new, "new");
  const admin = await adminRow(env.DB); // null only if the row was deleted by hand while sessions remained
  if (!admin || typeof body.current !== "string" || body.current.length > 256 || !(await verifyPassword(body.current, admin.password_hash))) {
    throw invalidCredentials();
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE admin_user SET password_hash = ? WHERE id = 1").bind(await hashPassword(next)),
    env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash != ?").bind(current),
  ]);
  return new Response(null, { status: 204 });
}

const MAX_SQL_CHARS = 100_000;
const MAX_SQL_ROWS = 1000;

/** Any statement on D1, reads and writes: the session is the only gate. Neither the SQL nor D1's message is ever logged. */
async function runSql(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  const { sql } = await readJson(req);
  if (typeof sql !== "string" || !sql.trim() || sql.length > MAX_SQL_CHARS) invalid(`sql must be 1-${MAX_SQL_CHARS} characters`);
  let result: D1Result<Record<string, unknown>>;
  try {
    // With several statements D1 runs them all and returns the last one's rows.
    result = await env.DB.prepare(sql).all();
  } catch (e) {
    // For the admin's eyes: errorResponse logs the code and status, never the message.
    throw new HttpError(400, "sql_error", e instanceof Error ? e.message : "Query failed");
  }
  const { results, meta } = result;
  const rows = results.slice(0, MAX_SQL_ROWS);
  return Response.json({
    columns: rows[0] ? Object.keys(rows[0]) : [],
    rows,
    truncated: results.length > MAX_SQL_ROWS,
    meta: { changes: meta.changes, rows_read: meta.rows_read, rows_written: meta.rows_written, duration: meta.duration },
  });
}

async function clients(_req: Request, env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT id, name, created_at, push_enabled, from_name,
       (SELECT COUNT(*) FROM push_subscriptions s WHERE s.client_id = clients.id) AS push_devices
     FROM clients ORDER BY name`,
  ).all<{ id: string; name: string; created_at: number; push_enabled: number; push_devices: number; from_name: string | null }>();
  return Response.json({
    push_configured: pushConfigured(env),
    default_from_name: env.SMTP_FROM_NAME,
    // A NULL from_name is left out (undefined), so the key appears only for clients that set one.
    clients: results.map((c) => ({ ...c, push_enabled: c.push_enabled === 1, from_name: c.from_name ?? undefined })),
  });
}

/** Turning push off always works, even when the VAPID settings were removed; turning it on needs them. */
async function clientPush(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  const { client_id, enabled } = await readJson(req);
  if (typeof client_id !== "string" || !client_id || client_id.length > 128) invalid("client_id must be a client id");
  if (typeof enabled !== "boolean") invalid("enabled must be a boolean");
  if (enabled && !pushConfigured(env)) throw new HttpError(409, "push_not_configured", "Web Push is not configured on this service");
  const { meta } = await env.DB.prepare("UPDATE clients SET push_enabled = ? WHERE id = ?").bind(enabled ? 1 : 0, client_id).run();
  if (meta.changes === 0) throw new HttpError(404, "not_found", "Client not found");
  return new Response(null, { status: 204 });
}

/** Sets the client's From display name; null or "" clears it back to the global SMTP_FROM_NAME. */
async function clientFromName(req: Request, env: Env): Promise<Response> {
  requireJson(req);
  const { client_id, from_name } = await readJson(req);
  if (typeof client_id !== "string" || !client_id || client_id.length > 128) invalid("client_id must be a client id");
  let name: string | null = null;
  if (from_name !== null && from_name !== "") {
    name = normalizeFromName(from_name);
    if (name === null) invalid(FROM_NAME_RULE);
  }
  const { meta } = await env.DB.prepare("UPDATE clients SET from_name = ? WHERE id = ?").bind(name, client_id).run();
  if (meta.changes === 0) throw new HttpError(404, "not_found", "Client not found");
  return new Response(null, { status: 204 });
}

const ROUTES: Record<string, Record<string, Handler>> = {
  me: { GET: me },
  setup: { POST: setup },
  login: { POST: login },
  logout: { POST: logout },
  password: { POST: changePassword },
  stats: { GET: withSession(stats) },
  deliveries: { GET: withSession(deliveries) },
  logs: { GET: withSession(logs) },
  sql: { POST: withSession(runSql) },
  clients: { GET: withSession(clients) },
  "client-push": { POST: withSession(clientPush) },
  "client-from-name": { POST: withSession(clientFromName) },
};

/** `/admin/api/<route>`: the dashboard's JSON API. A session cookie authenticates it, never an API key. */
export async function handleAdmin(req: Request, env: Env, route: string): Promise<Response> {
  await checkIpLimit(env, req);
  // Object.hasOwn: "constructor" or "toString" must not resolve through the prototype.
  const methods = Object.hasOwn(ROUTES, route) ? ROUTES[route] : undefined;
  if (!methods) throw new HttpError(404, "not_found", "Route not found");
  if (!Object.hasOwn(methods, req.method)) {
    throw new HttpError(405, "method_not_allowed", `Allowed methods: ${Object.keys(methods).join(", ")}`);
  }
  const res = await methods[req.method](req, env);
  // Responses carry recipients and account data: never keep them in a browser or proxy cache.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
