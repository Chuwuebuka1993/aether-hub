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
- The model router is a local policy/configuration UI only. No Gemini, DeepSeek, Ollama or OpenAI-compatible provider adapter is connected; it does not send prompts, perform retries, or execute provider failover. Provider states are shown as NOT CONNECTED.
- The paid-fallback controls are a future routing-policy design and local preview only. They do not authorize or start a billable request. Any future paid execution must require explicit per-task owner approval and a secure backend.
- The Compute Fabric surface opens Colab and Kaggle launch pages only. It does not provision, authenticate to, start, stop, monitor or connect to cloud VMs/GPUs. Personal Ollama/HP workstation connectivity is planned, not connected.
- Google sign-in, multi-user account isolation, GitHub write access from inside the app, and Vercel deployment automation are not implemented. Do not paste access tokens into this client.
- Heavy CAD/FEA/CAM/PLC applications require compatible browser tools or a properly licensed remote Linux/Windows host; this client does not execute those desktop programs.

## Deployment

The existing Cloudflare Worker deployment is separate from this development branch. Changes in this branch are **not deployed**. Do not deploy or change the live Worker until the project owner approves it.

The Worker source is `cloudflare/worker.js`. It serves only the allowlisted static assets from the repository's `main` branch when deployed.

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
