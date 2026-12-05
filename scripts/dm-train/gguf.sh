#!/usr/bin/env bash
# Merged safetensors -> bf16 GGUF (llama.cpp converter) -> Q5_K_M (llama-quantize shipped with Ollama).
# Ollama 0.35's own safetensors import only quantizes to int4/int8, so Q5_K_M must be done here.
#   bash gguf.sh run_dir            (needs ~/tf-train/llama.cpp = git clone --depth 1 ggml-org/llama.cpp, and ~/tf-train/venv)
set -euo pipefail
RUN=${1:?run dir}; Q=${Q:-Q5_K_M}; T=${TF_TRAIN_HOME:-$HOME/tf-train}
PYTHONPATH=$T/llama.cpp/gguf-py $T/venv/bin/python $T/llama.cpp/convert_hf_to_gguf.py "$RUN/merged" --outtype bf16 --outfile "$RUN/dm-bf16.gguf"
LD_LIBRARY_PATH=$HOME/.local/lib/ollama $HOME/.local/lib/ollama/llama-quantize "$RUN/dm-bf16.gguf" "$RUN/dm-$Q.gguf" "$Q"
