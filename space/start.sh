#!/usr/bin/env bash
set -euo pipefail

# Weights live in /data so a Space restart reuses them instead of re-downloading 5.9 GB.
MODELS="${MODELS_DIR:-/data/models}"
mkdir -p "$MODELS"

BASE="$MODELS/Qwen3.5-9B-Q4_K_M.gguf"
LORA="$MODELS/kairo-lora.gguf"

BASE_URL="https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf"
LORA_URL="https://huggingface.co/WhitePoison/kairo-graph-v1-gguf/resolve/main/kairo-lora.gguf"

fetch() {
  local url="$1"
  local out="$2"
  if [ -s "$out" ]; then
    echo "[kairo] reusing $out ($(du -h "$out" | cut -f1))"
    return 0
  fi
  echo "[kairo] downloading $url"
  curl -fL --retry 5 --retry-delay 2 --retry-all-errors -o "$out.part" "$url"
  mv "$out.part" "$out"
  echo "[kairo] ready $out ($(du -h "$out" | cut -f1))"
}

fetch "$BASE_URL" "$BASE"
fetch "$LORA_URL" "$LORA"

# Free CPU hardware: 2 vCPU, so keep threads at 2 and serve one request at a time.
echo "[kairo] starting llama-server on 0.0.0.0:7860"
exec "$LLAMA_BIN/llama-server" \
  -m "$BASE" \
  --lora "$LORA" \
  --host 0.0.0.0 \
  --port 7860 \
  -c 8192 \
  -np 1 \
  -t "${N_THREADS:-2}" \
  --no-webui
