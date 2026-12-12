# KAIRO 3D (回路)

Interactive 3D Architecture, Flowchart & Chaos Visualizer — Zero-Backend Cloudflare Workers Static Assets + Client-Side BYOK AI Extraction.

## Architecture

- **Landing Portal (`index.html` + `src/landing/landingEngine.ts`):** Monochrome PCB ring-pulse canvas, hinged unraveling Kairo glass cube, infinite corridor, hyperspace star trails, `THREE.Timer`, visibility-based RAF pause, and `pagehide` resource disposal.
- **3D/2D Interactive Studio (`main_page.html`):**
  - **Core (`src/core/`):** Canonical types (`types.ts`), presets & materials (`presets.ts`), input/XSS/URL/secret hardening (`securityGuard.ts`), and extensibility hooks (`pluginRegistry.ts`).
  - **Engines (`src/engine/`):**
    - `graphEngine.ts`: Tarjan SCC cycle detection, M/M/1 queueing latency, BFS cascading blast radius + circuit-breaker isolation, and condensed-DAG Critical Path P95.
    - `localCodeParser.ts`: 0-token offline parser for JSON, chained Arrow/Mermaid, stack traces (JS/TS/Python/Java/Go/Rust), source code (TS/JS/Python/Go/Java/Rust/SQL), `docker-compose.yml`/`compose.yml`, `wrangler.jsonc`/`wrangler.toml`, `prisma/schema.prisma`, repo digests, and plain English.
    - `publicSources.ts`: Universal GitHub (`owner/repo`, full URLs, `/tree/<branch>/<subdir>`) + Jina Reader ingestion with `default_branch` resolution, `main`/`master` fallback on `403`, folder topology, 6-file manifest cap, full `docker-compose.yml` service preservation, `3,900`-char digest cap, and `sessionStorage` caching.
    - `byokRouter.ts`: Client-side BYOK router (`Adaption`, `Hugging Face` with `Qwen/Qwen3.5-9B` fallback, `OpenRouter`, `Groq`, `OpenAI`, `Local Ollama`), `sessionStorage`-by-default key handling (opt-in `localStorage`), and secret-redacted error paths.
    - `exportShare.ts`: `#g=` `lz-string` URL hash share/restore, `.kairo.json` import/export, Mermaid `.md`, and PNG snapshot.
  - **Renderers (`src/render/`):** 60 FPS split-frame Kairo glass cubes + bidirectional `3D ↔ 2D` squish/extrude transitions (`threeScene.ts`) and 2D SVG schematic renderer (`svgRenderer.ts`).
  - **UI (`src/ui/`):** Resizable side drawers, Cube Appearance Studio (`localStorage['kairo_appearance']`), Chaos Controls, and BYOK/Import modals (`workspaceController.ts`, `main.ts`).

## Local Setup & Commands

```bash
npm install
npm run dev        # Vite dev server on http://127.0.0.1:5173
npm run build      # Typecheck (tsc --noEmit) + Vite production build (dist/)
npm run preview    # Local preview on http://127.0.0.1:4173
npm run deploy:cf  # Build + deploy static assets via Wrangler
```

## Verified Progress (FIX 1–6)

- [x] **FIX 1 (Git & GitHub):** Verified `.gitignore` and `.antigravityignore`, initialized `main`, created and connected `https://github.com/patro15064-png/kairo-3d.git` as `origin`.
- [x] **FIX 2 (Step 7 — `src/engine/publicSources.ts`):** `owner/repo` shorthand, `/tree/<branch>/<subdir>`, `default_branch` resolution (`main`/`master` fallback on `403`), folder topology, 6-file cap, 3,900-char digest cap, full `docker-compose.yml` preservation. Verified live on `tiangolo/full-stack-fastapi-template` (5 nodes including `backend` & `frontend`), `expressjs/express` (2 nodes), and `/tree/master/backend`.
- [x] **FIX 3 (Step 8 — `byokRouter.ts` & `workspaceController.ts`):** `sessionStorage` default API key storage + opt-in `"Remember in this browser"` (`localStorage`), clears both on Clear Key, error secret redaction, and HF `503` → `Qwen/Qwen3.5-9B` fallback verified.
- [x] **FIX 4 (Edge Cases):** Dynamic bounding-box `mapX`/`mapY` in `svgRenderer.ts`, `applyRegisteredNodeTypeDefaults()` wired in `securityGuard.ts`, and Mermaid reserved ID `end` escaped in `exportShare.ts`.
- [x] **FIX 5 (Step 10 — Security Audit, Browser QA, Push & CF Live Deploy):** `npm run build` (0 `.map` files), secret/CDN/`innerHTML` audit clean, `wrangler deploy --dry-run` passed, Chrome E2E passed with 0 app console/page errors, pushed to `origin main`, and deployed live to `https://kairo-3d.patro15064.workers.dev` (Version `13b15b87-7197-42c9-8823-641f8e3c19ba`).
- [ ] **FIX 6 (Adaption AutoScientist Training & HF Upload — `../kairo-ml-training/`):** Created `generate_dataset.py` (`42` curated `SafeExecutionGraph` pairs in `kairo_seed.jsonl`) and `train_and_upload.py` / `finish_fix6.py` outside the Git repo. Verified `ADAPTION_API_KEY` & `HF_TOKEN` (`WhitePoison`, `write`), ingested dataset `0dbd0eab-3025-4a2b-ba67-0faa19c536ae` (`succeeded`, 42 rows), generated augmented dataset `fe24fb48-2b46-493e-bd3f-48a420d7a7aa` (`succeeded`, 2,042 rows), and launched AutoScientist SFT on `Qwen/Qwen3.5-9B` (run `5f9f22ad-9c9a-459d-977b-47b5e3f1794b`, currently `running` on Adaption). Also verified live Adaption inference at `https://api.prod.adaptionlabs.ai/api/v1/responses` (`qwen3.8-27b`, 3 nodes / 2 edges JSON) and updated `byokRouter.ts` + `public/_headers` to point to `api.prod.adaptionlabs.ai` and `WhitePoison/kairo-graph-v1`. Pending run `5f9f22ad` completion to download `.tgz`, upload checkpoint to `https://huggingface.co/WhitePoison/kairo-graph-v1`, and run post-upload smoke test.
