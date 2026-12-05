import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { normalizeFromName } from "../src/security/from-name";
import { effectiveFromName, type QueuedEmail } from "../src/services/email-service";
import { handleQueue } from "../src/services/queue-consumer";
import { buildMessage, type MailMessage } from "../src/smtp/smtp-client";
import { adminCall, call, createClient, fakeQueue, recorder, setupAdmin } from "./helpers";

const unique = () => `from-${crypto.randomUUID()}@example.com`;
const welcome = () => ({ template: "welcome", to: unique(), variables: { appName: "Acme", name: "Mario" } });
const setFromName = (id: string, name: string | null) =>
  env.DB.prepare("UPDATE clients SET from_name = ? WHERE id = ?").bind(name, id).run();
const sendAs = async (key: string, path = "/v1/email/send", body: unknown = welcome()) => {
  const rec = recorder();
  expect((await call(path, { key, method: "POST", body }, rec.send)).status).toBe(200);
  return rec.messages[0];
};

describe("per-client From name", () => {
  it("uses the client's from_name and keeps the global address and Message-ID domain", async () => {
    const { id, key } = await createClient();
    await setFromName(id, "getstead");
    const msg = await sendAs(key);
    expect(msg).toMatchObject({ fromName: "getstead", from: "noreply@example.com", messageId: expect.stringMatching(/@example\.com$/) });
  });

  it("falls back to SMTP_FROM_NAME when from_name is NULL or empty", async () => {
    const { id, key } = await createClient();
    expect((await sendAs(key)).fromName).toBe("Notify Flow");
    await setFromName(id, "");
    expect((await sendAs(key)).fromName).toBe("Notify Flow");
    expect(effectiveFromName(null, "G")).toBe("G");
    expect(effectiveFromName("A", "G")).toBe("A");
  });

  it("gives two clients on the same deployment their own names, on events too", async () => {
    const a = await createClient("a");
    const b = await createClient("b");
    await setFromName(a.id, "App A");
    await setFromName(b.id, "App B");
    expect((await sendAs(a.key)).fromName).toBe("App A");
    const event = { event: "auth.password_reset", recipient: { email: unique() }, data: { appName: "B", name: "J", resetUrl: "https://b.test/r" } };
    expect((await sendAs(b.key, "/v1/notifications", event)).fromName).toBe("App B");
  });

  it("reads the name at send time on the async path", async () => {
    const { id, key } = await createClient();
    await setFromName(id, "Old name");
    const q = fakeQueue();
    const res = await call("/v1/email/send", { key, method: "POST", body: welcome(), headers: { Prefer: "respond-async" } }, undefined, {
      ...env,
      EMAIL_QUEUE: q.queue,
    });
    expect(res.status).toBe(202);
    await setFromName(id, "New name");
    const rec = recorder();
    const msg = { body: q.sent[0], ack: () => {}, retry: () => {} } as unknown as Message<QueuedEmail>;
    await handleQueue({ queue: "q", messages: [msg] } as unknown as MessageBatch<QueuedEmail>, env, rec.send);
    expect(rec.messages[0]).toMatchObject({ fromName: "New name", from: "noreply@example.com" });
  });
});

describe("normalizeFromName", () => {
  it("trims and accepts 1-64 characters, Unicode included", () => {
    expect(normalizeFromName("  getstead ")).toBe("getstead");
    expect(normalizeFromName("Café 商店")).toBe("Café 商店");
    expect(normalizeFromName("商".repeat(64))).toBe("商".repeat(64)); // characters, not UTF-8 bytes
  });

  it("rejects empty, too long, non-strings and control characters", () => {
    for (const bad of ["", "   ", "x".repeat(65), "x\r\nBcc: a@b.c", "a\tb", "a\u0000", "a\u007f", "a\u0085", 5, null]) {
      expect(normalizeFromName(bad)).toBeNull();
    }
  });
});

describe("From header encoding", () => {
  const decode = (header: string) =>
    [...header.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)))).join("");

  it("encodes non-ASCII, quotes and commas as RFC 2047 words, address untouched", () => {
    const name = 'Café, "Shop" 商店 — a long display name that needs folding';
    const msg: MailMessage = { from: "noreply@example.com", fromName: name, to: "u@example.com", messageId: "m@example.com", subject: "S", html: "h", text: "t" };
    const raw = buildMessage(msg);
    const header = raw.slice(0, raw.indexOf("\r\nTo:"));
    expect(header).toMatch(/^From: =\?UTF-8\?B\?/);
    expect(header.endsWith(" <noreply@example.com>")).toBe(true);
    expect(header).not.toMatch(/[",]|Caf/); // nothing raw: all of it sits inside base64
    expect(decode(header)).toBe(name);
  });
});

describe("POST /admin/api/client-from-name", () => {
  it("sets, clears and validates the name, and lists it", async () => {
    const cookie = await setupAdmin();
    const { id } = await createClient("named");
    const set = (from_name: unknown, client_id = id) => adminCall("client-from-name", { cookie, body: { client_id, from_name } });
    expect((await adminCall("client-from-name", { body: { client_id: id, from_name: "x" } })).status).toBe(401);

    expect((await set("  getstead  ")).status).toBe(204);
    const list = await (await adminCall("clients", { cookie })).json<any>();
    expect(list.default_from_name).toBe("Notify Flow");
    expect(list.clients.find((c: any) => c.id === id).from_name).toBe("getstead");

    for (const bad of ["x\r\nBcc: a@b.c", "x".repeat(65), 5]) {
      const res = await set(bad);
      expect(res.status).toBe(400);
      expect((await res.json<any>()).error.code).toBe("validation_error");
    }
    expect((await set("x", "cl_nope")).status).toBe(404);

    expect((await set(null)).status).toBe(204);
    const cleared = (await (await adminCall("clients", { cookie })).json<any>()).clients.find((c: any) => c.id === id);
    expect(cleared).not.toHaveProperty("from_name");
  });
});
