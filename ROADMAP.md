# KAIRO 3D — Self-Orienting Build & Audit Roadmap (`ROADMAP.md`)

> **How to use this file:** Read the workspace files on disk first to detect which steps are already done vs. stubbed/missing. Update the `[ ]` checkboxes below as you verify each step. **Never skip a gate.**

---

## Non-Negotiable Rules
1. **Frontend Fidelity:** Keep exact DOM IDs, CSS variables, `GLASS_PALETTE`, `MATERIAL_PRESETS`, `ICON_PATHS`, monochrome PCB circuit pulse + hinged Kairo cube (`index.html`), split-frame Kairo cubes, Cube Appearance Studio, resizable side drawers, and `3D ↔ 2D` squish/extrude transitions (`main_page.html`). Only edit frontend code to replace CDN scripts with local Vite imports or fix lag/bugs.
2. **Universal Repo & Code Support:** Must dynamically parse and visualize **any** public GitHub repo (`owner/repo`, full URL, or `/tree/branch/subdir`) and **any** pasted code, config, stack trace, diagram, or plain description—never hardcoded demo fallbacks.
3. **Zero Stubs & Zero Secrets:** No `TODO`, `mock`, or placeholder functions. Never create/read/commit `.env`, `*.key`, `*.pem`, `*.tgz`, `*.safetensors`, or `*.jsonl` inside this repo.

---

## Step-by-Step State & Verification Checklist

### Step 1 — Scaffold, Build & Cloudflare Config
- [x] `package.json` has `three`, `@types/three`, `animejs`, `dompurify`, `@types/dompurify`, `lz-string`, `vite`, `typescript`, `wrangler` (`"build": "tsc --noEmit && vite build"`).
- [x] `vite.config.ts` compiles both `index.html` and `main_page.html` (`sourcemap: false`, `server.host: '127.0.0.1'`).
- [x] `wrangler.jsonc`, `public/_headers` (strict CSP), `public/_redirects`, `public/favicon.svg`, `.gitignore`, `.antigravityignore`, `.github/workflows/secret-scan.yml` exist.
- **Gate 1:** `npx tsc --noEmit` exits `0`. (`[x]`)

### Step 2 — Canonical Types & Security Guard (`src/core/types.ts`, `src/core/securityGuard.ts`)
- [x] `redactSecrets()` scrubs `hf_`, `adp_`, `pt_live_`, `sk-`, `AIza`, `ghp_`, Bearer tokens.
- [x] `sanitizeLabel()` strips HTML via `DOMPurify.sanitize(..., { ALLOWED_TAGS: [] })`.
- [x] `safeJsonParse()` strips markdown fences and blocks `__proto__`, `constructor`, `prototype`.
- [x] `validatePublicUrl()` allows `https:` only on `github.com`, `api.github.com`, `raw.githubusercontent.com`, `r.jina.ai`.
- [x] `normalizeAndValidateGraph()` clamps `nodes <= 36`, `edges <= 72`, `baseLatency` `[1..10000]`, `injectedLatency` `[0..2000]`, deduplicates IDs, maps valid `glass`/`icon`, and drops self-loops/dangling edges.
- **Gate 2:** Unit check confirms XSS, `__proto__`, bad URLs, and raw keys are blocked/redacted. (`[x]`)

### Step 3 — Landing Page (`index.html`, `src/landing/landingEngine.ts`)
- [x] Migrated from `landing_page.html` using local `three` ES module import.
- [x] Pauses `requestAnimationFrame` when `document.hidden === true` and disposes WebGL resources on `pagehide`.
- **Gate 3:** `/` renders PCB ring pulse + hinged cube + warp portal -> navigates to `main_page.html` with `0` console/CSP errors. (`[x]`)

### Step 4 — Working Studio & 60 FPS Renderer (`main_page.html`, `src/core/presets.ts`, `src/render/threeScene.ts`, `src/render/svgRenderer.ts`, `src/ui/workspaceController.ts`, `src/ui/main.ts`)
- [x] Migrated from `main_page.html` with local ES modules (`three`, `animejs`).
- [x] `threeScene.ts` reuses pre-allocated `Vector3`/`Color` scratch objects in `animate()`, disposes old geometries/materials/textures in `rebuildScene()`, and pauses RAF on `document.hidden`.
- [x] `svgRenderer.ts` escapes all node labels/protocols before template injection.
- [x] Cube Appearance Studio persists to `localStorage['kairo_appearance']`.
- **Gate 4:** `/main_page.html` switches all 3 presets, drags resizers, opens Appearance Studio, and toggles `3D ↔ 2D` squish/extrude with `0` console/CSP errors. (`[x]`)

### Step 5 — Deterministic Graph, Cycle & Cascading Chaos Engine (`src/engine/graphEngine.ts`)
- [x] Tarjan SCC cycle detection populates `circularWarning` and `edge.inCycle`.
- [x] Per-node M/M/1 queueing latency + Critical Path Method (CPM) P95 latency (throttled `10 Hz` on slider scrub).
- [x] BFS downstream cascading failure propagation on node crash or `injectedLatency >= 500`, isolated when downstream `circuitBreaker === true`.
- [x] Dynamic per-node `suggestedDiff` (`remove`, `add`) rendered in Right Inspector and applied cleanly on `✦ Apply Fix`.
- **Gate 5:** Injecting lag/crash cascades to downstream nodes; enabling `Circuit Breaker` stops the cascade. (`[x]`)

### Step 6 — Universal Multi-Stack Offline Parser (`src/engine/localCodeParser.ts`)
- [x] Parses JSON, Mermaid/arrow syntax (`A -> B`, `A -->|proto| B`), stack traces (flagging failing frame), TS/JS/Python/Go/Java/Rust code, `docker-compose.yml`, `wrangler.jsonc`, `prisma/schema.prisma`, repo synthesis digests, and plain-English descriptions.
- [x] `assignTopologicalLayout()` assigns non-overlapping layered `[x, 0, z]` 3D positions for any topology.
- **Gate 6:** Offline Fast Parse renders clean multi-node 3D cubes for code, stack trace, `docker-compose.yml`, and `A -> B` inputs. (`[x]`)

### Step 7 — Universal Public GitHub Repo & URL Ingestion (`src/engine/publicSources.ts`)
- [x] Supports `https://github.com/owner/repo`, `/tree/branch/subdir`, and `owner/repo` shorthand.
- [x] Resolves default branch via GitHub API, fetches recursive tree, extracts folder topology + up to 6 key architectural manifests/entrypoints via `raw.githubusercontent.com`, caches in `sessionStorage`, and caps digest at `3,900` chars.
- [x] Supports public HTTPS doc URLs via `https://r.jina.ai/...`.
- **Gate 7:** Two distinct public GitHub repos parse and render accurate 3D service graphs in both Offline and AI modes. (`[x]` Offline verified; live AI mode pending Step 8 / FIX 6)

### Step 8 — Adaption AutoScientist & Multi-Provider BYOK Router (`src/engine/byokRouter.ts`)
- [x] Wraps input in `<untrusted_source_code>` delimiters with strict JSON schema instructions.
- [x] Routes `Adaption` (`/api/adaption` same-origin dev/Workers proxy -> `api.prod.adaptionlabs.ai/api/v1/responses`, `WhitePoison/kairo-graph-v1` with `qwen3.8-27b` fallback), `Hugging Face` (`router.huggingface.co/v1/chat/completions`, `WhitePoison/kairo-graph-v1` with `404`/`503` warm fallback to `Qwen/Qwen3.5-9B`), `OpenRouter`, `Groq`, `OpenAI`, and `Local Ollama` (`127.0.0.1:11434`).
- [x] Stores key in `sessionStorage` by default (opt-in `localStorage`), redacts keys from errors, and falls back to `parseInputOffline()` on network/schema failure.
- **Gate 8:** Missing-key warning, key redaction in errors, and JSON normalization verified. (`[x]`)

### Step 9 — Share Hash, `.kairo.json` Import/Export & Plugin Registry (`src/engine/exportShare.ts`, `src/core/pluginRegistry.ts`)
- [x] `#btn-share` encodes `#g=<lz-string>` and restores graph + chaos state on reload.
- [x] `.kairo.json` upload (`<= 512 KB` sanitized) & download, Mermaid `.md` export, and PNG snapshot (`renderer.render(scene, camera)` before `toDataURL`).
- [x] `pluginRegistry.ts` exports `registerNodeType`, `registerChaosRule`, `registerParserAdapter`, `registerExportFormat`.
- **Gate 9:** Share URL reload and all 3 exports work cleanly.

### Step 10 — Final Production Build & Full Security Audit
- [x] Remove temporary unreferenced HTML scratch files while keeping `index.html` and `main_page.html`.
- [x] `npm run build` exits `0` with `0` source maps in `dist/`.
- [x] Grep `src/`, `public/`, `dist/` confirms `0` leaked key prefixes, `0` unsafe `innerHTML`, and `0` external CDN script tags.
- [x] Full browser preview walk-through passes with `0` console/page errors.
