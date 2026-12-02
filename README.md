# AFA HUB OS

A lightweight, adaptive browser desktop shell for phones and low-memory laptops/Chromebooks. The client uses vanilla HTML, CSS, and JavaScript with no framework build step.

## Chromebook-ready v0.1 work in progress

This development branch strengthens the existing local-first client:

- Responsive phone and desktop layouts with a Start menu, taskbar, app launcher, and window controls.
- Local file and folder selection with on-demand image/audio/video previews and object-URL cleanup.
- Device-local notes, clipboard snippets, research notes, and a sandboxed HTML scratchpad.
- A safe arithmetic expression parser for the engineering calculator. It does not evaluate user expressions with `eval` or `Function`.
- An engineering tensile-test workflow calculating engineering stress (MPa), strain, and secant modulus; results can be saved locally or exported as a text report.
- An AFA Control Center, Engineering Workflow Launcher, and AI Model Router policy surface integrated into the existing desktop app launcher and window manager.
- A canonical 12-workspace AFA launcher: AI, Agent, Research, Forge, Terminal, Files, Models, Cloud, Engineering, Browser, Memory and Settings. Each workspace exposes an explicit readiness state and reuses existing local tools where available.
- A free-first provider preference model for Ollama, Gemini and DeepSeek, with optional paid-provider fallback disabled by default and gated by both a saved policy setting and per-task approval in the route-preview contract.
- A Compute Fabric launcher that distinguishes local tools, external notebook links, planned personal compute, and optional paid GPU/VM capacity.
- A PWA manifest icon and a scoped offline shell cache. The service worker only deletes cache entries owned by the AFA HUB shell.
- An allowlisted Cloudflare static delivery Worker for the shell, service worker, manifest, and icon.

## Capability boundaries

- This is a browser desktop shell, not a replacement operating system or a native filesystem mount. Browsers can only read files the user explicitly selects.
- Browser-local notes and calculations are stored on this device; they are not synced between devices and are not a cloud account vault.
- External services open in a new tab; this static app does not authenticate users to those services.
- Cloud compute is not provisioned here. Colab and Kaggle are launch links only. No paid GPU, VM, API credit, or subscription is started.
- The AFA AI workspace has an optional same-origin session-authenticated chat path through the Cloudflare Worker API allowlist and the separate Node.js model-router service under `services/model-router/`. The service supports Ollama, Gemini and DeepSeek adapters, bounded failover and server-side cost gates. Browser login uses an owner-password scrypt hash and opaque HttpOnly sessions; the long-lived router bearer token is never exposed to the browser. The authenticated Agent API adds bounded tasks with queueing, status tracking, cancellation, capped event history, redacted failures, and owner-scoped task access. Tasks can receive per-task read/write grants; write actions pause for a separate authenticated approval decision. Optional confined workspace tools (directory creation, listing, text reads and approved writes) are enabled only when the server operator configures `AFA_WORKSPACE_ROOT`. AFA Files exposes only authenticated read operations; project directories and files are created through Agent tasks with explicit write approval. The agent runtime now has a bounded structured tool orchestrator and an optional durable SQLite task store. Agent tasks use the local Ollama tool-calling adapter only; Gemini and DeepSeek are not used by the agent planner. A model must return native structured tool calls or the task fails closed. The direct chat API remains text-only. These paths are implemented in the development branch but are not deployed or configured.
- Remote Gemini and DeepSeek API calls are treated as potentially billable. The service requires both `AFA_ALLOW_PAID=true` on the server and `paidApproval: true` on each request. Keep remote access disabled unless the owner deliberately enables it. This is an approval gate, not a promise of provider pricing or free quota.
- The Compute Fabric surface opens Colab and Kaggle launch pages only. It does not provision, authenticate to, start, stop, monitor or connect to cloud VMs/GPUs. Personal Ollama/HP workstation connectivity is planned, not connected.
- Google sign-in, multi-user account isolation, GitHub write access from inside the app, and Vercel deployment automation are not implemented. Do not paste access tokens into this client.
- Heavy CAD/FEA/CAM/PLC applications require compatible browser tools or a properly licensed remote Linux/Windows host; this client does not execute those desktop programs.

## Model-router service (development branch)

See [`services/model-router/README.md`](services/model-router/README.md) for environment configuration, API contract, cost gates and secure deployment requirements. The service binds to `127.0.0.1` by default and must be placed behind TLS and network controls before remote use. The browser app uses the session broker; the router bearer token must never be pasted into browser storage.

## Agent runtime and structured tool orchestration (v0.9)

The authenticated task API supports task creation, listing, status inspection, cancellation and explicit approval of write actions. Tasks default to read permission; write permission must be granted per task and every write still pauses for a separate approval. Optional workspace list/read/write tools are confined to the operator-configured `AFA_WORKSPACE_ROOT`. No shell, arbitrary code execution, browser automation, network research, or external submission tools are exposed.

The default agent executor uses Ollama's native structured tool-call format. AFA validates each proposal against the registered tool catalogue, rejects malformed or unknown calls, enforces planner step/call/context budgets, and returns bounded tool results for the next planning turn. Only local Ollama is used for agent planning; Gemini and DeepSeek are not silently used as fallbacks. Models without reliable native tool-call support fail closed. The direct chat API remains text-only.

When started directly with `node services/model-router/router.mjs`, the service persists tasks, results and bounded task events in `./data/afa-tasks.sqlite` by default (override with `AFA_TASK_DB_PATH`). The database directory is restricted to owner access and the database file to owner read/write. Queued tasks are restored after restart; running or approval-waiting tasks are marked interrupted and are never replayed, preventing duplicate side effects. The API isolates the browser's primary account principal from the service-token principal. This is not multi-user account provisioning: the current login supports one owner password, and all sessions for that account share its task namespace. Durable task records do not make browser sessions persistent. Multi-account authentication, stronger cross-process filesystem race resistance, and additional provider-specific tool adapters remain future work. No deployment is performed by this development branch. See [the tool runtime security contract](services/tool-runtime/README.md) and [router API configuration](services/model-router/README.md).

## AFA desktop intelligence integration (v1.2)

The existing AFA desktop launcher now identifies AFA AI and AFA Agent as integrated workspaces. The Control Center opens the authenticated AFA AI chat and AFA Agent task workspace directly. The Agent workspace uses the same-origin session API, supports read-only tasks by default, exposes an explicit per-task write grant and separate approval buttons, and displays bounded task activity events. Task history is refreshed on demand to keep the phone-first client lightweight. Durable history depends on the Node router's SQLite configuration; the browser itself never stores router credentials or task database files.

The AFA Models panel is explicitly a local policy preview. It does not override server-side routing or claim to report live provider health. Actual provider configuration and health belong to the authenticated AFA AI service. AFA AI and Agent are marked INTEGRATED in source; this development branch is not deployed, so live service availability still depends on the approved backend deployment.

## AFA local gateway and device runtime (v1.3)

A loopback-only Node gateway now serves the current checkout and proxies the authenticated AFA API to the local model-router process. This makes the AI and Agent workspaces usable together on one phone or Chromebook without deploying the Cloudflare Worker. The gateway permits only the static shell assets and explicit session, provider-health, chat and task routes; it does not forward browser Authorization headers or expose the router bearer token. It enforces request/response size bounds, preserves the session cookie, validates the upstream as loopback HTTP, and adds no-store/security headers to API responses.

The local gateway is not a public reverse proxy. Its executable entry point binds to `127.0.0.1` by default and rejects non-loopback bind hosts. Keep the router and gateway on the same device. The local run instructions above use HTTP only on loopback with `AFA_COOKIE_SECURE=false`; this is not suitable for a network-accessible deployment. A full login-to-agent-task flow is covered by the local gateway end-to-end CI test. The Cloudflare Worker remains the separate HTTPS remote-delivery path.

## AFA Files private workspace browser (v1.4)

AFA Files now combines explicit browser-selected device files with authenticated read-only browsing of the operator-configured private workspace. The API exposes only directory listing and bounded UTF-8 text reads. Paths are validated by the same confined workspace tools used by the Agent; symlinks and traversal are rejected. There is no direct Files write endpoint. File modifications must be requested through AFA Agent, where write permission and a separate per-action approval are required. The Cloudflare Worker and local gateway both allowlist only the two read routes.

## AFA Forge project scaffolding (v1.5)

AFA Forge now submits project-building tasks to the authenticated AFA Agent runtime. The owner supplies a folder name and project requirements, explicitly grants write permission, and reviews each directory creation and file write in the Agent approval panel. The model must support Ollama's structured tool-call protocol; unsupported models fail closed. Project creation uses only confined workspace tools, not a shell, arbitrary code execution or network access. The existing sandboxed HTML scratchpad remains available for quick prototypes.

## AFA Engineering machining calculations (v1.6)

The Engineering workspace now includes validated metric calculations for theoretical spindle speed, turning feed rate, milling feed rate, approximate ISO metric tap-drill size, and milling material-removal rate. The formulas are implemented in a separately tested module and are also cached by the PWA shell. These are calculation aids, not machine-specific cutting recommendations: confirm cutting speed, feeds, tooling, machine limits and thread drill sizes against the material/tool manufacturer and applicable standards.

## AFA Terminal workspace console (v1.7)

AFA Terminal now provides a bounded read-only command interface over the authenticated private workspace: `help`, `pwd`, `ls`, `cd`, `cat` and `clear`. It uses only the workspace list/read APIs, bounds displayed output, and rejects unsupported commands. It is not a POSIX shell, does not launch processes, and cannot execute scripts. Directory creation and file modification remain approval-gated AFA Agent operations.

## AFA Research Crossref discovery (v1.8)

AFA Research now searches Crossref's public scholarly metadata API through an authenticated, fixed-destination server route. It returns up to ten bounded publication records with titles, authors, dates, journals, DOI identifiers and HTTPS source links. The query is limited to 200 characters and ten requests per minute per authenticated principal by default; arbitrary URL fetching is not exposed. arXiv search remains available as an external launcher. Research notes remain local to the browser. This is metadata discovery, not full-text acquisition, systematic-review automation or a claim that a paper is peer reviewed.

## AFA Memory private server sync (v1.9)

AFA Memory remains device-local by default. The owner can explicitly sync the notebook to a private SQLite store on the configured AFA router. Only the authenticated primary owner account can access it; service-token clients are denied. Notes are bounded, owner-scoped and stored in a service-owned directory (0700) with a database file (0600). Server copies are **not end-to-end encrypted** and are stored as plaintext in SQLite. Do not sync passwords, credentials or other secrets. Use the Delete server copy control when the remote copy is no longer needed; device-local notes remain separate.

Set AFA_MEMORY_ENABLED=false to disable server memory storage. AFA_MEMORY_DB_PATH selects the database file. The local launcher defaults it to $HOME/.local/share/afa/afa-memory.sqlite, outside the Git repository.

## AFA persistent tool audit (v2.0)

AFA Agent tool activity now writes bounded lifecycle records (started, succeeded, failed and denied) to a private SQLite audit database. Records are owner-scoped and contain tool name, permission, task ID, timestamp and a sanitized detail; raw tool arguments and file contents are never stored. The database directory is mode 0700 and file mode 0600, with a 10,000-record retention cap. The authenticated owner can inspect records in the AFA Agent workspace. Service-token clients cannot read the owner's audit history. If durable audit storage is enabled but a start record cannot be written, tool execution fails closed.

Set AFA_AUDIT_ENABLED=false to disable durable audit storage. AFA_AUDIT_DB_PATH selects the database file; the local launcher defaults to $HOME/.local/share/afa/afa-audit.sqlite.

## Deployment

The existing Cloudflare Worker deployment is separate from this development branch. Changes in this branch are **not deployed**. Do not deploy or change the live Worker until the project owner approves it.

The Worker source is `cloudflare/worker.js`. It serves the allowlisted static assets from the repository's `main` branch and, when `AFA_ROUTER_ORIGIN` is configured, proxies only the explicit `/v1/*` session/chat routes over HTTPS to the model router. The proxy does not forward browser Authorization headers. Configure the router origin, protected router environment, TLS, and exact app origin before enabling this path.

## Run locally

A static preview can be served with Python:

```sh
python3 -m http.server 8000
```

That static preview does **not** proxy the authenticated AFA AI or Agent API. For a complete local phone/Chromebook experience, use the loopback-only Node gateway. It serves the current checkout and proxies only the allowlisted same-origin `/v1/*` API routes to the local model router.

Requirements: Node.js 22 or newer. Start Ollama separately if you want local model inference. In one Termux shell, from the repository root, configure a private workspace and the local owner login:

```sh
mkdir -p "$HOME/AFA-workspace" "$HOME/.local/share/afa"
chmod 700 "$HOME/AFA-workspace" "$HOME/.local/share/afa"

export AFA_ROUTER_TOKEN="$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; process.stdout.write(randomBytes(32).toString("hex"))')"

read -r -s -p "Choose AFA owner password (12+ characters): " AFA_OWNER_PASSWORD
printf '\n'
export AFA_OWNER_PASSWORD
export AFA_LOGIN_PASSWORD_HASH="$(node --input-type=module -e 'import {randomBytes,scryptSync} from "node:crypto"; const p=process.env.AFA_OWNER_PASSWORD; const s=randomBytes(16).toString("hex"); process.stdout.write("scrypt$"+s+"$"+scryptSync(p,s,32).toString("hex"))')"
unset AFA_OWNER_PASSWORD

export AFA_TASK_DB_PATH="$HOME/.local/share/afa/afa-tasks.sqlite"
export AFA_WORKSPACE_ROOT="$HOME/AFA-workspace"
export AFA_ALLOW_PAID=false

sh scripts/afa-local-start.sh
```

Open `http://127.0.0.1:8080` on the same device. The router and gateway remain bound to loopback; do not expose either port to a public network. `AFA_COOKIE_SECURE=false` is only for this isolated localhost HTTP setup. For remote access, use HTTPS and the Cloudflare Worker proxy instead.

The startup script launches the router, waits for its local health endpoint, then starts the gateway; Ctrl+C stops both. The owner password is stored only as a salted scrypt hash in the router process environment. The generated router token is also kept in the current shell environment; neither value is written to the repository. The task database and workspace are outside the repository. `.gitignore` excludes local database and environment files. Gemini and DeepSeek remain disabled unless the separate server-side and per-request paid approval gates are deliberately enabled.

## Verify

Run:

```sh
node tests/smoke.mjs
node tests/check-inline.mjs
node tests/hub-config.mjs
```

The project has no bundler or framework dependency. The CI workflow runs the checks on `main` and `afa/**` development branches.
