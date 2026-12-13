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
| Hugging Face | `WhitePoison/kairo-graph-v1-merged`, unpublished today → `Qwen/Qwen3.5-9B` fallback | Hugging Face token |
| Adaption | `qwen3.8-27b` | Adaption API key |
| OpenRouter | `qwen/qwen-2.5-coder-32b-instruct:free` | OpenRouter key |
| Groq | `llama-3.3-70b-versatile` | Groq key |
| OpenAI | `gpt-4o-mini` | OpenAI key |
| Local Ollama | `kairo-graph-v1`, then `qwen2.5-coder:3b` | No key |
| Offline Fast Parse | Local deterministic parser | No key |

The Hugging Face provider is the trained-model path, but the merged model is not published yet: `https://huggingface.co/api/models/WhitePoison/kairo-graph-v1-merged` currently returns HTTP `401`, so every Hugging Face call runs on the `Qwen/Qwen3.5-9B` fallback and the status notice says so. Once the merge is uploaded, the trained model is used automatically: a `401`, `403`, `404`, or `503` from it falls through to the fallback instead of failing.

The app sends a secret-redacted source digest to the model and validates the returned JSON before rendering it. If a remote provider fails, the app falls back to the local parser and shows the failure reason in the UI.

API keys are session-only by default. Selecting **Remember in this browser** stores the key in `localStorage`; otherwise it is stored in `sessionStorage`. **Clear Key** removes both copies.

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

The app does not use the adapter repository directly. It uses the merged model repository so the Hugging Face chat-completion endpoint receives a complete chat model. That merge never finished: `kairo-graph-v1-merged/` and `kairo-graph-v1-offload/` are empty and the base-model download is incomplete, so only the adapter repository is live.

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
