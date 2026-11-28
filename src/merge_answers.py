#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 Gemini 返回的答案合并进 songs.json，并做全套校验。

用法:
    python3 merge_answers.py <gemini-answers.json> [--dry-run]

校验项:
  1. 58 首一首都不能少，file 必须完全对上
  2. clue 不能为空、不能超过 22 个汉字
  3. clue 不能出现歌名 / 艺人名（防剧透）
  4. clue 必须带年龄线索
  5. hint / hooks / keywords 齐全
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
SONGS = ROOT / "songs.json"
SYNTAX_MAP = ROOT / "clue_syntax.json"
OVERRIDES = ROOT / "clue_overrides.json"
BUBBLE_OVERRIDES = ROOT / "bubble_overrides.json"
MAX_LEN = 22

# v3 规范：只有部分句式强制要求出现年龄/阶段，其余允许用物证、感官、场所
AGE_PAT = re.compile(
    r"[零一二三四五六七八九十百两]{1,3}岁|\d{1,2}岁|"
    r"学前期|幼儿园|小学|初中|高中|高二|高三|大一|大学|毕业|工作|成家|结婚|记事|出生前|"
    r"住校|晚自习|补习班|散伙|聚会|那年|那几年|那阵"
)
# 强制要年龄的句式（模板里写了「年龄」）
STRICT_AGE_SYNTAX = {"S1", "S2", "S3"}
# 客套开场黑名单（气泡不能这样开头）
POLITE_PAT = re.compile(
    r"^(这旋律|这歌|这首歌|这首)?(一响|一响起|一飘|一出来)?.*"
    r"(浮上来|涌上|勾起|唤起|是不是很怀念|好好听|很好听|很感动|很有感觉|回忆涌上)"
)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    ans_path = pathlib.Path(sys.argv[1])
    dry = "--dry-run" in sys.argv

    answers = json.loads(ans_path.read_text(encoding="utf-8"))
    songs = json.loads(SONGS.read_text(encoding="utf-8"))
    syntax_map = json.loads(SYNTAX_MAP.read_text(encoding="utf-8")) if SYNTAX_MAP.exists() else {}

    by_file = {}
    for a in answers:
        f = a.get("file")
        if not f:
            print(f"[!] 有一条缺 file: {a}")
            sys.exit(1)
        by_file[f] = a

    # 手工修正表（不污染 Gemini 的原始答案）
    for ovfile, label in ((OVERRIDES, "手工修正"), (BUBBLE_OVERRIDES, "气泡改写")):
        if not ovfile.exists():
            continue
        ov = json.loads(ovfile.read_text(encoding="utf-8"))
        for f, patch in ov.items():
            if f in by_file:
                for k, v in patch.items():
                    if k.startswith("_"):
                        continue
                    old = by_file[f].get(k)
                    by_file[f][k] = v
                    if old != v:
                        print(f"    · {label} {f} / {k}: 「{str(old)[:24]}」→ 「{str(v)[:24]}」")

    print(f"[1/4] 读到 {len(by_file)} 条答案")

    missing = [f for f in songs if f not in by_file]
    extra = [f for f in by_file if f not in songs]
    if extra:
        print(f"[!] 这些 file 不在曲库里（文件名对不上）：{extra}")
    if missing:
        print(f"[!] 少了 {len(missing)} 首：{missing}")
        sys.exit(1)

    errors = []
    warnings = []

    for f, a in by_file.items():
        meta = songs[f]
        clue = (a.get("q6_clue") or "").strip()
        hint = (a.get("q7_hint") or "").strip()
        hooks = a.get("q8_hooks") or []

        if not clue:
            errors.append(f"{f}: clue 为空")
            continue
        n = len(re.sub(r"\s", "", clue))
        if n > MAX_LEN:
            errors.append(f"{f}: clue {n} 字，超过 {MAX_LEN} → 「{clue}」")

        title = re.search(r"《(.+?)》", meta["answer"])
        title = title.group(1).strip() if title else ""
        artist = re.search(r"（(.+?)）", meta["answer"])
        artist = artist.group(1).replace(" · 中年版", "").replace(" · 青春版", "").strip() if artist else ""
        if title and title in clue:
            errors.append(f"{f}: clue 剧透了歌名「{title}」→ 「{clue}」")
        for part in re.split(r"[/·]", artist):
            part = part.strip()
            if len(part) >= 2 and part in clue:
                errors.append(f"{f}: clue 剧透了艺人「{part}」→ 「{clue}」")

        if not AGE_PAT.search(clue):
            sx = syntax_map.get(f, "") if syntax_map else ""
            if sx in STRICT_AGE_SYNTAX:
                errors.append(f"{f}: 句式 {sx} 要求出现年龄，但 clue 没有 → 「{clue}」")
            else:
                warnings.append(f"{f}: clue 没有年龄/阶段词（{sx} 允许，但最好能推断出年代）→ 「{clue}」")

        if not hint:
            errors.append(f"{f}: hint 为空")
        if not isinstance(hooks, list) or len(hooks) < 2:
            errors.append(f"{f}: hooks 少于 2 句")

        # 气泡：不能空、不能客套、不能复述线索
        bubble = (a.get("q9_bubble") or meta.get("bubble") or "").strip()
        if not bubble:
            errors.append(f"{f}: bubble 为空")
        else:
            if POLITE_PAT.search(bubble):
                errors.append(f"{f}: bubble 太客套 → 「{bubble[:40]}」")
            # 词面重合度：气泡与线索共有的实词太多 = 复述
            cw = set(re.findall(r"[一-鿿]{2,}", clue))
            bw = set(re.findall(r"[一-鿿]{2,}", bubble))
            overlap = len(cw & bw) / max(1, len(cw))
            if overlap >= 0.5:
                errors.append(
                    f"{f}: bubble 复述了 clue（重合 {overlap:.0%}）\n"
                    f"        clue  = {clue}\n        bubble= {bubble}"
                )
            # 气泡不应复述 hook1：气泡是「判断句」，hook1 是「维度反问」
            if isinstance(hooks, list) and hooks:
                h1 = str(hooks[0])
                hw = set(re.findall(r"[一-鿿]{2,}", h1))
                ho = len(bw & hw) / max(1, len(bw))
                if ho >= 0.5:
                    warnings.append(
                        f"{f}: bubble 与 hook1 高度重合（{ho:.0%}），两者在说同一件事\n"
                        f"        bubble= {bubble}\n        hook1 = {h1}"
                    )

        # 写回
        meta["clue"] = clue
        meta["hint"] = hint or meta.get("hint", "")
        if isinstance(hooks, list) and hooks:
            meta["hooks"] = [str(h) for h in hooks]
        # Gemini 额外给的两项：一句话摘要 + 按年龄带的变体
        if a.get("q9_bubble"):
            meta["bubble"] = str(a["q9_bubble"]).strip()
        if a.get("q10_age_hook"):
            meta["age_hook"] = a["q10_age_hook"]
        # 关键词：Gemini 的 q7 里若带歌名，补充进 keywords
        kws = set(meta.get("keywords", []))
        if title:
            kws.add(title.lower())
        if artist:
            kws.add(artist.lower())
        meta["keywords"] = sorted(k for k in kws if k)

    print(f"[2/4] 校验：{len(errors)} 个错误，{len(warnings)} 个警告")
    for e in errors[:20]:
        print("   ERROR " + e)
    for w in warnings[:10]:
        print("   WARN  " + w)

    # 句式多样性：相邻两首不能是同一个句式开头
    if SYNTAX_MAP.exists():
        smap = json.loads(SYNTAX_MAP.read_text(encoding="utf-8"))
        seq = [(f, smap.get(f, "")) for f in sorted(songs)]
        dup = [(a[0], b[0], a[1]) for a, b in zip(seq, seq[1:]) if a[1] and a[1] == b[1]]
        if dup:
            warnings.append(f"相邻两首句式相同 {len(dup)} 处（不一定是错，但读起来会平）")
            for x in dup[:6]:
                print("   WARN  相邻句式相同 " + x[0] + " / " + x[1] + " → " + x[2])

    # 线索开头雷同检测：多少首以相同的前 3 个字开头
    heads = {}
    for f, m in songs.items():
        h = re.sub(r"\s", "", m.get("clue", ""))[:3]
        heads.setdefault(h, []).append(f)
    crowded = {h: v for h, v in heads.items() if len(v) >= 4}
    if crowded:
        warnings.append(f"有 {len(crowded)} 种开头被 4 首以上共用：{list(crowded)[:6]}")
        for h, v in crowded.items():
            print("   WARN  开头雷同 " + h + " ×" + str(len(v)) + " → " + v[0])

    if errors:
        print("\n[!] 有错误，未写入。修好后再跑一次。")
        sys.exit(1)

    if dry:
        print("\n(--dry-run) 未写入。去掉 --dry-run 就会落盘。")
        return

    SONGS.write_text(json.dumps(songs, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[3/4] 已写入 {SONGS}")

    # 顺带核对年份初判：Gemini 的 q1 里如果带了新年份，提醒更新
    print("[4/4] 提示：如果 Gemini 修正了发行年份，请同步更新 gemini-questions.json 的 year_guess")
    print("      然后重跑 gen_questions.py（线索里的年龄可能需要跟着改）")


if __name__ == "__main__":
    main()
