"""Merge the DM LoRA into the bf16 base (streamed shard-by-shard by Unsloth, low RAM) for Ollama import.

venv/bin/python export.py run_dir  ->  run_dir/merged (safetensors).  Then: bash make-ollama.sh run_dir
"""
import sys, os
import unsloth  # noqa: F401
from unsloth import FastModel

run = sys.argv[1]
base = os.environ.get("TF_BASE", os.path.expanduser("~/tf-train/base/gemma-4-12b-it"))
model, tok = FastModel.from_pretrained(f"{run}/lora", max_seq_length=8192, load_in_4bit=True)
model.save_pretrained_merged(f"{run}/merged", tok, save_method="merged_16bit", maximum_memory_usage=0.6)
print("merged ->", f"{run}/merged")
