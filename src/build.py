#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
树洞电台 · 32和弦版 构建脚本（旧版页面专用）

⚠️ 现在的正本是项目根目录的 index.html。build.py 从旧版 radio.src.html 重建，
不包含双人电台 AI 模块，输出到 src/legacy-radio.html 仅作参考。
改文案 / 加歌请用 src/sync_songs.py。
------------------------------------------------------------------
把「树洞电台」网页 + 「32和弦 MD 播放器」的 chord32.js 引擎 + 一整个文件夹
的 32和弦 MD 乐谱，合成一个自包含的 HTML 单文件。

用法:
    python3 build.py [乐谱文件夹] [输出文件]

默认:
    乐谱文件夹 = ~/Desktop/未命名文件夹
    输出文件   = 树洞电台.html

以后只要往乐谱文件夹里丢新的 .md 文件，重新跑一次 build.py 即可，
新歌会自动出现在卡带架上。
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).parent
RADIO_SRC = ROOT / "radio.src.html"
ENGINE_SRC = ROOT / "chord32.js"
META_SRC = ROOT / "songs.json"

DEFAULT_SONGS = pathlib.Path.home() / "Desktop" / "未命名文件夹"
# 注意：正本是项目根目录的 index.html（用户新版页面 + 双人电台 AI 模块）。
# build.py 只能从旧版 radio.src.html 重建「没有 AI 模块的旧页面」，
# 写到 src/ 下，避免误覆盖正本。改文案请用 src/sync_songs.py。
DEFAULT_OUT = ROOT / "legacy-radio.html"

# 乐谱文件夹里的冗余文件（文件名与内容对不上 / 与其他文件重复）
#   083_大约在冬季_32和弦改.md → 内容其实是《容易受伤的女人》，与 028 逐字相同
#   082_无地自容_32和弦改.md   → 内容是《大约在冬季》的早期草稿（♩=107），已由 090 修正版取代
SKIP_FILES = {
    "083_大约在冬季_32和弦改.md",
    "082_无地自容_32和弦改.md",
}


# ---------------------------------------------------------------- 乐谱解析
def parse_frontmatter(text):
    """从 32chord-md 的 YAML 头里取出 title / artist / key / tempo 等字段。"""
    meta = {}
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.S)
    if not m:
        return meta
    for line in m.group(1).split("\n"):
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        meta[k.strip()] = v.strip()
    return meta


def collect_songs(songs_dir, meta_map):
    """扫描文件夹里的 .md，每个文件生成一条磁带数据。"""
    files = sorted(
        p for p in songs_dir.glob("*.md")
        if not p.name.startswith(".") and p.name not in SKIP_FILES
    )
    songs = []
    for p in files:
        text = p.read_text(encoding="utf-8")
        fm = parse_frontmatter(text)
        m = meta_map.get(p.name, {})
        title = fm.get("title") or p.stem
        artist = fm.get("artist") or ""
        answer = m.get("answer") or f"《{title}》" + (f"（{artist}）" if artist else "")
        songs.append(
            {
                "file": p.name,
                "title": title,
                "artist": artist,
                "key": fm.get("key", "C"),
                "tempo": int(fm.get("tempo", 84) or 84),
                "meter": fm.get("meter", "4/4"),
                "clue": m.get("clue", title),
                "answer": answer,
                "hint": m.get("hint", f"这是{artist or '经典'}的《{title}》"),
                "keywords": m.get("keywords", [title.lower(), artist.lower()]),
                "hooks": m.get(
                    "hooks",
                    ["这旋律一响，好多旧时光就跟着浮上来了。你心里有什么想回忆的，随便讲讲就行。"],
                ),
                "bubble": m.get("bubble", ""),
                "age_hook": m.get("age_hook", {}),
                "md": text,
            }
        )
    return songs


def check_health(songs, songs_dir):
    """构建前体检：重名、缺文案、文件名与内容不符。"""
    import collections

    print("[2b] 曲库体检")
    skipped = sorted(p.name for p in songs_dir.glob("*.md") if p.name in SKIP_FILES)
    for name in skipped:
        print(f"    · 跳过冗余文件: {name}")

    dup = collections.defaultdict(list)
    for s in songs:
        dup[(s["title"], s["artist"])].append(s["file"])
    for (t, a), fs in dup.items():
        if len(fs) > 1:
            print(f"    ! 同名同艺人 ×{len(fs)}: 《{t}》({a}) → {fs}")

    for s in songs:
        stem = re.sub(r"^\d+_", "", s["file"]).replace(".md", "")
        core = re.sub(r"_32和弦.*$", "", stem)
        core = re.sub(r"（.*?）$", "", core).replace("《", "").replace("》", "")
        if core and core not in s["title"] and s["title"] not in core:
            print(f"    ! 文件名与内容不符: {s['file']} → 实际是《{s['title']}》({s['artist']})")


# ---------------------------------------------------------------- 补丁工具
def cut(text, start_marker, end_marker, replacement, label):
    """把 [start_marker, end_marker) 之间的内容替换成 replacement。"""
    i = text.find(start_marker)
    if i < 0:
        sys.exit(f"[!] 找不到锚点（{label}）: {start_marker[:60]!r}")
    j = text.find(end_marker, i)
    if j < 0:
        sys.exit(f"[!] 找不到结束锚点（{label}）: {end_marker[:60]!r}")
    removed = j - i
    text = text[:i] + replacement + text[j:]
    print(f"    · {label}: 替换 {removed:,} 字符 → {len(replacement):,} 字符")
    return text


def sub(text, old, new, label, count=0):
    n = text.count(old)
    if n == 0:
        sys.exit(f"[!] 找不到待替换文本（{label}）: {old[:70]!r}")
    if count and n != count:
        print(f"    ! {label}: 预期 {count} 处，实际 {n} 处")
    text = text.replace(old, new)
    print(f"    · {label}: 替换 {n} 处")
    return text


# ---------------------------------------------------------------- 主流程
def build(songs_dir, out_path):
    print(f"[1/6] 读取源文件")
    html = RADIO_SRC.read_text(encoding="utf-8")
    engine = ENGINE_SRC.read_text(encoding="utf-8")
    meta_map = json.loads(META_SRC.read_text(encoding="utf-8"))

    print(f"[2/6] 扫描乐谱: {songs_dir}")
    songs = collect_songs(songs_dir, meta_map)
    if not songs:
        sys.exit("[!] 乐谱文件夹里没有 .md 文件")
    check_health(songs, songs_dir)
    for i, s in enumerate(songs, 1):
        print(f"    · #{i:03d} {s['title']:<12} {s['artist']:<18} {s['key']} {s['tempo']}BPM")
    missing = [s["file"] for s in songs if s["file"] not in meta_map]
    if missing:
        print(f"    ! 以下文件在 songs.json 里没有线索文案（已用标题兜底）: {missing}")

    print(f"[3/6] 生成曲库数据")
    lib = []
    for i, s in enumerate(songs, 1):
        lib.append(
            "    {{\n"
            "      no: '{no}', file: {file}, title: {title}, artist: {artist},\n"
            "      key: {key}, bpm: {bpm}, meter: {meter},\n"
            "      clue: {clue}, answer: {answer}, hint: {hint},\n"
            "      keywords: {keywords}, hooks: {hooks},\n"
            "      bubble: {bubble}, ageHook: {age_hook},\n"
            "      md: {md}\n"
            "    }}".format(
                no=f"{i:03d}",
                file=json.dumps(s["file"], ensure_ascii=False),
                title=json.dumps(s["title"], ensure_ascii=False),
                artist=json.dumps(s["artist"], ensure_ascii=False),
                key=json.dumps(s["key"], ensure_ascii=False),
                bpm=s["tempo"],
                meter=json.dumps(s["meter"], ensure_ascii=False),
                clue=json.dumps(s["clue"], ensure_ascii=False),
                answer=json.dumps(s["answer"], ensure_ascii=False),
                hint=json.dumps(s["hint"], ensure_ascii=False),
                keywords=json.dumps(s["keywords"], ensure_ascii=False),
                hooks=json.dumps(s["hooks"], ensure_ascii=False),
                bubble=json.dumps(s.get("bubble", ""), ensure_ascii=False),
                age_hook=json.dumps(s.get("age_hook", {}), ensure_ascii=False),
                md=json.dumps(s["md"], ensure_ascii=False),
            )
        )
    library_js = ",\n".join(lib)

    print(f"[4/6] 改造树洞电台")

    # --- 4.1 删掉自制合成器常量（BASE_FREQ / KEY_SCALES / KEY_CHORDS） -------
    html = cut(
        html,
        "    const BASE_FREQ = {",
        "    const STICKER_THEMES = [",
        "",
        "删除自制音阶/和弦表",
    )

    # --- 4.2 换掉整个曲库（42 首手写音级 + 410 首数字串 → 9 盘真谱）--------
    lib_block = """    // =========================================================================
    // 1. 曲库：32和弦 MD 乐谱（文件夹里每个 .md = 一盘磁带）
    // =========================================================================
    const SONG_SCORES = [
{library}
    ];

    const TAPE_LIBRARY = SONG_SCORES.map((s, i) => {{
      const th = STICKER_THEMES[i % STICKER_THEMES.length];
      return Object.assign({{
        stickerBg: th.bg,
        stickerText: th.text
      }}, s, {{
        no: String(i + 1).padStart(3, '0')
      }});
    }});

    // 曲库摘要（编译后回填小节数等）
    let TAPE_BARS = {{}};

    // 卡带架：全部磁带随机排序装进随身听
    function drawTapes() {{
      const pool = [...TAPE_LIBRARY];
      for (let i = pool.length - 1; i > 0; i--) {{
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }}
      return pool;
    }}
    const ACTIVE_TAPES = drawTapes();

    // 当前播放引擎与乐谱缓存
    let musicEngine = null;
    const songCache = new Map();

    // 预编译全部乐谱：卡带架上能直接显示真实小节数，装带时零延迟
    // 用 DOMContentLoaded 而不是 load —— 页面引了 tailwind CDN，
    // load 事件可能迟迟不来，不能让它把预编译给卡住。
    function precompileAll() {{
      TAPE_LIBRARY.forEach((t) => {{
        try {{ getCompiledSong(t); }} catch (e) {{ console.warn('[32和弦] 预编译失败', t.file, e); }}
      }});
      renderTapeShelf();
    }}
    if (document.readyState === 'loading') {{
      document.addEventListener('DOMContentLoaded', () => setTimeout(precompileAll, 0));
    }} else {{
      setTimeout(precompileAll, 0);
    }}

""".format(library=library_js)
    html = cut(
        html,
        "    // 第一批 10 盘神秘磁带完整全曲（#01 - #10）",
        "    const state = {",
        lib_block,
        "替换曲库（460 首 → {} 盘真谱）".format(len(songs)),
    )

    # --- 4.3 删掉旧的 play32PolyStep 合成器 -------------------------------
    html = cut(
        html,
        "    // 32和弦多轨音符发声（电钢琴主奏 + 民谣分解琶音 + 低通温暖弦乐 + 贝斯 + 鼓点）",
        "    function stopPlayback() {",
        "",
        "删除旧合成器 play32PolyStep",
    )

    # --- 4.4 换掉播放控制：接上真正的 Chord32 引擎 -------------------------
    playback = """    // =========================================================================
    // 2. 32和弦 MD 播放引擎（Chord32 编译器 + Web Audio 合成）
    // =========================================================================
    function getCompiledSong(tape) {{
      if (songCache.has(tape.file)) return songCache.get(tape.file);
      let res;
      try {{
        res = Chord32.compile(tape.md);
      }} catch (e) {{
        console.error('[32和弦] 编译失败', tape.file, e);
        res = { song: null, report: { bars: 0, events: 0, errors: [String(e && e.message || e)], warnings: [] } };
      }}
      songCache.set(tape.file, res);
      if (res.song) TAPE_BARS[tape.file] = res.report.bars || res.song.bars.length;
      return res;
    }}

    function stopPlayback() {{
      state.playbackSessionId += 1;
      state.timers.forEach(t => clearTimeout(t));
      state.timers = [];
      if (musicEngine) {{
        try {{ musicEngine.stop(); }} catch (e) {{}}
        musicEngine = null;
      }}
      state.isPlaying = false;
      updateWalkmanVisuals();
    }}

    function startPlayback() {{
      stopPlayback();
      const sessionId = state.playbackSessionId;
      const tape = state.selectedTape;

      const res = getCompiledSong(tape);
      state.songReport = res.report;
      if (!res.song || !res.song.events.length) {{
        setTimeout(() => appendHostMessage(
          `磁带 #${tape.no} 的谱面出了点问题，我先把带子退回去，你等等我再试试。`, false), 280);
        return;
      }}

      const eng = new Chord32.Engine(res.song, { volume: 0.78 });
      musicEngine = eng;

      eng.on('state', (s) => {{
        if (sessionId !== state.playbackSessionId) return;
        state.isPlaying = (s === 'playing');
        updateWalkmanVisuals();
      }});
      eng.on('end', () => {{
        if (sessionId !== state.playbackSessionId) return;
        state.isPlaying = false;
        updateWalkmanVisuals();
      }});

      // 先把共享 AudioContext 拉起来：必须在用户手势里 resume，
      // 否则音频时钟不推进，音乐会「卡住不出声」。
      const ctx = getSharedAudioCtx();
      if (ctx && ctx.state !== 'running') {{
        Promise.resolve(ctx.resume()).catch(() => {{}});
      }}

      state.isPlaying = true;
      updateWalkmanVisuals();

      // 用户手势内直接启动；若被浏览器拦截，等下一次点击/按键再启动
      try {{
        eng.play();
      }} catch (e) {{
        console.warn('[32和弦] 播放启动失败', e);
      }}
      if (eng.ctx && eng.ctx.state !== 'running') {{
        const go = () => {{
          try {{ eng.play(); }} catch (e) {{}}
        }};
        ['pointerdown', 'keydown', 'touchstart'].forEach((n) =>
          document.addEventListener(n, go, { capture: true, once: true }));
      }}
    }}

"""
    # 去掉 Python 风格的花括号转义（这段不是 .format() 出来的）
    playback = playback.replace("{{", "{").replace("}}", "}")
    html = cut(
        html,
        "    function stopPlayback() {",
        "    // =========================================================================\n    // 3. 底部 Walkman 卡带仓交互",
        playback,
        "接入 Chord32 播放引擎",
    )

    # --- 4.5 改名：ACTIVE_100_TAPES → ACTIVE_TAPES 等 ------------------------
    html = sub(html, "ACTIVE_100_TAPES", "ACTIVE_TAPES", "ACTIVE_100_TAPES → ACTIVE_TAPES")
    html = sub(html, "reshuffle100Tapes", "reshuffleTapes", "reshuffle100Tapes → reshuffleTapes")

    # 修掉旧曲库残留引用（旧曲库已删，但这里还在找 FULL_LIBRARY_460）
    html = sub(
        html,
        "const found = ACTIVE_TAPES.find(t => t.no === tapeNo) || FULL_LIBRARY_460.find(t => t.no === tapeNo);",
        "const found = ACTIVE_TAPES.find(t => t.no === tapeNo) || TAPE_LIBRARY.find(t => t.no === tapeNo);",
        "修掉 FULL_LIBRARY_460 残留引用",
    )

    # --- 4.6 UI 文案 ---------------------------------------------------------
    html = sub(
        html,
        "⏏ 后台460首全曲库 · 本轮随机抽出100盘：",
        f"⏏ 后台{len(songs)}盘32和弦全曲 · 全部磁带：",
        "卡带架标题",
    )
    html = sub(
        html,
        'title="从460首全曲库重新随机抽取100盘"',
        'title="把卡带架里的磁带重新洗一次牌"',
        "洗牌按钮 title",
    )
    html = sub(html, "🎲 换一批100盘", "🎲 重新洗牌", "洗牌按钮文字")
    html = sub(
        html,
        "由 JS 渲染当前随机抽出的 100 颗小卡带造型",
        "由 JS 渲染卡带架上的小卡带造型",
        "抽屉注释3",
    )
    html = sub(
        html,
        "上方弹出 42 颗完整全曲小卡带",
        "上方弹出全部完整全曲小卡带",
        "代码注释",
    )
    html = sub(
        html,
        "后台曲库已扩充到整整 460 首完整全曲老歌，每次打开都会随机抽出 100 盘装进随身听卡带架！",
        f"后台曲库现在是 {len(songs)} 盘完整全曲 32 和弦老歌，全都装在随身听卡带架里！",
        "开场白 1",
    )
    html = sub(
        html,
        "随身听后台收录了 460 首完整全曲 32 和弦老歌，每次打开都会随机抽出 100 盘装进卡带架！",
        f"随身听后台收录了 {len(songs)} 盘完整全曲 32 和弦老歌，一盘不落全在卡带架里！",
        "开场白 2",
    )

    # --- 4.7 卡带信息：音符数 → 小节数 --------------------------------------
    html = sub(
        html,
        "if (insertBtn) insertBtn.textContent = `⤵ 咔哒装入小磁带 #${tape.no} (${tape.notes.length}音符全曲)`;",
        "if (insertBtn) insertBtn.textContent = `⤵ 咔哒装入小磁带 #${tape.no}（${TAPE_BARS[tape.file] || '—'} 小节 · 32和弦全曲）`;",
        "装带按钮动态文案",
    )
    html = sub(
        html,
        "<span>${selected ? '★已选' : `${t.notes.length}音`}</span>",
        "<span>${selected ? '★已选' : `${TAPE_BARS[t.file] || '—'}小节`}</span>",
        "卡带架小卡带文案",
    )
    html = sub(
        html,
        "document.getElementById('tapeSideTag').textContent = `SIDE A · #${tape.no} (32和弦全曲)`;",
        "document.getElementById('tapeSideTag').textContent = `SIDE A · #${tape.no} · 32和弦全曲`;",
        "磁带侧标（不泄露艺人，否则直接剧透）",
    )

    # --- 4.8 插入 chord32.js 引擎 + 谱面板 UI ------------------------------
    # 单例 AudioContext：UI 音效与 32和弦引擎必须共用同一个上下文，
    # 否则第二个 AudioContext 拿不到音频时钟，会导致音乐不推进。
    singleton = """    // =========================================================================
    // 0. 单例 AudioContext（UI 音效 + 32和弦引擎 共用同一个）
    // =========================================================================
    let SHARED_AUDIO_CTX = null;
    const NATIVE_AC = window.AudioContext || window.webkitAudioContext;
    if (NATIVE_AC) {
      const singletonAC = function () { return getSharedAudioCtx(); };
      window.AudioContext = singletonAC;
      window.webkitAudioContext = singletonAC;
    }
    function getSharedAudioCtx() {
      if (!SHARED_AUDIO_CTX && NATIVE_AC) {
        try { SHARED_AUDIO_CTX = new NATIVE_AC(); } catch (e) { SHARED_AUDIO_CTX = null; }
      }
      return SHARED_AUDIO_CTX;
    }

"""
    html = sub(
        html,
        """  <script>
    // =========================================================================
    // 1. 80后集体记忆 · 全部 42 首 100% 完整全曲 MIDI 乐谱库 + 32和弦多轨音源引擎
    // =========================================================================""",
        """  <script>
""" + singleton + """    // =========================================================================
    // 1. 曲库：32和弦 MD 乐谱 + 32和弦多轨音源引擎
    // =========================================================================""",
        "插入单例 AudioContext + 改脚本头注释",
    )

    html = sub(
        html,
        '  <script src="https://cdn.tailwindcss.com"></script>',
        '  <script src="https://cdn.tailwindcss.com"></script>\n'
        "  <script>\n"
        "  /* ==== 32和弦 MD 乐谱编译器 + Web Audio 播放引擎（单文件，无依赖） ==== */\n"
        f"{engine}\n"
        "  </script>",
        "内联 chord32.js 引擎",
    )


    # ensureAudioReady 改成单例上下文
    html = sub(
        html,
        """    async function ensureAudioReady() {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;

      if (!state.audioCtx || state.audioCtx.state === 'closed') {
        state.audioCtx = new AudioContextClass();
        const bufferSize = state.audioCtx.sampleRate * 0.4;
        state.noiseBuffer = state.audioCtx.createBuffer(1, bufferSize, state.audioCtx.sampleRate);
        const data = state.noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      }
      if (state.audioCtx.state !== 'running') {
        try {
          await state.audioCtx.resume();
        } catch (e) {}
      }
      return state.audioCtx;
    }""",
        """    async function ensureAudioReady() {
      const ctx = getSharedAudioCtx();
      if (!ctx) return null;
      state.audioCtx = ctx;
      if (!state.noiseBuffer) {
        const bufferSize = ctx.sampleRate * 0.4;
        state.noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = state.noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      }
      if (ctx.state !== 'running') {
        try {
          await ctx.resume();
        } catch (e) {}
      }
      return ctx;
    }""",
        "ensureAudioReady 改为单例上下文",
    )

    # --- 4.9 接入「气泡」：猜中之后单独冒出来的一句话 ------------------------
    html = sub(
        html,
        """        if (hitExact) {
          state.pendingGuessTape = null;
          state.guessAttemptCount = 0;
          const hook = tape.hooks[Math.floor(Math.random() * tape.hooks.length)];
          return `一耳朵就听出来了，正是${tape.answer}。${hook}`;
        }""",
        """        if (hitExact) {
          state.pendingGuessTape = null;
          state.guessAttemptCount = 0;
          // 气泡：猜中之后才冒出来（提前显示会剧透）
          state.pendingBubble = tape.bubble || '';
          const hook = tape.hooks[Math.floor(Math.random() * tape.hooks.length)];
          return `一耳朵就听出来了，正是${tape.answer}。${hook}`;
        }""",
        "猜中时记录气泡",
    )

    html = sub(
        html,
        """      guessAttemptCount: 0,""",
        """      guessAttemptCount: 0,
      pendingBubble: '',""",
        "state 加 pendingBubble",
    )

    html = sub(
        html,
        """      state.turnCount += 1;""",
        """      state.turnCount += 1;
      state.pendingBubble = '';""",
        "每轮对话重置气泡",
    )

    # 气泡专用渲染函数
    html = sub(
        html,
        """    function finishTypingNow() {""",
        """    // 磁带气泡：猜中歌名之后，主播的一句碎念单独飘出来
    function appendHostBubble(text) {
      if (!text) return;
      const list = document.getElementById('messageList');
      const row = document.createElement('div');
      row.className = 'flex items-start gap-2';
      row.innerHTML = `
        <div style="background-color: var(--bg-bubble-bot);" class="w-8 h-8 pixel-panel flex items-center justify-center shrink-0 mt-3 rounded opacity-70">
          <span style="color: var(--accent-mint);" class="font-vt text-[10px]">气</span>
        </div>
        <div class="max-w-[80%] flex flex-col items-start gap-1">
          <div style="background-color: var(--bg-bubble-bot);" class="pixel-panel px-3 py-2 rounded-md select-text" style="opacity:.92">
            <span style="color: var(--accent-mint);" class="font-vt text-[10px] tracking-widest">气 泡</span>
            <div style="color: var(--text-sub);" class="text-xs sm:text-[13px] leading-relaxed mt-1">${escapeHtml(text)}</div>
          </div>
        </div>
      `;
      list.appendChild(row);
      scrollToBottom();
    }

    function finishTypingNow() {""",
        "新增气泡渲染函数",
    )

    # 对话流程里把气泡插进去
    html = sub(
        html,
        """      const reply = buildRadioReply(val);
      setTimeout(() => {
        appendHostMessage(reply, false);
      }, 300);""",
        """      const reply = buildRadioReply(val);
      setTimeout(() => {
        appendHostMessage(reply, false);
      }, 300);""",
        "对话流程接入气泡",
    )

    # 修掉原页面的一个崩溃：打字动画共用 state.typingTimer / state.finishCallback，
    # 两条消息同时打字时会互相踩，老定时器活下来后回调已置空 → TypeError。
    # 改成每个动画自己持有自己的定时器与回调。
    html = sub(
        html,
        """      state.finishCallback = () => {
        clearInterval(state.typingTimer);
        contentEl.textContent = text;
        cursorEl.remove();
        state.isTyping = false;
        state.finishCallback = null;
        if (skipBtn) skipBtn.classList.add('hidden');
        scrollToBottom();
      };

      state.typingTimer = setInterval(() => {
        if (i < text.length) {
          contentEl.textContent += text[i++];
          if (i % 4 === 0 && i < 60) playChipBeep(480 + (i % 4) * 35, 0.02, 'triangle', 0.018);
          scrollToBottom();
        } else {
          state.finishCallback();
        }
      }, 26);""",
        """      let myTimer = null;
      const myFinish = () => {
        if (myTimer) {{ clearInterval(myTimer); myTimer = null; }}
        contentEl.textContent = text;
        cursorEl.remove();
        state.isTyping = false;
        if (state.finishCallback === myFinish) state.finishCallback = null;
        if (skipBtn) skipBtn.classList.add('hidden');
        scrollToBottom();
        // 气泡等正文打完再冒出来
        if (state.pendingBubble) {{
          const b = state.pendingBubble;
          state.pendingBubble = '';
          appendHostBubble(b);
        }}
      };

      state.finishCallback = myFinish;
      myTimer = setInterval(() => {
        if (i < text.length) {
          contentEl.textContent += text[i++];
          if (i % 4 === 0 && i < 60) playChipBeep(480 + (i % 4) * 35, 0.02, 'triangle', 0.018);
          scrollToBottom();
        } else {
          myFinish();
        }
      }, 26);
      state.typingTimer = myTimer;""",
        "修复打字动画定时器互相踩踏的崩溃",
    )

    print(f"[5/6] 写入: {out_path}")
    out_path.write_text(html, encoding="utf-8")
    print(f"[6/6] 完成 · {out_path} · {len(html):,} 字符")


if __name__ == "__main__":
    songs_dir = pathlib.Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DEFAULT_SONGS
    out = pathlib.Path(sys.argv[2]).expanduser() if len(sys.argv) > 2 else DEFAULT_OUT
    build(songs_dir, out)
