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

- `AFA_ROUTER_TOKEN`: random bearer token, at least 32 characters.
- `OLLAMA_BASE_URL`: defaults to `http://127.0.0.1:11434`.
- `OLLAMA_MODEL`: defaults to `qwen2.5:0.5b`.

Optional settings:

- `AFA_ENABLE_OLLAMA=false` disables the local adapter; it is enabled by default.

Remote providers:

- `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-2.5-flash`).
- `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` (default `deepseek-chat`).
- `AFA_ALLOW_PAID=true` to enable the remote-provider gate.
- `AFA_PROVIDER_ORDER=ollama,gemini,deepseek`.
- `AFA_ALLOWED_ORIGINS=https://your-approved-hub.example` (comma-separated exact origins; omit to deny browser cross-origin access).
- `AFA_PROVIDER_TIMEOUT_MS=45000`, `AFA_MAX_OUTPUT_TOKENS=1024`.
- `HOST=127.0.0.1`, `PORT=8787`.

Start:

```sh
node services/model-router/router.mjs
```

The service binds to loopback by default. For remote access, put it behind a TLS reverse proxy, keep the origin allowlist exact, restrict network ingress, and use a strong randomly generated bearer token. Do not expose the Node port directly to the public internet. The current AFA static desktop does not yet have a secure user-session/token broker, so do not paste the router token into the browser client.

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
