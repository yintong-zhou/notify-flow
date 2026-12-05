import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FROM_NAME_RULE, normalizeFromName } from "../src/security/from-name.ts";

const usage = () => {
  console.error('Usage: npm run client:create -- <name> [--from-name "<sender display name>"] [--remote]');
  process.exit(1);
};

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { "from-name": { type: "string" }, remote: { type: "boolean" }, local: { type: "boolean" } } });
} catch {
  usage();
}
const [name, ...extra] = args.positionals;
if (!name || extra.length) usage();
const target = args.values.remote ? "--remote" : "--local";

const quote = (value) => `'${value.replaceAll("'", "''")}'`;
let fromName = "NULL";
if (args.values["from-name"] !== undefined) {
  const valid = normalizeFromName(args.values["from-name"]);
  if (valid === null) {
    console.error(`Invalid --from-name: ${FROM_NAME_RULE.replace("from_name ", "")}`);
    process.exit(1);
  }
  fromName = quote(valid);
}

const id = `cl_${randomUUID()}`;
const key = `nf_${randomBytes(32).toString("base64url")}`;
const keyHash = createHash("sha256").update(key).digest("hex");
const sql = `INSERT INTO clients (id, name, key_hash, from_name, created_at) VALUES ('${id}', ${quote(name)}, '${keyHash}', ${fromName}, unixepoch());`;

// Run wrangler through node directly: no shell, so the SQL argument is passed verbatim on every OS.
const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
execFileSync(process.execPath, [wrangler, "d1", "execute", "notify-flow", target, "--command", sql], { stdio: "inherit" });

console.log(`\nClient id: ${id}\nAPI key (shown only once, store it now): ${key}`);
