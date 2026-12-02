# AFA Model Gateway (separate Cloudflare Worker)

This Worker is the server-side adapter for AFA HUB. It keeps provider API keys out of the browser and exposes a narrow OpenAI-compatible chat-completions route.

## Supported providers

| Provider ID | Adapter | Billing classification |
|---|---|---|
| `cloudflare-ai` | Cloudflare Workers AI binding (`env.AI.run`) | Free daily allocation; model allowlist required |
| `gemini` | Gemini OpenAI-compatible endpoint | Free-tier only when the model is explicitly allowlisted |
| `openrouter` | OpenRouter chat completions | Free-only: `openrouter/free` or model IDs ending in `:free` |
| `deepseek` | DeepSeek chat completions | Paid; per-task approval required |
| `kimi` | Moonshot/Kimi chat completions | Paid; per-task approval required |
| `perplexity` | Perplexity chat completions | Paid; per-task approval required |
| `ollama` | Browser-to-local Ollama `/api/chat` | Local; does not pass through this Worker |

GitHub Models is intentionally excluded because GitHub retired the inference service on 30 July 2026. Cloud Code is an IDE extension rather than a model API. Vertex AI is a separate future adapter requiring Google Cloud project identity and billing configuration.

## Required Worker configuration

Set these as encrypted Cloudflare Worker secrets (never as browser settings or committed files):

- `AFA_GATEWAY_TOKEN`: long random bearer token for this single-owner gateway.
- `GEMINI_API_KEY`: optional Gemini API key.
- `OPENROUTER_API_KEY`: optional OpenRouter API key.
- `DEEPSEEK_API_KEY`: optional DeepSeek API key.
- `MOONSHOT_API_KEY`: optional Kimi API key.
- `PERPLEXITY_API_KEY`: optional Perplexity API key.

Set these non-secret Worker variables:

- `AFA_APP_ORIGIN`: exact HTTPS origin serving the AFA HUB app (no path or trailing slash).
- `AFA_CLOUDFLARE_FREE_MODELS`: comma-separated Cloudflare Workers AI model IDs verified for the free daily allocation. Attach an AI binding named `AI` to the Worker. Cloudflare documents 10,000 free Neurons/day; some frontier models require paid billing.
- `AFA_GEMINI_FREE_MODELS`: comma-separated model IDs verified as eligible for the free tier on the specific Google AI Studio project.
- `AFA_PAID_ENABLED`: leave unset or `false` until the AFA wallet, budget ledger, and cost controls are implemented and tested. Paid calls additionally require the UI's per-task approval flag.

Never use a browser-visible provider API key. The UI stores only the gateway URL and bearer token in sessionStorage; it clears when the browser session ends. For multi-user/public deployment, replace the shared bearer token with per-user identity (Cloudflare Access/OIDC), authorization scopes, durable rate limits, per-user quotas, and audit records before exposing the service.

## Routes

- `GET /health`: liveness only; no provider credentials are exposed.
- `GET /v1/providers`: authenticated provider configuration status.
- `POST /v1/chat/completions`: authenticated chat request. Body: `{provider, model, messages, paidApproved, max_tokens}`.

The Worker rejects arbitrary URLs, oversized requests, unallowlisted Cloudflare AI and Gemini free-tier models, non-free OpenRouter model IDs, and paid requests unless both the Worker setting and per-task approval are present. It does not stream responses. Client-side failover only retries network errors, 408, 425, 429 and 5xx; authentication and malformed-request errors stop immediately.

## Deployment

Deploy this directory as its own Worker. Do not merge this Worker into the static asset Worker. Configure the secrets and variables above in Cloudflare before connecting the UI. The current development branch is not deployed. A deployment is not complete until the Worker is deployed, its health endpoint responds, authenticated provider discovery succeeds, and a real low-cost or free-tier smoke test is completed.

## Repository deployment workflow

The repository includes a manually triggered GitHub Actions workflow at `.github/workflows/deploy-gateway.yml`. It deploys this Worker from the selected branch and then installs the runtime bearer token as an encrypted Cloudflare Worker secret.

Required GitHub repository Actions secrets:

- `CLOUDFLARE_API_TOKEN`: account-scoped Cloudflare API token with permission to deploy Workers and configure bindings.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account identifier (not an API key).
- `AFA_GATEWAY_TOKEN`: a separate, long random bearer token used by the AFA HUB client to authenticate to this gateway. Generate it locally (for example, with `openssl rand -hex 32`) and add it directly to GitHub Secrets. Never paste it into chat or commit it.

When manually running the workflow, provide:
- `app_origin`: the exact HTTPS origin of the deployed AFA HUB frontend, without a path or trailing slash.
- `workers_subdomain`: the account-level `workers.dev` subdomain shown in Cloudflare (for example, `afa-hub`). The gateway health URL is `https://afa-model-gateway.<workers_subdomain>.workers.dev/health`.

The workflow does not configure any paid provider keys or enable paid inference. Keep Cloudflare and Gemini model allowlists empty until the chosen models and their actual account billing eligibility have been checked. A successful deployment and `/health` response prove only that the Worker is live; provider discovery and a real inference smoke test are separate checks.
