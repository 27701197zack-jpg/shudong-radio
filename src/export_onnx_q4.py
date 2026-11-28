#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 HF 上的 MiniMind2 (LlamaForCausalLM) 权重导出成浏览器可用的 ONNX + q4 量化。

产物结构（兼容 @huggingface/transformers@3，dtype:'q4' → onnx/model_q4.onnx）：
    config.json
    generation_config.json
    tokenizer.json
    tokenizer_config.json
    special_tokens_map.json
    chat_template.jinja
    onnx/model_q4.onnx
"""
import argparse
import json
import os
import shutil
import sys
import time
from pathlib import Path

MODEL_FILES = [
    "config.json",
    "generation_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "chat_template.jinja",
]


def human(n):
    return f"{n/1048576:.1f} MB"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="本地已下载的 HF 权重目录")
    ap.add_argument("--out", required=True, help="输出目录 models/minimind2-onnx")
    ap.add_argument("--max-file-mb", type=float, default=100.0, help="单文件上限(MB)")
    args = ap.parse_args()

    src = Path(args.src)
    out = Path(args.out)
    work = Path("/tmp/mm2-export-work")
    work.mkdir(parents=True, exist_ok=True)
    (out / "onnx").mkdir(parents=True, exist_ok=True)

    import torch
    from optimum.exporters.onnx import main_export
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from onnxruntime.quantization.shape_inference import quant_pre_process
    import onnx

    print(f"[1/5] 导出 ONNX (fp32) ← {src}")
    t = time.time()
    main_export(
        str(src),
        output=str(work),
        task="text-generation",
        device="cpu",
        dtype="float32",
        framework="pt",
    )
    fp32 = work / "model.onnx"
    print(f"      fp32 ONNX: {human(fp32.stat().st_size)}  ({time.time()-t:.0f}s)")

    print("[2/5] 预处理 + q4 动态量化")
    t = time.time()
    pre = work / "model_pre.onnx"
    quant_pre_process(str(fp32), str(pre), auto_merge=True)
    model = onnx.load(str(pre))
    q4_path = out / "onnx" / "model_q4.onnx"
    quantize_dynamic(
        model,
        str(q4_path),
        weight_type=QuantType.QUInt4,
        per_channel=True,
        reduce_range=False,
        extra_options={"MatMulConstBOnly": True},
    )
    print(f"      q4 ONNX: {human(q4_path.stat().st_size)}  ({time.time()-t:.0f}s)")

    print("[3/5] 复制配置与分词器")
    for f in MODEL_FILES:
        p = src / f
        if p.exists():
            shutil.copy2(p, out / f)
            print(f"      + {f}")
        else:
            print(f"      - {f} (源里没有，跳过)")

    print("[4/5] 校验体积约束")
    limit = args.max_file_mb * 1024 * 1024
    bad = []
    total = 0
    for p in sorted(out.rglob("*")):
        if p.is_file():
            sz = p.stat().st_size
            total += sz
            flag = "  ← 超限!" if sz >= limit else ""
            print(f"      {human(sz):>10s}  {p.relative_to(out)}{flag}")
            if sz >= limit:
                bad.append(p)
    if bad:
        print(f"\n[!] 有 {len(bad)} 个文件超过 {args.max_file_mb}MB")
        sys.exit(1)

    print(f"[5/5] 完成 · 总体积 {human(total)}")

    # 写一份清单，方便核对
    (out / "MODEL_CARD.json").write_text(
        json.dumps(
            {
                "source": src.name,
                "format": "32chord-onnx-q4" if False else "onnx-q4",
                "onnxruntime_dtype": "q4",
                "transformersjs_dtype": "q4",
                "transformersjs_version": "@huggingface/transformers@3",
                "files": {
                    str(p.relative_to(out)): p.stat().st_size
                    for p in sorted(out.rglob("*"))
                    if p.is_file()
                },
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print("      + MODEL_CARD.json")


if __name__ == "__main__":
    main()
