# AFA Model Router

A dependency-free Node.js 22 service that keeps model credentials and provider requests outside the AFA browser desktop.

## Current capabilities

- Authenticated `POST /v1/chat` endpoint and non-secret `GET /health` status.
- Ollama chat adapter (local by default).
- Gemini `generateContent` and DeepSeek chat-completions adapters.
- Configurable provider order, bounded request sizes, output-token limits, provider timeouts and per-IP request throttling.
- Automatic failover after provider/network errors.
- API credentials are read only from the service process environment and are never returned by health or chat responses.
- Exact-origin CORS allowlist; no wildcard CORS.
- Optional owner-password login with opaque, server-side sessions and `HttpOnly; Secure; SameSite=Strict` cookies.
- Session expiry after eight hours; sessions are memory-only and are invalidated on service restart.
- No third-party packages or install step.

## Important cost boundary

Ollama is the default local provider. Gemini and DeepSeek API calls may consume quota or incur charges depending on the account, model and current provider terms. They are therefore classified as **potentially billable**.

A remote provider is eligible only when BOTH conditions are true:

1. The service operator sets `AFA_ALLOW_PAID=true`.
2. The individual request includes `"paidApproval": true`.

The client flag cannot override the server setting. Keep `AFA_ALLOW_PAID=false` unless the owner deliberately enables remote requests. This is a technical approval gate, not a guarantee of a particular provider price or quota.

## Configure

Use Node.js 22 or newer. Set environment variables in the service host's secret manager or protected environment—not in `index.html`, browser storage, source control, or a public static site.

Required:

- `AFA_ROUTER_TOKEN`: random server-to-server bearer token, at least 32 characters. Never expose it to browser code.
- `AFA_LOGIN_PASSWORD_HASH`: optional scrypt password hash for browser sessions. Required to enable browser login.
- `OLLAMA_BASE_URL`: defaults to `http://127.0.0.1:11434`.
- `OLLAMA_MODEL`: defaults to `qwen2.5:0.5b`.

Optional settings:

- `AFA_ENABLE_OLLAMA=false` disables the local adapter; it is enabled by default.

Remote providers:

- `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-2.5-flash`).
- `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` (default `deepseek-chat`).
- `AFA_ALLOW_PAID=true` to enable the remote-provider gate.
- `AFA_PROVIDER_ORDER=ollama,gemini,deepseek`.
- `AFA_ALLOWED_ORIGINS=https://your-approved-hub.example` (comma-separated exact origins; required for browser login and cookie-authenticated requests).
- `AFA_COOKIE_SECURE=true` (default; set `false` only for isolated localhost development, never public use).
- `AFA_PROVIDER_TIMEOUT_MS=45000`, `AFA_MAX_OUTPUT_TOKENS=1024`.
- `HOST=127.0.0.1`, `PORT=8787`.

Start:

```sh
node services/model-router/router.mjs
```

The service binds to loopback by default. For remote access, put it behind a TLS reverse proxy and a same-origin authenticated API route, keep the origin allowlist exact, restrict network ingress, and keep the bearer token in the service environment. Do not expose the Node port directly to the public internet. The browser session endpoints do not make a public deployment safe by themselves; TLS, same-origin routing, ingress restrictions and an owner-managed password remain required.

Generate a scrypt password hash using Node.js (run locally in a trusted terminal; do not paste the password into chat):

```sh
node --input-type=module -e "import {randomBytes,scryptSync} from 'node:crypto'; const password=process.env.AFA_OWNER_PASSWORD; if(!password || password.length<12) throw Error('Set AFA_OWNER_PASSWORD (12+ chars)'); const salt=randomBytes(16).toString('hex'); console.log('scrypt

## API

`GET /health` returns service readiness and provider configured/enabled booleans only. It does not test provider credentials or make billable calls.

`POST /v1/session/login` accepts `{ "password": "..." }` from an approved Origin and sets an opaque `HttpOnly` session cookie. `GET /v1/session` reports whether that cookie is valid; `POST /v1/session/logout` invalidates it. Passwords are verified against a server-side scrypt hash and are never stored in browser storage. Login is limited to five attempts per IP per 15 minutes. Sessions expire after eight hours and are held in memory only.

`GET /v1/providers/health` requires either the server-to-server bearer token or a valid browser session.\n\n## Agent task API\n\nThe same authenticated boundary exposes a bounded prompt-only task runtime:\n\n- `POST /v1/tasks` with `{ \"prompt\": \"...\" }` returns `202` and a queued task.\n- `GET /v1/tasks` lists retained tasks.\n- `GET /v1/tasks/{id}` returns one task.\n- `POST /v1/tasks/{id}/cancel` requests cancellation.\n\nTasks run through the same free-first model router. The task API does not accept `paidApproval`, tool definitions, shell commands, file paths or browser actions. Default concurrency is one and the in-memory task limit is 100; configure `AFA_AGENT_CONCURRENCY` (1–4) and `AFA_AGENT_MAX_TASKS` (1–500) only after assessing resource limits. Task records and event history are volatile and disappear when the service restarts. Cancellation aborts the provider request when supported; a cancelled task never publishes a late result. It probes Ollama's local `/api/tags` endpoint; remote providers are reported as configured-but-not-probed or approval-gated to avoid a hidden remote request or possible charge.

`POST /v1/chat` accepts either `Authorization: Bearer <AFA_ROUTER_TOKEN>` for trusted server clients or a valid browser session cookie from an approved Origin, plus JSON:

```json
{
  "messages": [
    { "role": "user", "content": "Explain engineering stress." }
  ],
  "paidApproval": false
}
```

Supported message roles: `system`, `user`, `assistant`. Maximum 24 messages, 12,000 characters per message, 24,000 combined characters and 32 KiB request body. Streaming, tools/function calls, image input, persistent conversation storage and agent execution are not implemented in this milestone.

## Verification

```sh
node tests/model-router.mjs
```

The test suite uses mocked provider responses and a loopback HTTP server; it does not call external model APIs or require provider credentials.
+salt+'

## API

`GET /health` returns service readiness and provider configured/enabled booleans only. It does not test provider credentials or make billable calls.

`GET /v1/providers/health` requires the bearer token. It probes Ollama's local `/api/tags` endpoint; remote providers are reported as configured-but-not-probed or approval-gated to avoid a hidden remote request or possible charge.

`POST /v1/chat` requires `Authorization: Bearer <AFA_ROUTER_TOKEN>` and JSON:

```json
{
  "messages": [
    { "role": "user", "content": "Explain engineering stress." }
  ],
  "paidApproval": false
}
```

Supported message roles: `system`, `user`, `assistant`. Maximum 24 messages, 12,000 characters per message, 24,000 combined characters and 32 KiB request body. Streaming, tools/function calls, image input, persistent conversation storage and agent execution are not implemented in this milestone.

## Verification

```sh
node tests/model-router.mjs
```

The test suite uses mocked provider responses and a loopback HTTP server; it does not call external model APIs or require provider credentials.
+scryptSync(password,salt,32).toString('hex'))"
```

Set the printed value as `AFA_LOGIN_PASSWORD_HASH` in the protected service environment. Set `AFA_ALLOWED_ORIGINS` to the exact HTTPS origin that serves the AFA app and proxies `/v1/*` to this router. The app must use same-origin requests with `credentials: 'same-origin'`; never add the router token to JavaScript, HTML, localStorage or sessionStorage.

## API

`GET /health` returns service readiness and provider configured/enabled booleans only. It does not test provider credentials or make billable calls.

`GET /v1/providers/health` requires the bearer token. It probes Ollama's local `/api/tags` endpoint; remote providers are reported as configured-but-not-probed or approval-gated to avoid a hidden remote request or possible charge.

`POST /v1/chat` requires `Authorization: Bearer <AFA_ROUTER_TOKEN>` and JSON:

```json
{
  "messages": [
    { "role": "user", "content": "Explain engineering stress." }
  ],
  "paidApproval": false
}
```

Supported message roles: `system`, `user`, `assistant`. Maximum 24 messages, 12,000 characters per message, 24,000 combined characters and 32 KiB request body. Streaming, tools/function calls, image input, persistent conversation storage and agent execution are not implemented in this milestone.

## Verification

```sh
node tests/model-router.mjs
```

The test suite uses mocked provider responses and a loopback HTTP server; it does not call external model APIs or require provider credentials.
