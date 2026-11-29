#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 songs.json 里的 58 首**文案**同步进 index.html 的 SONG_SCORES 块。

为什么不用 build.py：
    build.py 是从旧版 radio.src.html 重建整个页面的，
    而现在的正本 index.html = 用户新版页面 + 双人电台 AI 模块，
    用 build.py 重建会把 AI 模块整个丢掉。
    所以这里只做一件最小的事：替换曲库数据块，其余一个字不动。

乐谱全文（md 字段）从乐谱目录读（和 build.py 同一个来源）。

用法:
    python3 sync_songs.py                     # 同步并就地改写 index.html
    python3 sync_songs.py --check             # 只检查是否一致
    python3 sync_songs.py --songs-dir <目录>
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = ROOT / "index.html"
SONGS = ROOT / "src" / "songs.json"
DEFAULT_SONGS_DIR = pathlib.Path.home() / "Desktop" / "未命名文件夹"

BLOCK_RE = re.compile(r"(const SONG_SCORES = \[\n)(.*?)(\n    \];)", re.S)


def frontmatter(md):
    out = {}
    mm = re.match(r"^---\s*\n(.*?)\n---", md, re.S)
    if not mm:
        return out
    for line in mm.group(1).split("\n"):
        if ":" in line:
            k, v = line.split(":", 1)
            out[k.strip()] = v.strip()
    return out


DIMS = json.loads((ROOT / "src" / "song_dimensions.json").read_text(encoding="utf-8"))


def build_block(songs, songs_dir):
    lib = []
    missing = []
    for i, (f, m) in enumerate(sorted(songs.items()), 1):
        p = songs_dir / f
        if not p.exists():
            missing.append(f)
            continue
        md = p.read_text(encoding="utf-8")
        fm = frontmatter(md)
        lib.append(
            "    {\n"
            f"      no: '{i:03d}', file: {json.dumps(f, ensure_ascii=False)},\n"
            f"      title: {json.dumps(fm.get('title',''), ensure_ascii=False)}, artist: {json.dumps(fm.get('artist',''), ensure_ascii=False)},\n"
            f"      key: {json.dumps(fm.get('key','C'), ensure_ascii=False)}, bpm: {int(fm.get('tempo',84) or 84)}, meter: {json.dumps(fm.get('meter','4/4'), ensure_ascii=False)},\n"
            f"      clue: {json.dumps(m['clue'], ensure_ascii=False)}, answer: {json.dumps(m['answer'], ensure_ascii=False)}, hint: {json.dumps(m.get('hint',''), ensure_ascii=False)},\n"
            f"      keywords: {json.dumps(m.get('keywords',[]), ensure_ascii=False)}, hooks: {json.dumps(m.get('hooks',[]), ensure_ascii=False)},\n"
            f"      bubble: {json.dumps(m.get('bubble',''), ensure_ascii=False)}, ageHook: {json.dumps(m.get('age_hook',{}), ensure_ascii=False)},\n"
            f"      dimension: {json.dumps(DIMS.get(f,{}).get('dimension',''), ensure_ascii=False)},"
            f" year: {DIMS.get(f,{}).get('year', 0)},\n"
            f"      md: {json.dumps(md, ensure_ascii=False)}\n"
            "    }"
        )
    if missing:
        print(f"! 乐谱目录里缺 {len(missing)} 个文件，这些曲目本次不参与同步：{missing[:3]}…")
    return ",\n".join(lib)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--songs-dir", default=str(DEFAULT_SONGS_DIR))
    args = ap.parse_args()

    songs = json.loads(SONGS.read_text(encoding="utf-8"))
    html = INDEX.read_text(encoding="utf-8")
    m = BLOCK_RE.search(html)
    if not m:
        sys.exit("[!] 在 index.html 里找不到 SONG_SCORES 块")

    new_body = build_block(songs, pathlib.Path(args.songs_dir).expanduser())
    if not new_body:
        sys.exit("[!] 没读到任何乐谱，检查 --songs-dir")

    new_block = m.group(1) + new_body + m.group(3)
    if new_body == m.group(2):
        print(f"✔ 曲库块已是最新的（{len(songs)} 首），无需改动")
        return

    print(f"· 曲库块有差异：页面 {len(m.group(2))} 字符 → 新 {len(new_body)} 字符")
    if args.check:
        print("(--check) 未写入")
        return
    INDEX.write_text(html[: m.start()] + new_block + html[m.end():], encoding="utf-8")
    print(f"✔ 已同步进 {INDEX}")


if __name__ == "__main__":
    main()
