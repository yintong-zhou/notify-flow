# AI integration prompt

<!-- Maintainers: the "API contract" below copies docs/api-reference*.md on purpose (the prompt must be self-contained); update both together. -->

Paste the prompt below into a coding agent (Claude Code, Codex, Antigravity…) opened on your app's repository. The agent analyses the app, shows a plan, wires Notify Flow into the backend, writes tests and, if needed, walks you through deploying Notify Flow. There is no shared instance: each person deploys their own, in their own Cloudflare account, and the agent connects your app to that one. You only do the interactive steps (Cloudflare login, secrets, API key), so credentials never end up in the conversation. For the manual route, see the [web app integration guide](web-app-integration.md).

````markdown
# Integrate notify-flow into my app

You are a coding agent working on this repository. Your job is to integrate **notify-flow** into this app's backend and to do almost all of the work yourself. notify-flow is a transactional email service on Cloudflare Workers that sends over SMTP (Gmail, Microsoft 365 or any other SMTP server), with or without a paid domain. The code is at https://github.com/yintong-zhou/notify-flow. It is self-hosted, with no shared public instance: this app must use MY OWN deployment, in MY OWN Cloudflare account.

I want to do as little as possible. Only ask me what you can't find out on your own, one question at a time, and reply in my language.

## Non-negotiable rules

- `NOTIFY_FLOW_URL` is the URL of the Worker I deployed in my own Cloudflare account. Never use or suggest someone else's deployment: not the author's, not a URL found in docs, examples or the notify-flow repository. If I don't have my own instance yet, create it with the "Service setup" section.
- notify-flow is called ONLY from the backend: a server, an API route or a serverless function. Never from the frontend. The key never goes into client code or into `NEXT_PUBLIC_*`, `VITE_*`, `REACT_APP_*` or similar variables.
- NEVER ask me to paste the `nf_…` API key or SMTP passwords into the chat. Create placeholders and tell me which file or secret manager to write them in myself. If a key ends up in the chat anyway, tell me to have it regenerated.
- Don't add dependencies: use the HTTP client the project already has (fetch, requests, net/http…).
- Never log the variables you send (especially links with tokens) or the key. Logs only get the returned `id` and the error code.
- Verification and password reset tokens stay in my app: they are generated and checked here, single-use and expiring (30 minutes for a reset). notify-flow only receives the finished link.
- Before changing any file, show me a short plan and wait for my "ok": a single one for the whole plan.

## API contract (source of truth)

`POST {NOTIFY_FLOW_URL}/v1/email/send`
- Headers: `Authorization: Bearer {NOTIFY_FLOW_API_KEY}`, `Content-Type: application/json`, `Idempotency-Key: <1-255 characters, unique per user action>`
- Body: `{"template": "...", "to": "a single address", "locale": "it" | "en" | "pt-BR" | "zh-CN", "variables": { ... }}`. `variables` holds strings only, and exactly the variables the template declares.
- Success: `200 {"id":"msg_…","status":"submitted"}`. `submitted` means the SMTP server accepted the message, not that it reached the inbox.
- Error: `{"error":{"code":"…","message":"…"}}`

| Outcome | What to do |
|---|---|
| 400 `validation_error` / `invalid_json` / `invalid_variables` | It's a bug: don't retry |
| 401 `unauthorized` | Wrong configuration (URL or key) |
| 404 `template_not_found` | The template doesn't exist |
| 404 `event_not_found` | Only with `/v1/notifications`: the event has no mapping |
| 413 `payload_too_large` | Body over 256 KB |
| 429 `rate_limited` | Retry after at least 60 s with the SAME Idempotency-Key |
| 500 | Retry later with the SAME key |
| 502 `smtp_failed` (includes `id`) | No automatic retry. Send again only if the user asks again, with a NEW key |
| Timeout or network error | Retry with the SAME key |

- HTTP client timeout: at least 30 s, because the service retries the SMTP send before answering.
- Limits: 60 requests per minute per app; 5 emails per hour to the same recipient with the same template.

Built-in templates (`appName` is always required):

| Flow | Template | Built-in event | Variables | Idempotency-Key |
|---|---|---|---|---|
| Sign-up | `welcome` | `user.welcome` | appName, name | `welcome:<userId>` |
| Email verification | `verify-email` | `auth.email_verification` | appName, name, verifyUrl | `verify:<userId>:<tokenId>` |
| Password reset | `password-reset` | `auth.password_reset` | appName, name, resetUrl | `reset:<userId>:<tokenId>` |
| Password changed | `password-changed` | `auth.password_changed` | appName, name | `pwchanged:<userId>:<timestamp>` |
| New sign-in | `login-alert` | `auth.login_alert` | appName, name, device, ipAddress, time | `login:<sessionId>` |
| Generic notice | `generic-notification` | `notification.generic` | appName, title, message | `notice:<eventId>` |

Custom templates: `PUT /v1/templates/{name}/{locale}` with `{"subject","html","text","variables":[...]}`. Placeholders are written `{{name}}`, and each one must appear in `variables`. `GET /v1/templates` returns the list.

Optional variants. Use the plain synchronous `/v1/email/send` unless I ask for one of these:
- **Async:** add `Prefer: respond-async`. The answer is `202 {"id","status":"queued"}`, and the service retries SMTP up to 5 times over about 50 minutes. Read the outcome with `GET /v1/email/{id}`. On `503 queue_unavailable`, retry later with the SAME key.
- **By event:** `POST /v1/notifications` with `{"event":"auth.password_reset","recipient":{"email":"…","locale":"it"},"data":{…}}`. The service picks the template mapped to the event. Responses, limits and Idempotency-Key are the same, and a key is shared with `/v1/email/send`. Remap events with `PUT /v1/events/{event}` and `{"template":"…"}`.

Web Push (opt-in: the notify-flow operator must enable it for this app, otherwise `503 push_not_configured` or `403 push_disabled`). Use it only if I ask for push notifications:
- `GET /v1/push/public-key` → `{"public_key"}`, the `applicationServerKey` for the browser.
- `PUT /v1/push/subscriptions` with `{"user_id","subscription"}` (the browser's `PushSubscription.toJSON()`) → `204`. `user_id` is 1-128 characters. Only the 10 newest devices per user are kept. `400 unsupported_push_service` for an unknown push host.
- `DELETE /v1/push/subscriptions` with exactly one of `{"endpoint"}` or `{"user_id"}` → `204`. It works even when push is off.
- `POST /v1/push/send` with `{"user_id","template":"new-message","locale","variables":{"appName","sender"},"url":"/chat/42","tag":"chat-42"}` (`url` and `tag` optional, `tag` is `^[A-Za-z0-9_-]{1,32}$`, `url` is a path starting with a single `/`). Each variable value is 1-64 characters. Same `Idempotency-Key` rules. Success: `200 {"id":"psh_…","status":"submitted","devices":n}`. `404 no_subscriptions` means the user has no device: ignore it. `429` means drop the push. `502 push_failed` is not worth retrying. A notification carries no user-written text.
- Limits: 600 requests per minute per app on `/v1/push/*` (separate from the email limit), and 60 pushes per hour per user and conversation.
- Do not send a push when the user already has that conversation open and focused: use the app's realtime channel only. The service worker must always call `showNotification` in its `push` handler.

## Procedure

### 1. Analysis (without asking me anything)

Explore the repository and summarise in at most 10 lines:
- language and framework, where the backend lives, how it loads environment variables and secrets (.env, Vercel, Docker, wrangler…);
- any existing email code (nodemailer, SMTP, SendGrid, Resend…) to replace;
- the flows that should send email: sign-up, verification, password reset, password change, new sign-in, other;
- where the user's language and name are stored;
- the test framework in use.

If the app has no backend (static frontend or SPA only), stop: explain it to me and suggest the simplest option for my platform, such as an API route or a serverless function.

### 2. Do I already have notify-flow?

Ask me: "Have you already deployed your own notify-flow in your Cloudflare account, and do you have its URL and an API key for this app?"
- Yes: go to step 3.
- No: walk me through the "Service setup" section below, then come back here.

### 3. Plan

List the files you will create or change, and which event you will wire to which template. Wait for my "ok".

### 4. Implementation

1. Add `NOTIFY_FLOW_URL`, `NOTIFY_FLOW_API_KEY` and `NOTIFY_FLOW_APP_NAME` to `.env.example` (or the project's equivalent). Check that `.env` is in `.gitignore`.
2. Create ONE client module, `sendEmail({ template, to, variables, locale, idempotencyKey })`, that:
   - adds `appName`;
   - uses a 30 s timeout;
   - throws an error with the HTTP status and `code`;
   - reports clearly at startup if environment variables are missing.
3. Wire each flow to its template. Build the Idempotency-Key from stable ids, never from random values generated at retry time.
4. A failed send must not block the user's request: log the error and carry on. Password reset and sign-up must always answer the same way, whether or not the email is registered.
5. Map the user's language to `it`/`en`/`pt-BR`/`zh-CN` (only those your deployment's `LOCALES` var enables, when set), falling back to `en`. Pass `time` already formatted in the user's time zone and language.
6. If there is old email code, replace it. Ask me before removing dependencies and SMTP credentials that are no longer needed.
7. For emails without a built-in template, create an idempotent script (`scripts/notify-templates.*`) that uploads the custom templates with PUT in every language used. Fixed copy goes in the template; variables are only for data that changes.

### 5. Verification

- Write unit tests for the client module with mocked HTTP: success, 400, 429, 502 and timeout. Also check that the key never appears in logs.
- Run the project's existing tests, lint and typecheck, and fix whatever you break.
- Create `scripts/notify-smoke.*`: it sends `welcome` to the address passed as an argument, reading the URL and key from environment variables. Tell me to run it myself with my email and to check the spam folder too.

### 6. Final report

Show me a table with:
- the files changed;
- the wired flows (event → template);
- what I still have to do (e.g. set the secrets in production);
- a production checklist with ✅/❌: key in the backend only, Idempotency-Key on every send, timeout ≥ 30 s, correct retries, neutral answers, single-use expiring tokens, no sensitive data in logs, test send done.

Finally, tell me that an admin page to manage templates and see statistics can be added with this prompt: https://github.com/yintong-zhou/notify-flow/blob/main/docs/ai-management-page-prompt.md

## Service setup (only if I don't have it)

Steps marked "Me:" are mine; you run all the others, in a folder OUTSIDE this repository. This creates MY OWN instance: every resource goes into my Cloudflare account, and nothing depends on the author's deployment.

1. `git clone https://github.com/yintong-zhou/notify-flow && cd notify-flow && npm install && cp wrangler.jsonc.example wrangler.jsonc`
2. Me: if I have no Cloudflare account, I create one at https://dash.cloudflare.com/sign-up. Then `npx wrangler login` with my own account.
3. `npx wrangler d1 create notify-flow`, then copy the `database_id` into `wrangler.jsonc`, run `npm run db:migrate:remote` (confirm with `y`) and create the send queue with `npx wrangler queues create notify-flow-emails`. The deploy fails if the queue doesn't exist.
4. Ask me which provider I use and set the `vars` in `wrangler.jsonc`:
   - Gmail: `SMTP_PROVIDER: "gmail"`. It needs an app password (with 2-Step Verification on): https://support.google.com/accounts/answer/185833
   - Outlook / Microsoft 365: `SMTP_PROVIDER: "microsoft"`.
   - Other SMTP or my own domain: `SMTP_PROVIDER: "generic"` with `SMTP_HOST` and `SMTP_PORT` (465 TLS or 587 STARTTLS; port 25 is blocked on Workers).
   - A paid domain isn't required. If I use my own, remind me to set up SPF and DKIM with the provider, so emails don't land in spam.
5. Me: `npx wrangler secret put SMTP_USERNAME`, then the same for `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` and `SMTP_FROM_NAME`. With Gmail, `SMTP_FROM_EMAIL` must match `SMTP_USERNAME`.
6. `npm run deploy`. Give me my Worker's URL, `https://notify-flow.<my-subdomain>.workers.dev`, and check that `GET /health` answers `{"status":"ok"}`.
7. Me, in MY OWN terminal and not through you, because the key must not end up in the conversation: `npm run client:create -- <app-name> --remote`, optionally with `--from-name "<App name>"` so this app's emails show its own sender name (the address stays `SMTP_FROM_EMAIL`). I copy the key into my `.env` or secret manager. One key per app.
````
