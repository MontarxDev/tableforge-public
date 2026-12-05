"""QLoRA fine-tune of the Tableforge DM (Unsloth, 4-bit base, LoRA on the language model only).

venv/bin/python train.py data_dir out_dir [--base PATH] [--epochs 2] [--r 16] [--max-len 7168]
   [--init-lora DIR]   start from an existing PEFT adapter (same r/targets) instead of a fresh LoRA
   [--tool-up 1.5]     repeat examples whose supervised text contains a tool call (<|tool_call>) this many times (v2)
   [--focus-prefix wild_ --focus-up 3]  (v4) repeat tool-calling examples whose task starts with a prefix this many times
                       in total (replaces --tool-up for those rows)
Saves: out_dir/lora (PEFT adapter) and trainer logs. Merge/GGUF happen in export.py.
"""
import argparse, json, os, math, time
import unsloth  # noqa: F401  (must import first to patch)
from unsloth import FastModel
import torch
from datasets import Dataset
from transformers import Trainer, TrainingArguments

ap = argparse.ArgumentParser()
ap.add_argument("data"); ap.add_argument("out")
ap.add_argument("--base", default=os.path.expanduser("~/tf-train/base/gemma-4-12b-it"))
ap.add_argument("--epochs", type=float, default=2.0)
ap.add_argument("--r", type=int, default=16)
ap.add_argument("--lr", type=float, default=1e-4)
ap.add_argument("--max-len", type=int, default=7168)
ap.add_argument("--accum", type=int, default=8)
ap.add_argument("--max-steps", type=int, default=-1)
ap.add_argument("--init-lora", default=None)
ap.add_argument("--tool-up", type=float, default=1.0)
ap.add_argument("--focus-prefix", default="")
ap.add_argument("--focus-up", type=float, default=1.0)
ap.add_argument("--any-prefix", default="")   # v5: repeat rows whose task starts with these prefixes, tool call or not
ap.add_argument("--any-up", type=float, default=1.0)
a = ap.parse_args()

def load(p):
    return [json.loads(l) for l in open(p)]
train, evals = load(f"{a.data}/train.jsonl"), load(f"{a.data}/eval.jsonl")
train = [r for r in train if len(r["input_ids"]) <= a.max_len]
evals = [r for r in evals if len(r["input_ids"]) <= a.max_len][:40]  # held out; scored by llm-eval after export (in-loop eval OOMs on 262k-vocab logits at 12GB)
if a.tool_up > 1.0 or a.focus_up > 1.0 or a.any_up > 1.0:
    import random
    TC = 48  # token id of <|tool_call> in the Gemma 4 vocab (checked in prep sanity)
    rnd = random.Random(11)
    def rep(rows, up):
        k = up - 1.0; whole = int(k); frac = k - whole
        return rows * whole + [r for r in rows if rnd.random() < frac]
    pre = tuple(p for p in a.focus_prefix.split(",") if p)
    is_tool = lambda r: any(l == TC for l in r["labels"])
    is_focus = lambda r: bool(pre) and r.get("task", "").startswith(pre) and is_tool(r)
    focus_rows = [r for r in train if is_focus(r)]
    tool_rows = [r for r in train if is_tool(r) and not is_focus(r)]
    apre = tuple(p for p in a.any_prefix.split(",") if p)
    any_rows = [r for r in train if apre and r.get("task", "").startswith(apre) and not is_focus(r) and not is_tool(r)]
    extra = rep(tool_rows, a.tool_up) + rep(focus_rows, max(a.focus_up, a.tool_up)) + rep(any_rows, a.any_up)
    print(f"any {apre} x{a.any_up}: {len(any_rows)} rows")
    train = train + extra; rnd.shuffle(train)
    print(f"tool-up x{a.tool_up}: {len(tool_rows)} tool examples; focus {pre} x{a.focus_up}: {len(focus_rows)}; +{len(extra)} repeats")
print(f"train {len(train)}  eval {len(evals)}")

t0 = time.time()
model, tok = FastModel.from_pretrained(a.base, max_seq_length=a.max_len, load_in_4bit=True, full_finetuning=False, dtype=None)
print("loaded in", round(time.time() - t0), "s; vram", round(torch.cuda.memory_allocated() / 2**30, 2), "GiB")
model = FastModel.get_peft_model(
    model,
    finetune_vision_layers=False, finetune_language_layers=True, finetune_attention_modules=True, finetune_mlp_modules=True,
    r=a.r, lora_alpha=a.r, lora_dropout=0.0, bias="none", random_state=7, use_gradient_checkpointing="unsloth",
)

if a.init_lora:
    from peft import set_peft_model_state_dict
    from safetensors.torch import load_file
    sd = load_file(f"{a.init_lora}/adapter_model.safetensors")
    res = set_peft_model_state_dict(model, sd)
    bad = [k for k in getattr(res, "unexpected_keys", [])]
    print("init-lora from", a.init_lora, "tensors", len(sd), "unexpected", len(bad))
    assert not bad, bad[:5]
    with torch.no_grad():
        chk = [p for n, p in model.named_parameters() if "lora_B" in n]
        print("lora_B abs-mean after init:", float(sum(p.float().abs().mean() for p in chk) / len(chk)))

def collate(batch):
    n = max(len(b["input_ids"]) for b in batch)
    pad = tok.pad_token_id if getattr(tok, "pad_token_id", None) is not None else 0
    ids = torch.full((len(batch), n), pad, dtype=torch.long)
    lab = torch.full((len(batch), n), -100, dtype=torch.long)
    att = torch.zeros((len(batch), n), dtype=torch.long)
    for i, b in enumerate(batch):
        L = len(b["input_ids"])
        ids[i, :L] = torch.tensor(b["input_ids"]); lab[i, :L] = torch.tensor(b["labels"]); att[i, :L] = 1
    return {"input_ids": ids, "labels": lab, "attention_mask": att}

ds = Dataset.from_list([{"input_ids": r["input_ids"], "labels": r["labels"]} for r in train])
ev = Dataset.from_list([{"input_ids": r["input_ids"], "labels": r["labels"]} for r in evals])
args = TrainingArguments(
    output_dir=f"{a.out}/ckpt", per_device_train_batch_size=1, per_device_eval_batch_size=1, gradient_accumulation_steps=a.accum,
    num_train_epochs=a.epochs, max_steps=a.max_steps, learning_rate=a.lr, lr_scheduler_type="cosine", warmup_steps=10,
    weight_decay=0.0, logging_steps=5, eval_strategy="no", save_strategy="steps", save_steps=50, save_total_limit=3,
    bf16=True, optim="adamw_8bit", report_to=[], remove_unused_columns=False, seed=7,
)
tr = Trainer(model=model, args=args, train_dataset=ds, eval_dataset=ev, data_collator=collate)
resume = any(d.startswith("checkpoint-") for d in os.listdir(f"{a.out}/ckpt")) if os.path.isdir(f"{a.out}/ckpt") else False
out = tr.train(resume_from_checkpoint=resume or None)
print(out)
print("peak vram", round(torch.cuda.max_memory_allocated() / 2**30, 2), "GiB")
model.save_pretrained(f"{a.out}/lora"); tok.save_pretrained(f"{a.out}/lora")
json.dump({"log": tr.state.log_history, "args": vars(a), "train_n": len(train), "eval_n": len(evals), "peak_vram_gib": torch.cuda.max_memory_allocated() / 2**30}, open(f"{a.out}/train-log.json", "w"), indent=1)
