#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
导出带 KV cache 的 ONNX（transformers.js v3 必需），并对齐它的 IO 命名：

  输入: input_ids, attention_mask, position_ids,
        past_key_values.{i}.key, past_key_values.{i}.value
  输出: logits, present.{i}.key, present.{i}.value

用法:
    python3 export_with_cache.py --src <权重目录> --out <model_with_past.onnx>
"""
import argparse
import json
import os

import torch
import torch.nn as nn
from onnx import load as onnx_load
from onnx import save as onnx_save
from transformers import AutoModelForCausalLM


def rename_io(model, mapping):
    """把图里所有张量名按 mapping 改名（输入/输出/节点引用一起改）。"""
    g = model.graph
    # 收集所有出现过的张量名
    for inp in g.input:
        if inp.name in mapping:
            inp.name = mapping[inp.name]
    for out in g.output:
        if out.name in mapping:
            out.name = mapping[out.name]
    for node in g.node:
        for i, name in enumerate(node.input):
            if name in mapping:
                node.input[i] = mapping[name]
        for i, name in enumerate(node.output):
            if name in mapping:
                node.output[i] = mapping[name]
    for init in g.initializer:
        if init.name in mapping:
            init.name = mapping[init.name]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--opset", type=int, default=17)
    args = ap.parse_args()

    # 老版 transformers 不认识 config 里的 "dtype" 键（那是 4.57 的新写法），先清一份临时配置
    import shutil, tempfile
    tmp = tempfile.mkdtemp(prefix="mm2exp-")
    for f in os.listdir(args.src):
        if os.path.isfile(os.path.join(args.src, f)):
            shutil.copy2(os.path.join(args.src, f), os.path.join(tmp, f))
    cfg_path = os.path.join(tmp, "config.json")
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    cfg.pop("dtype", None)
    cfg["torch_dtype"] = "float32"
    json.dump(cfg, open(cfg_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    model = AutoModelForCausalLM.from_pretrained(
        tmp, torch_dtype=torch.float32, attn_implementation="eager"
    ).eval()
    cfg = model.config
    nl = cfg.num_hidden_layers
    nkv = cfg.num_key_value_heads
    hd = cfg.hidden_size // cfg.num_attention_heads
    print(f"模型: layers={nl} kv_heads={nkv} head_dim={hd}")

    class Wrap(nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, input_ids, attention_mask, position_ids, *past_flat):
            past = tuple((past_flat[2 * i], past_flat[2 * i + 1]) for i in range(nl))
            cache = past
            out = self.m(
                input_ids=input_ids,
                attention_mask=attention_mask,
                position_ids=position_ids,
                past_key_values=cache,
                use_cache=True,
            )
            pkv = out.past_key_values
            if hasattr(pkv, "to_legacy_cache"):
                pkv = pkv.to_legacy_cache()
            logits = out.logits
            flat = [logits]
            for (k, v) in pkv:
                flat.append(k)
                flat.append(v)
            return tuple(flat)

    wrap = Wrap(model).eval()

    B, S = 1, 6
    past_len = 3
    ids = torch.randint(10, 6000, (B, S), dtype=torch.long)
    am = torch.ones(B, past_len + S, dtype=torch.long)
    pos = torch.arange(past_len, past_len + S, dtype=torch.long)[None, :]
    dummy_past = []
    for _ in range(nl):
        dummy_past.append(torch.zeros(B, nkv, past_len, hd, dtype=torch.float32))
        dummy_past.append(torch.zeros(B, nkv, past_len, hd, dtype=torch.float32))

    example_inputs = (ids, am, pos, *dummy_past)
    names = ["input_ids", "attention_mask", "position_ids"]
    for i in range(nl):
        names += [f"past_key_values.{i}.key", f"past_key_values.{i}.value"]

    # 动态维度：batch / 序列长度 / past 长度 都必须可变
    dyn = {
        "input_ids": {0: "batch", 1: "seq"},
        "attention_mask": {0: "batch", 1: "total"},
        "position_ids": {0: "batch", 1: "seq"},
        "logits": {0: "batch", 1: "seq"},
    }
    for i in range(nl):
        dyn[f"past_key_values.{i}.key"] = {0: "batch", 2: "past_seq"}
        dyn[f"past_key_values.{i}.value"] = {0: "batch", 2: "past_seq"}
        dyn[f"present.{i}.key"] = {0: "batch", 2: "total_seq"}
        dyn[f"present.{i}.value"] = {0: "batch", 2: "total_seq"}

    print("导出 ONNX …")
    with torch.no_grad():
        torch.onnx.export(
            wrap,
            example_inputs,
            args.out,
            input_names=names,
            output_names=["logits"] + [f"present.{i}.{kv}" for i in range(nl) for kv in ("key", "value")],
            opset_version=args.opset,
            do_constant_folding=True,
            dynamo=False,
            dynamic_axes=dyn,
        )
    print(f"✔ 导出完成 {args.out} ({os.path.getsize(args.out)/1048576:.1f} MB)")


if __name__ == "__main__":
    main()
