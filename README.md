# Kairo 3D

Kairo 3D turns source code, stack traces, repository URLs, JSON, Mermaid, and plain-English descriptions into an interactive architecture graph. The graph can be explored in 3D or 2D, inspected for bottlenecks, stressed with chaos controls, and shared or exported.

The app is a static Vite client backed by a small Cloudflare Worker relay. It does not require a backend database or server-side user account.

## Live

- Landing portal: <https://kairo-3d.patro15064.workers.dev/>
- Studio: <https://kairo-3d.patro15064.workers.dev/main_page>

The deployed build serves the CSP and security headers from `public/_headers`. Requesting `/main_page.html` redirects to `/main_page`.

## What the app does

- Extracts architecture from pasted code, stack traces, JSON, Mermaid, Docker Compose, Prisma, repository digests, and plain English.
- Imports public GitHub repositories by `owner/repo`, full URL, or `/tree/<branch>/<subdir>`.
- Builds a canonical graph with nodes, edges, protocols, latency, and suggested fixes.
- Visualizes the graph in interactive 3D and 2D.
- Detects cycles, calculates critical paths, estimates queueing latency, and shows blast radius.
- Runs local chaos experiments for crashes, latency, and circuit breakers.
- Imports and exports `.kairo.json`, Mermaid, PNG snapshots, and URL hashes.
- Supports offline parsing and multiple bring-your-own-key AI providers.

## AI extraction paths

The UI offers these paths:

| Provider | Model or runtime | API key |
| --- | --- | --- |
| Kairo Cloud | `@cf/qwen/qwen2.5-coder-32b-instruct` on Cloudflare Workers AI | **No key** |
| Hugging Face | `WhitePoison/kairo-graph-v1-merged`, unpublished today → `Qwen/Qwen3.5-9B` fallback (ID and endpoint configurable) | Hugging Face token |
| Adaption | `qwen3.8-27b` | Adaption API key |
| OpenRouter | `qwen/qwen3.5-9b` | OpenRouter key |
| Groq | `openai/gpt-oss-120b` | Groq key |
| OpenAI | `gpt-4o-mini` | OpenAI key |
| Local Ollama | `kairo-graph-v1`, then `qwen2.5-coder:3b` | No key |
| Offline Fast Parse | Local deterministic parser | No key |

**Kairo Cloud** is the default and needs no key, no local runtime and no machine of your own. The deployed Worker holds a Cloudflare Workers AI binding, so `POST /api/extract` runs `@cf/qwen/qwen2.5-coder-32b-instruct` server-side and returns the model text to the app. It is same-origin only, capped at 12,000 characters, and limited to 10 requests per minute per caller, because it spends the account's daily neuron allowance rather than the caller's key. A typical graph comes back in about six seconds.

The Hugging Face provider is the trained-model path, but merging is not enough to make it serve: the fine-tune `WhitePoison/kairo-graph-v1` is a PEFT adapter whose `inferenceProviderMapping` is empty, and the shared router only serves models that have one (`Qwen/Qwen3.5-9B` has four). A merged community repo does not get a mapping either, so today every Hugging Face call runs on the `Qwen/Qwen3.5-9B` fallback and the status notice says so. That result is marked degraded, so the toast is neutral rather than a success.

A fine-tune cannot be served from Hugging Face for free: the adapter itself is only 222 MB, but Docker Spaces now return **402 Payment Required** unless the account has a PRO plan, so a public Space is not an option on a free account. `space/` holds a ready Dockerfile and start script that pin llama.cpp `b13171`, download `Qwen3.5-9B-Q4_K_M.gguf` plus `WhitePoison/kairo-graph-v1-gguf/kairo-lora.gguf` into `/data`, and serve `/v1/chat/completions` on port 7860 — deployable in one command once a PRO plan exists. On CPU hardware a full graph takes minutes, so a GPU endpoint is the practical choice for real traffic.

To serve the fine-tune, put it behind an OpenAI-compatible endpoint (an HF Inference Endpoint, vLLM, or Ollama with a merged GGUF) and fill in **Trained model ID** and **Trained model endpoint** in the BYOK dialog. Both are stored in `localStorage` and applied at runtime, so no rebuild or redeploy is needed. Leave them blank to use `https://router.huggingface.co/v1/chat/completions` and `WhitePoison/kairo-graph-v1-merged`. On a custom endpoint the Qwen retry is skipped, because that server has no reason to host it.

The app sends a secret-redacted source digest to the model and validates the returned JSON before rendering it. If a remote provider fails, the app falls back to the local parser and shows the failure reason in the UI.

API keys are session-only by default. Selecting **Remember in this browser** stores the key in `localStorage`; otherwise it is stored in `sessionStorage`. **Clear Key** removes both copies. The trained-model ID and endpoint are configuration rather than credentials, so they stay in `localStorage` and survive **Clear Key**.

## Run locally

Requirements:

- Node.js 20 or newer
- npm

```bash
npm install
npm run dev
```

The development server runs at `http://127.0.0.1:5173`.

Useful commands:

```bash
npm run build        # TypeScript check + Vite production build
npm run preview      # Preview the production build
npm run deploy:cf    # Build and deploy with Wrangler
npm test             # Test suite (offline, no API key needed)
npm run eval:baseline # Show what the local parser extracts from each eval case
npm run eval:model   # Score a live provider against the same eval cases
```

## Use the app

1. Open `main_page.html`.
2. Choose **Paste Code / Repo**.
3. Paste code, a stack trace, JSON, Mermaid, Docker Compose, Prisma, or a public GitHub URL.
4. Choose **AI Deep Extract** or **Offline Fast Parse**.
5. For AI extraction, open **API Key**, select a provider, and enter its key.
6. Inspect the generated graph in the 3D or 2D view.

For Local Ollama, start Ollama on `127.0.0.1:11434` and make sure `kairo-graph-v1` exists, or use the `qwen2.5-coder:3b` fallback.

## Trained checkpoint

The training checkpoint was produced by Adaption AutoScientist run `5f9f22ad-9c9a-459d-977b-47b5e3f1794b`. The run completed 3 iterations with a best win rate of `0.622`.

- Adapter checkpoint: `https://huggingface.co/WhitePoison/kairo-graph-v1`
- Merged app model: `https://huggingface.co/WhitePoison/kairo-graph-v1-merged`
- Training and merge scripts: `../kairo-ml-training/`

The app does not use the adapter repository directly: a LoRA adapter is not a chat model. That merge never finished — `kairo-graph-v1-merged/` and `kairo-graph-v1-offload/` are empty and the base-model download is incomplete — so only the adapter repository is live.

Finishing the merge is still the right first step, but it is not the last one. The merged weights have to be loaded by something that can serve them: point **Trained model endpoint** at that server and the app will use them with no code change.

## Project structure

```text
src/
  core/       Canonical types, presets, plugin hooks, security checks
  engine/     Graph analysis, local parser, public source ingestion, BYOK routing
  render/     Three.js 3D renderer and SVG 2D renderer
  ui/         Workspace controller and app bootstrap
  worker.ts   Cloudflare Worker asset server and Adaption relay
public/       Headers and redirects
index.html    Landing portal
main_page.html
  Studio UI
```

## Security and reliability

- Source text is wrapped in `<untrusted_source_code>` and treated as data.
- Secrets are redacted before provider calls and in displayed errors: provider keys (`hf_`, `adp_`, `pt_live_`, `gsk_`, `sk-`, `AIza`, `AKIA`/`ASIA`, `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`, `github_pat_`, `xox*`), `Bearer` tokens, JWTs, and env/compose assignments such as `POSTGRES_PASSWORD=…`.
- The `/api/adaption` relay is same-origin only, capped at 128 KB per request, and rate limited to 30 requests per minute per caller.
- AI output is parsed and normalized before rendering.
- Provider responses are validated against the canonical graph schema.
- Offline parsing remains available when a provider fails.
- API keys are never written by the Worker or persisted by the app unless the user explicitly chooses **Remember in this browser**.

## Tests

```bash
npm test               # full suite, offline, no key required
npm run eval:baseline  # what the local parser extracts from each eval case
npm run eval:model     # score a live provider against the same eval cases
```

The suite runs on Node's built-in test runner and loads the real TypeScript modules through Vite's SSR loader, so there is no second test framework to keep in sync with Vite 8. It covers the offline parser, the security helpers, share/export encoding, and the Worker relay.

`tests/fixtures.mjs` holds ten held-out extraction cases — Docker Compose, stack trace, Mermaid, Prisma, wrangler, Express source, plain English, `.kairo.json`, repo digest, and embedded credentials — plus the scorer that grades a graph on node coverage, directed edges (double weight), graph shape, and secret leakage.

`npm run eval:baseline` scores the deterministic parser against those cases; it currently averages **88.8%**, with `plain-english` the weak spot because prose that mentions `kafka` is classified as source code. `npm run eval:model` runs the same measurement against a live provider:

```bash
KAIRO_EVAL_KEY=hf_... npm run eval:model
```

It skips when no key is set, so `npm test` stays hermetic. It prints the parser score beside the model score and fails when the model scores below `KAIRO_EVAL_MIN_PASS` (default `0.6`) or below the parser. `KAIRO_EVAL_PROVIDER` selects the provider (default `Hugging Face`), and `KAIRO_EXPECT_TRAINED=1` fails the run if any case fell back to the offline parser instead of using the trained model.

## Verification

The current source was checked with:

```bash
npm run build
npm test
```

The build runs `tsc --noEmit` and the Vite production build. The test suite passes, with two `todo` entries recording known parser gaps. The local development server was also checked at `http://127.0.0.1:5173/main_page.html`.
