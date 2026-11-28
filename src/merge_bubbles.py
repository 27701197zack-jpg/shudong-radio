#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
合并 Gemini 重写的气泡。

用法:
    python3 merge_bubbles.py <gemini-bubbles-答案.json> [--dry-run]

校验项:
  1. 58 首齐全，file 对得上
  2. bubble 不为空
  3. bubble 不是问句（气泡是判断，不是问题）
  4. bubble 不客套
  5. bubble 不复述线索（实词重合 ≥50% 判错）
  6. bubble 不复述追问第一句（实词重合 ≥50% 判错）
  7. bubble ≤ 40 字
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
SONGS = ROOT / "songs.json"
MAX_LEN = 40

POLITE = re.compile(
    r"(这旋律|这歌|这首歌|这首|一段旋律|一段回忆).{0,20}?(浮上来|涌上|勾起|唤起|飘上来|涌出)"
    r"|好好听|很好听|很感动|很有感觉|是不是很怀念|是不是很温暖|是不是很感动"
    r"|带着你的回忆|承载着回忆|满满的回忆"
)


def toks(t):
    return set(re.findall(r"[一-鿿]{2,}", t))


def overlap(a, b):
    """b 的实词里有多大比例出现在 a 中"""
    if not b:
        return 0.0
    return len(a & b) / len(b)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    ans_path = pathlib.Path(sys.argv[1])
    dry = "--dry-run" in sys.argv

    answers = json.loads(ans_path.read_text(encoding="utf-8"))
    songs = json.loads(SONGS.read_text(encoding="utf-8"))

    by_file = {}
    for a in answers:
        f = a.get("file")
        # 兼容 bubble / bubble_new 两种字段名
        b = a.get("bubble")
        if b is None:
            b = a.get("bubble_new")
        if not f:
            print(f"[!] 缺 file: {a}")
            sys.exit(1)
        if b is None:
            print(f"[!] {f} 缺 bubble 字段（也没有 bubble_new）")
            sys.exit(1)
        by_file[f] = str(b).strip()

    print(f"[1/3] 读到 {len(by_file)} 条气泡")

    missing = [f for f in songs if f not in by_file]
    extra = [f for f in by_file if f not in songs]
    if extra:
        print(f"[!] 这些 file 不在曲库里：{extra}")
    if missing:
        print(f"[!] 少了 {len(missing)} 首：{missing}")
        sys.exit(1)

    errors, warnings = [], []
    for f in sorted(songs):
        m = songs[f]
        b = by_file[f]
        clue = m.get("clue", "")
        hook1 = (m.get("hooks") or [""])[0]

        if not b:
            errors.append(f"{f}: bubble 为空")
            continue

        n = len(re.sub(r"\s", "", b))
        if n > MAX_LEN:
            errors.append(f"{f}: bubble {n} 字，超过 {MAX_LEN} → 「{b}」")

        if b.rstrip().endswith(("？", "?")):
            errors.append(f"{f}: bubble 是问句，气泡要是一句判断 → 「{b}」")

        if POLITE.search(b):
            errors.append(f"{f}: bubble 太客套 → 「{b}」")

        ov_c = overlap(toks(clue), toks(b))
        if ov_c >= 0.5:
            errors.append(
                f"{f}: bubble 复述了线索（重合 {ov_c:.0%}）\n"
                f"        clue  = {clue}\n        bubble= {b}"
            )

        ov_h = overlap(toks(hook1), toks(b))
        if ov_h >= 0.5:
            errors.append(
                f"{f}: bubble 复述了追问第一句（重合 {ov_h:.0%}）\n"
                f"        hook1 = {hook1}\n        bubble= {b}"
            )

        # 轻微提醒：和旧气泡几乎没变
        if b == m.get("bubble", ""):
            warnings.append(f"{f}: bubble 与旧版完全相同，可能没改")

    print(f"[2/3] 校验：{len(errors)} 个错误，{len(warnings)} 个警告")
    for e in errors[:25]:
        print("   ERROR " + e)
    for w in warnings[:10]:
        print("   WARN  " + w)

    if errors:
        print("\n[!] 有错误，未写入。")
        sys.exit(1)

    if dry:
        print("\n(--dry-run) 未写入。去掉 --dry-run 就会落盘。")
        return

    for f, b in by_file.items():
        songs[f]["bubble"] = b
    SONGS.write_text(json.dumps(songs, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[3/3] 已写入 {SONGS}")
    print("      接着跑：python3 build.py")


if __name__ == "__main__":
    main()
