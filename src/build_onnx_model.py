#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
端侧模型构建流水线：HF 权重 → 带 KV cache 的 ONNX → 4-bit 量化 → models/<name>/

用法:
    python3 build_onnx_model.py --src <权重目录> --name minimind2-onnx
    python3 build_onnx_model.py --src <权重目录> --name minimind2-small-onnx --block-size 64
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXPORT_PY = ROOT / "src" / "export_with_cache.py"
EXPORT_VENV = ROOT / ".venv-exp2" / "bin" / "python"      # transformers 4.46（legacy tuple past 可导出）
QUANT_VENV = ROOT / ".venv-export" / "bin" / "python"     # onnxruntime 1.32（MatMulNBits）
MAX_MB = 100.0


def sh(cmd, **kw):
    print("   $ " + " ".join(str(c) for c in cmd[:3]) + " ...")
    return subprocess.run([str(c) for c in cmd], check=True, **kw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="本地 HF 权重目录")
    ap.add_argument("--name", required=True, help="输出目录名（models/<name>）")
    ap.add_argument("--block-size", type=int, default=64)
    ap.add_argument("--opset", type=int, default=21)
    args = ap.parse_args()

    src = Path(args.src).resolve()
    out_dir = ROOT / "models" / args.name
    onnx_dir = out_dir / "onnx"
    onnx_dir.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="onnxbuild-"))
    fp32 = work / "model_with_past.onnx"
    q4 = onnx_dir / "model_q4.onnx"

    print(f"[1/4] 导出带 KV cache 的 ONNX  ← {src}")
    t = time.time()
    sh([EXPORT_VENV, EXPORT_PY, "--src", src, "--out", fp32, "--opset", args.opset],
       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"      fp32 {fp32.stat().st_size/1048576:.1f} MB  ({time.time()-t:.0f}s)")

    print(f"[2/4] 4-bit 量化 (MatMulNBits, block_size={args.block_size})")
    t = time.time()
    code = f'''
import onnx
from onnxruntime.quantization import matmul_nbits_quantizer as m4
from onnxruntime.quantization import QuantFormat
q = m4.MatMulNBitsQuantizer({str(fp32)!r}, bits=4, block_size={args.block_size},
    is_symmetric=False, quant_format=QuantFormat.QOperator,
    nodes_to_exclude=["/model/embed_tokens/Gather"], op_types_to_quantize=("MatMul",))
q.process()
q.model.save_model_to_file({str(q4)!r})
'''
    sh([QUANT_VENV, "-c", code], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"      q4 {q4.stat().st_size/1048576:.1f} MB  ({time.time()-t:.0f}s)")

    print(f"[3/4] 复制配置与分词器")
    for f in ["config.json", "tokenizer.json", "tokenizer_config.json",
              "special_tokens_map.json", "chat_template.jinja", "generation_config.json"]:
        p = src / f
        if not p.exists():
            continue
        shutil.copy2(p, out_dir / f)
        print(f"      + {f}")
    # transformers.js 从 tokenizer_config.json 读 chat_template，必须内嵌
    tc_path = out_dir / "tokenizer_config.json"
    jinja = out_dir / "chat_template.jinja"
    if tc_path.exists() and jinja.exists():
        tc = json.loads(tc_path.read_text(encoding="utf-8"))
        tc["chat_template"] = jinja.read_text(encoding="utf-8")
        tc_path.write_text(json.dumps(tc, ensure_ascii=False, indent=2), encoding="utf-8")
        print("      · chat_template 已内嵌进 tokenizer_config.json")

    print(f"[4/4] 校验体积")
    total = 0
    ok = True
    for p in sorted(out_dir.rglob("*")):
        if p.is_file():
            mb = p.stat().st_size / 1048576
            total += mb
            flag = "  ← 超 100MB!" if mb >= MAX_MB else ""
            print(f"      {mb:9.1f} MB  {p.relative_to(out_dir)}{flag}")
            if mb >= MAX_MB:
                ok = False
    print(f"      合计 {total:.1f} MB")
    if not ok:
        sys.exit("[!] 有文件超过 100MB，违反 GitHub 限制")
    shutil.rmtree(work, ignore_errors=True)
    print(f"✔ 完成 → {out_dir}")


if __name__ == "__main__":
    main()
