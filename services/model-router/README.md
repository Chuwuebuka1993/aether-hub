# AFA Model Router

Dependency-free Node.js 22 service for authenticated AFA model routing and bounded agent tasks.

## Capabilities

- Ollama local adapter; Gemini and DeepSeek adapters remain potentially billable and require both server enablement and per-request approval on the direct chat API.
- Free-first provider order, bounded messages/responses, provider timeout, cancellation signal and rate limiting.
- Exact-origin CORS, owner-password scrypt login, opaque HttpOnly sessions, and authenticated same-origin task endpoints.
- Bounded task queue with configurable concurrency and retention, durable SQLite task records by default, safe restart recovery, and cancellation.
- Principal-scoped task listing, inspection, cancellation and approval: the primary browser account and service bearer-token principal cannot read each other's tasks.
- Persistent owner-scoped AFA Memory store and authenticated CRUD API; agents can search memories and save/delete only through the existing explicit write-approval gate.
- Task-scoped tool permissions, approval pause/resume, and optional confined workspace tools.
- Bounded AFA orchestrator using native Ollama structured tool calls, schema-aware tool descriptions, strict call validation, sequential tool-result feedback, an aggregate 32,000-character context budget, and an 8,000-character per-result cap.
- No third-party package dependency.

## Cost boundary

Ollama is the default local provider. Gemini and DeepSeek are potentially billable. They are eligible only when `AFA_ALLOW_PAID=true` on the server and the individual direct chat request includes `paidApproval: true`. The agent task API does not accept paid approval and always routes with `paidApproval: false`.

## Configuration

Use Node.js 22 or newer. Store all secrets in the protected service environment, never in browser code or source control.

Required:
- `AFA_ROUTER_TOKEN`: random bearer token of at least 32 characters.
- `AFA_LOGIN_PASSWORD_HASH`: optional scrypt hash for browser sessions; required for browser login.
- `AFA_ALLOWED_ORIGINS`: exact comma-separated HTTPS origins allowed for browser login and cookie-authenticated requests.

Provider settings:
- `OLLAMA_BASE_URL` defaults to `http://127.0.0.1:11434`.
- `OLLAMA_MODEL` defaults to `qwen2.5:0.5b`.
- `GEMINI_API_KEY`, `GEMINI_MODEL`; `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`.
- `AFA_PROVIDER_ORDER=ollama,gemini,deepseek`.
- `AFA_ALLOW_PAID=false` by default.

Agent settings:
- `AFA_AGENT_CONCURRENCY`: 1–4, default 1.
- `AFA_AGENT_MAX_TASKS`: 1–500, default 100.
- `AFA_AGENT_APPROVAL_TIMEOUT_MS`: 10 ms–15 minutes, default 300000 ms (five minutes).
- `AFA_AGENT_TOOL_PERMISSIONS`: server maximum permission classes. Defaults to `read,write`. Add `network` (for example `read,write,network`) to enable the fixed Crossref and arXiv scholarly search tools; every network invocation still requires a per-task grant and explicit approval. Compute is not enabled.
- `AFA_AGENT_MAX_STEPS`: maximum planner turns per task, 1–12, default 6.
- `AFA_AGENT_MAX_TOOL_CALLS`: maximum tool calls per task, 1–24, default 8.
- `AFA_RESEARCH_TIMEOUT_MS`: Crossref request timeout, 1–30 seconds, default 15 seconds.
- `AFA_TASK_DB_PATH`: SQLite task database path; defaults to `./data/afa-tasks.sqlite` when the service is started directly.
- `AFA_MEMORY_DB_PATH`: SQLite memory database path; defaults to `./data/afa-memory.sqlite`. Set to a protected persistent volume path for hosted deployments.
- `AFA_WORKSPACE_ROOT`: optional existing directory that becomes the confined workspace root. If unset, no workspace tools are registered. On initialization the root is restricted to mode `0700`; use a service-owned directory and do not point it at a shared home directory.
- `AFA_WORKSPACE_MAX_BYTES`: aggregate workspace file-size quota, default 104857600 (100 MiB), maximum 1 GiB.
- `AFA_WORKSPACE_MAX_ENTRIES`: aggregate file/directory entry quota, default 10000, maximum 100000.

Other settings:
- `AFA_PROVIDER_TIMEOUT_MS=45000`, `AFA_MAX_OUTPUT_TOKENS=1024`.
- Agent planner budgets: `AFA_AGENT_MAX_STEPS=6`, `AFA_AGENT_MAX_TOOL_CALLS=8`.
- `AFA_COOKIE_SECURE=true`; only set false for isolated localhost development.
- `HOST=127.0.0.1`, `PORT=8787`.

Start with `node services/model-router/router.mjs`. The service binds to loopback by default. For remote access, use TLS, a same-origin authenticated proxy, exact origin allowlists, and restricted network ingress. Do not expose the Node port directly to the public internet.

## Authenticated API

- `POST /v1/session/login`: owner password login; sets an opaque HttpOnly session cookie.
- `GET /v1/session`: session status.
- `POST /v1/session/logout`: invalidates the session.
- `GET /v1/providers/health`: authenticated provider status.
- `GET /v1/agent/capabilities`: authenticated server-enabled task permissions and registered tool names.
- `POST /v1/chat`: authenticated direct chat; accepts messages and optional `paidApproval` subject to the dual paid gate.
- `POST /v1/tasks`: create a task with `{ "prompt": "...", "permissions": ["read"] }`. Permissions default to read. The server rejects grants not enabled by `AFA_AGENT_TOOL_PERMISSIONS`.
- `GET /v1/tasks`: list retained tasks.
- `GET /v1/tasks/{id}`: inspect task status and any pending approval.
- `POST /v1/tasks/{id}/cancel`: cancel queued/running/approval-waiting work.
- `POST /v1/tasks/{id}/approvals/{approvalId}`: approve or deny a pending tool action using exactly `{ "approved": true }` or `{ "approved": false }`.
- `GET /v1/memory?q=...&limit=20`: list or search memories belonging to the authenticated principal.
- `POST /v1/memory`: save a memory using `{ "title": "...", "content": "...", "tags": [] }`.
- `DELETE /v1/memory/{id}`: delete one memory belonging to the authenticated principal.

Write/network/compute tool calls pause at `awaiting_approval` and cannot execute until the exact pending approval is accepted. The approval summary is sanitized and does not contain raw tool input. The task's permission grant and approval are separate controls.

The workspace tools register only when `AFA_WORKSPACE_ROOT` is configured. They support bounded directory listing, UTF-8 text reads and approved writes. Paths are relative to the workspace and reject traversal, symlinks, hard links and special files. The workspace root is owner-only (`0700`); individual files created by AFA are owner-only (`0600`). Writes use an atomic temporary-file/rename sequence and are serialized within one service process. Defaults are 1 MiB per file, 100 MiB aggregate file size, 10,000 entries and 16 directory levels. Aggregate quota checks are repeated before each write. This does not provide a cross-process filesystem lock; run a single writer per workspace root and keep the root inaccessible to untrusted processes. No shell, arbitrary code execution, browser automation, arbitrary network fetch or external submission tools are included. If enabled by the server operator, `research.crossref.search` and `research.arxiv.search` can query only their fixed public scholarly endpoints; its task must request the `network` grant and every invocation pauses for explicit approval. Redirects are rejected and responses are bounded.

## Current limitations

The default agent executor uses a local Ollama adapter with native structured function/tool calls. The AFA orchestrator validates each proposal against the registered tool catalogue, rejects unknown or malformed calls, applies step/call/context budgets, invokes tools through the task-scoped permission/approval broker, and returns bounded tool results to Ollama. The direct `/v1/chat` endpoint remains text-only. Agent tasks do not use Gemini or DeepSeek and do not silently fall back to paid providers. A local model without reliable native tool-call support fails closed.

The direct Node service persists task records, results and bounded events in SQLite. `AFA_TASK_DB_PATH` selects the task database; the default is `./data/afa-tasks.sqlite`. `AFA_MEMORY_DB_PATH` selects the memory database; the default is `./data/afa-memory.sqlite`. The service creates private directories (0700) and database files (0600). Queued tasks are restored on restart. Running, cancelling and approval-waiting tasks are marked interrupted and are not replayed, so write operations cannot run twice merely because the service restarted. Database corruption or an invalid task record stops startup rather than silently discarding task data.

AFA Memory supports up to 500 records per principal, 120-character titles, 20,000-character content and up to 12 tags per record. `memory.search` is a read tool. Agent `memory.save` and `memory.delete` calls require a per-task write grant and explicit approval for each operation. Direct API saves/deletes are explicit authenticated user actions. Memory API responses do not expose internal owner identifiers.

Task and memory API access is scoped to a principal: cookie sessions for the single configured owner account share `account:primary`, while bearer-token clients use `service:token`. These are separate namespaces, not a multi-user account system. The current authentication layer still supports one owner password; multi-account provisioning, durable browser sessions, and stronger cross-process filesystem race resistance remain outstanding. No deployment is performed by this branch.

## Verification

Run the repository's CI checks. Tests use loopback HTTP servers and controlled fake tool/provider adapters; they do not call paid model APIs or external compute.
