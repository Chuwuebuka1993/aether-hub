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
- The AFA AI workspace has an optional same-origin session-authenticated chat path through the Cloudflare Worker API allowlist and the separate Node.js model-router service under `services/model-router/`. The service supports Ollama, Gemini and DeepSeek adapters, bounded failover and server-side cost gates. Browser login uses an owner-password scrypt hash and opaque HttpOnly sessions; the long-lived router bearer token is never exposed to the browser. The authenticated Agent API adds bounded tasks with queueing, status tracking, cancellation, capped event history and redacted failures. Tasks can receive per-task read/write grants; write actions pause for a separate authenticated approval decision. Optional confined workspace tools are enabled only when the server operator configures `AFA_WORKSPACE_ROOT`. Task state and audit history remain in memory and are lost when the service restarts. The agent runtime now has a bounded structured tool orchestrator. Agent tasks use the local Ollama tool-calling adapter only; Gemini and DeepSeek are not used by the agent planner. A model must return native structured tool calls or the task fails closed. The direct chat API remains text-only. These paths are implemented in the development branch but are not deployed or configured.
- Remote Gemini and DeepSeek API calls are treated as potentially billable. The service requires both `AFA_ALLOW_PAID=true` on the server and `paidApproval: true` on each request. Keep remote access disabled unless the owner deliberately enables it. This is an approval gate, not a promise of provider pricing or free quota.
- The Compute Fabric surface opens Colab and Kaggle launch pages only. It does not provision, authenticate to, start, stop, monitor or connect to cloud VMs/GPUs. Personal Ollama/HP workstation connectivity is planned, not connected.
- Google sign-in, multi-user account isolation, GitHub write access from inside the app, and Vercel deployment automation are not implemented. Do not paste access tokens into this client.
- Heavy CAD/FEA/CAM/PLC applications require compatible browser tools or a properly licensed remote Linux/Windows host; this client does not execute those desktop programs.

## Model-router service (development branch)

See [`services/model-router/README.md`](services/model-router/README.md) for environment configuration, API contract, cost gates and secure deployment requirements. The service binds to `127.0.0.1` by default and must be placed behind TLS and network controls before remote use. The browser app uses the session broker; the router bearer token must never be pasted into browser storage.

## Agent task runtime (development branch)\n\nThe authenticated task endpoints are `POST /v1/tasks` (create with `{ \"prompt\": \"...\" }`), `GET /v1/tasks` (list), `GET /v1/tasks/{id}` (inspect), and `POST /v1/tasks/{id}/cancel` (cancel). The runtime is intentionally narrow: prompt-only tasks routed through the configured model router, one concurrent task by default, at most 100 retained tasks, and no arbitrary shell, browser, filesystem, plugin or tool execution. Paid-provider approval cannot be supplied through the task API; remote providers remain gated by server policy and per-request approval. Tasks and audit events are memory-only, so persistence and multi-user isolation are future work.\n\n## Agent tool integration (v0.8)

The agent executor now has a task-scoped tool-request callback backed by the v0.7 registry. Each task defaults to read-only permission. The owner can grant workspace write permission when creating a task; each non-read action still pauses at `awaiting_approval` until the exact authenticated approval endpoint is used. The Agent workspace displays approval summaries and approve/deny controls. The Cloudflare Worker proxy allowlist includes the task approval route.

Workspace list/read/write tools are registered only when the service operator sets `AFA_WORKSPACE_ROOT` to an existing directory. Approval summaries never expose file contents. No shell, arbitrary code execution, network tools, browser automation, or paid provider execution is added to the agent task path.

The default agent path now uses Ollama's native structured tool-call response format and an AFA-owned orchestrator. The orchestrator validates the complete tool-call batch, rejects unknown or malformed calls, enforces per-task permissions through the existing registry, waits for approval on non-read actions, and bounds planner steps, tool-call count and returned tool content. The agent path is local-only and does not silently fall back to potentially billable Gemini or DeepSeek. Models that do not support native tool calls fail closed. The direct chat adapter remains text-only. Task state and audit events remain memory-only. Durable audit storage, multi-user ownership isolation, workspace quotas, stronger filesystem race resistance, and additional provider-specific tool adapters remain future work. See [the tool runtime security contract](services/tool-runtime/README.md) and [router API configuration](services/model-router/README.md).

## Deployment

The existing Cloudflare Worker deployment is separate from this development branch. Changes in this branch are **not deployed**. Do not deploy or change the live Worker until the project owner approves it.

The Worker source is `cloudflare/worker.js`. It serves the allowlisted static assets from the repository's `main` branch and, when `AFA_ROUTER_ORIGIN` is configured, proxies only the explicit `/v1/*` session/chat routes over HTTPS to the model router. The proxy does not forward browser Authorization headers. Configure the router origin, protected router environment, TLS, and exact app origin before enabling this path.

## Run locally

Serve this directory over HTTP (service workers require HTTPS or localhost). Example:

```sh
python3 -m http.server 8000
```

## Verify

Run:

```sh
node tests/smoke.mjs
node tests/check-inline.mjs
node tests/hub-config.mjs
```

The project has no bundler or framework dependency. The CI workflow runs the checks on `main` and `afa/**` development branches.
