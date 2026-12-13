---
title: Kairo Graph Model
emoji: 🕸️
colorFrom: indigo
colorTo: purple
sdk: docker
app_port: 7860
pinned: false
short_description: Trained Kairo model that turns source code into an architecture graph
---

# Kairo Graph Model

Serves the fine-tuned `WhitePoison/kairo-graph-v1` adapter on top of `Qwen3.5-9B`
through an OpenAI-compatible `llama.cpp` server, so the Kairo 3D app can reach the
trained model from any browser instead of only from the author's laptop.

- Base weights: `unsloth/Qwen3.5-9B-GGUF` → `Qwen3.5-9B-Q4_K_M.gguf` (5.29 GB)
- Adapter: `WhitePoison/kairo-graph-v1-gguf` → `kairo-lora.gguf` (233 MB, LoRA applied at load)
- Runtime: `llama.cpp` build `b13171` (CPU), the same build the adapter was validated against

The endpoint is `POST /v1/chat/completions` on this Space's URL, which is what
`src/engine/byokRouter.ts` in the Kairo app calls.

Weights are cached in `/data` so a restart does not re-download 5.9 GB.
This Space runs on free CPU hardware, so a full graph takes roughly two to four
minutes to generate.
