# AFA HUB OS

A lightweight adaptive desktop shell for phones and low-memory laptops/Chromebooks. The client uses vanilla HTML, CSS and JavaScript with no framework build step. Heavy inference and remote workloads are delegated to separately hosted services.

## Current development branch

This branch preserves the Chromebook v0.1 desktop and adds a first executable model-routing slice:

- Responsive phone/laptop desktop shell, Start menu, taskbar, draggable/snappable windows and local engineering utilities.
- AFA AI Model Router with a browser-side provider client and free-first retry policy.
- Local Ollama adapter using the local `/api/chat` endpoint (requires Ollama to be running and configured to allow the AFA app origin).
- Cloudflare Workers AI binding adapter using its documented 10,000-Neuron daily free allocation (model allowlist required), plus Gemini API adapter through a separate authenticated Cloudflare Worker. Gemini free-tier model IDs must be explicitly allowlisted in the gateway.
- OpenRouter adapter restricted to `openrouter/free` or model IDs ending in `:free`.
- DeepSeek, Kimi/Moonshot and Perplexity adapters through the same gateway, classified as paid and requiring both a gateway-level enablement setting and explicit per-task approval.
- Gateway credentials are server-side Worker secrets. The browser only holds the gateway access token in sessionStorage for the current browser session.
- Provider failover retries network/CORS errors, unavailable model responses (404), HTTP 408, 425, 429 and 5xx. Authentication, permission and malformed-request errors stop immediately rather than masking configuration faults.
- A retired GitHub Models endpoint is not included. Cloud Code is surfaced as an IDE/workstation integration, not misrepresented as a model API.
- Existing engineering workflows, local calculator, tensile test tool, notes and file picker remain in the desktop shell.

## Model gateway setup

See [gateway/README.md](gateway/README.md) for the separate Cloudflare Worker configuration, endpoint contracts, provider credentials and deployment requirements.

The model gateway is source code only until separately deployed and configured. No provider API keys, gateway token or cloud account credentials are included in this repository. Do not expose a shared gateway token in a public multi-user deployment; implement per-user identity, authorization, quotas and audit logging first.

## Important billing boundaries

- Cloudflare Workers AI has a documented 10,000-Neuron daily free allocation; model-level paid exceptions must be excluded from AFA's allowlist. Gemini is free only for models and quotas eligible on the configured Google AI Studio project. The gateway requires an explicit allowlist.
- OpenRouter is restricted to free routes/models. Provider-side free limits still apply.
- DeepSeek, Kimi and Perplexity APIs are treated as paid, even if their separate consumer chat products offer free access.
- Paid API calls are blocked unless `AFA_PAID_ENABLED=true` is set in the gateway and the user approves paid fallback for that specific task.
- Keep paid gateway access disabled until AFA wallet funding, a durable budget ledger, cost estimation and per-user spending limits have been implemented.
- Ollama local inference uses the user's hardware and does not incur provider token charges, but it consumes device resources.

## Capability boundaries

- This remains a browser desktop shell, not a replacement kernel or native Windows environment.
- Browser file access is limited to files/folders explicitly selected by the user.
- Cloud compute (Colab, Kaggle, Oracle Cloud, Codespaces, RunPod, GPU/VM catalogues) is not yet provisioned or remotely orchestrated by this branch.
- Windows-in-cloud requires a licensed Windows image, VM compute, persistent storage, network access and a remote desktop gateway; it is not equivalent to running Windows inside this lightweight client.
- Wallet, voucher redemption, multi-currency payment collection and external payment processing are not implemented yet.
- The model client currently sends a single user prompt per request; multi-turn memory, tool calling, streaming and the full autonomous agent runtime remain future integration work.

## Verify

Run on Node.js 22 or later:

```sh
node tests/smoke.mjs
node tests/check-inline.mjs
node tests/hub-config.mjs
node tests/provider-client.mjs
node tests/gateway-worker.mjs
```

The CI workflow runs these checks on `main` and `afa/**` branches.
