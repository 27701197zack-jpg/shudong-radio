/*!
 * chord32.js — 32和弦 MD 乐谱编译器 + Web Audio 播放引擎（单文件，无依赖）
 * 格式版本：32chord-md/1.1（向下兼容 1.0）
 *
 * 浏览器：<script src="chord32.js"><\/script> → window.Chord32
 * Node  ：const Chord32 = require('./chord32.js')
 *
 *   const { song, report } = Chord32.compile(mdText);   // MD → 歌曲对象（纯数据，可 JSON 序列化）
 *   const bytes = Chord32.toMidi(song);                 // Uint8Array，标准 MIDI 文件
 *   const eng = new Chord32.Engine(song);               // 仅浏览器：合成并播放（最多 32 声部）
 *   eng.on('bar', i => …); eng.play();
 *   Chord32.autoplay(eng);                              // 能放就放；被浏览器拦截时等第一次点击/按键再放
 *
 * 事件格式：[起始拍, 时值拍, 轨道id, MIDI音高, 力度0-1]
 */
(function (root, factory) {
  const lib = factory();
  if (typeof module === 'object' && module.exports) module.exports = lib;
  root.Chord32 = lib;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = '32chord-md/1.1';

  // ---------------------------------------------------------------- 常量
  const KEY_PC = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5, 'E#': 5,
    'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11 };
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const QUAL = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
    m7b5: [0, 3, 6, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], aug: [0, 4, 8], sus2: [0, 2, 7],
    sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10], add9: [0, 4, 7, 14], '6': [0, 4, 7, 9],
    m6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 14] };
  const CHORD_RE = /^([A-G][#b]?)(maj7|m7b5|7sus4|m7|m6|dim7|dim|aug|sus4|sus2|add9|m|7|6|9)?(?:\/([A-G][#b]?))?(?::(\d+(?:\.\d+)?))?$/;
  // {? 升降 音级 八度 下划线 附点 ~? }? ~?
  const NOTE_RE = /^(\{?)([#b]?)([0-7])([',]*)(_{0,2})(\.?)(~?)(\}?)(~?)$/;
  const STRUMS = {
    folk: [[0, 'D', 1.0], [1, 'D', 0.8], [1.5, 'U', 0.6], [2.5, 'U', 0.65], [3, 'D', 0.8], [3.5, 'U', 0.6]],
    down4: [[0, 'D', 1.0], [1, 'D', 0.8], [2, 'D', 0.9], [3, 'D', 0.8]],
    hold: [[0, 'D', 1.0]]
  };
  const GRID_ACC = { D: 1.0, d: 0.75, U: 0.7, u: 0.55, X: 0.6, x: 0.45 };
  const REL = { lead: 0.15, bell: 1.0, pad: 0.25, pluck: 0.35, bass: 0.12, drum: 0.4 };
  const NC_RE = /^(?:N\.?C\.?|无|[—–\-－]+)$/i;   // 无和弦（N.C.）
  const DEFAULT_TRACKS = [
    { id: 'lead', preset: 'lead', vol: 0.9, pan: 0 }, { id: 'bell', preset: 'bell', vol: 0.75, pan: 0.2 },
    { id: 'guitar', preset: 'pad', vol: 0.7, pan: -0.25 }, { id: 'arp', preset: 'pluck', vol: 0.5, pan: 0.35 },
    { id: 'bass', preset: 'bass', vol: 0.85, pan: 0 }, { id: 'drum', preset: 'drum', vol: 0.65, pan: 0 }];

  const mod = (a, n) => ((a % n) + n) % n;
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const r3 = (x) => Math.round(x * 1e3) / 1e3;
  const cnt = (s, ch) => s.split(ch).length - 1;
  const num = (v, d) => { const x = parseFloat(v); return isNaN(x) ? d : x; };

  // ---------------------------------------------------------------- MD 解析
  function cells(line) {
    return line.trim().replace(/^\|+/, '').replace(/\|+$/, '').split('|').map((c) => c.trim());
  }

  function parseMd(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const meta = {}; let i = 0;
    if (lines.length && lines[0].trim() === '---') {
      i = 1;
      while (i < lines.length && lines[i].trim() !== '---') {
        const ln = lines[i];
        if (ln.indexOf(':') >= 0 && !ln.trim().startsWith('#')) {
          const k = ln.slice(0, ln.indexOf(':')).trim();
          meta[k] = ln.slice(ln.indexOf(':') + 1).split(/\s+#\s/)[0].trim();
        }
        i++;
      }
      i++;
    }
    const tracks = [], strums = [], sections = {}, order = [], form = [];
    let h2 = null, cur = null, header = null, inCode = null;
    for (; i < lines.length; i++) {
      const s = lines[i].trim();
      if (s.startsWith('```')) { inCode = inCode === null ? (s.slice(3).trim() || 'code') : null; continue; }
      if (inCode !== null) { if (inCode === 'form') form.push(s); continue; }
      if (s.startsWith('## ')) { h2 = s.slice(3).trim(); cur = null; header = null; continue; }
      if (s.startsWith('### ')) {
        const m = /^(\S+)\s*(.*)$/.exec(s.slice(4).trim());
        cur = { id: m[1], title: m[2] || m[1], opts: {}, rows: [] };
        sections[cur.id] = cur; order.push(cur.id); header = null; continue;
      }
      if (s.startsWith('>') && cur) {
        s.slice(1).split('|').forEach((kv) => {
          const p = kv.indexOf(':');
          if (p >= 0) cur.opts[kv.slice(0, p).trim()] = kv.slice(p + 1).trim();
        });
        continue;
      }
      if (s.startsWith('|')) {
        const cs = cells(s);
        if (cs.every((c) => !c || /^:?-{2,}:?$/.test(c))) continue;
        if (!header) { header = cs; continue; }
        const row = {};
        header.forEach((h, k) => { row[h] = k < cs.length ? cs[k] : ''; });
        if (cur) cur.rows.push(row);
        else if (h2 && (h2.indexOf('轨道') >= 0 || /track/i.test(h2))) tracks.push(row);
        else if (h2 && (h2.indexOf('节奏型') >= 0 || /strum|pattern/i.test(h2))) strums.push(row);
      }
    }
    return { meta, tracks, strums, sections, order, form: form.join(' ') };
  }

  function parseForm(txt) {
    const items = [];
    txt.split(/[,，→\s]+/).forEach((tok) => {
      if (!tok) return;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?(?:[*×](\d+))?$/.exec(tok);
      if (!m) throw new Error('曲式无法解析: ' + tok);
      items.push({ id: m[1], pass: +(m[2] || 1), rep: +(m[3] || 1), explicit: m[2] !== undefined });
    });
    return items;
  }

  function parseChords(txt, beats) {
    const parsed = []; let fixed = 0, free = 0;
    txt.split(/\s+/).filter(Boolean).forEach((t) => {
      const m = CHORD_RE.exec(t);
      if (!m) throw new Error("无法识别的和弦 '" + t + "'");
      const b = m[4] !== undefined ? parseFloat(m[4]) : null;
      parsed.push({ name: t.split(':')[0], root: m[1], q: m[2] || '', bass: m[3], b });
      if (b !== null) fixed += b; else free++;
    });
    const each = free ? (beats - fixed) / free : 0;
    const out = []; let pos = 0;
    parsed.forEach((p) => {
      const d = p.b !== null ? p.b : each;
      out.push({ name: p.name, root: KEY_PC[p.root], ivs: QUAL[p.q], bass: p.bass ? KEY_PC[p.bass] : KEY_PC[p.root], start: pos, end: pos + d });
      pos += d;
    });
    if (Math.abs(pos - beats) > 1e-6) throw new Error('和弦拍数合计 ' + fmtNum(pos) + '，应为 ' + fmtNum(beats));
    return out;
  }
  const fmtNum = (x) => String(+x.toFixed(4));

  function voicing(ch) {
    const base = 52 + mod(ch.root - 52, 12);
    const notes = ch.ivs.map((i) => base + i);
    if (ch.ivs.length === 3) notes.push(base + 12);
    return Array.from(new Set(notes.map((n) => (n > 76 ? n - 12 : n)))).sort((a, b) => a - b);
  }
  const bassNote = (pc) => 40 + mod(pc - 40, 12);

  function gridHits(grid, bpb) {
    const g = grid.replace(/\s+/g, '');
    const step = bpb / g.length, hits = [];
    for (let k = 0; k < g.length; k++) {
      const c = g[k];
      if (!(c in GRID_ACC)) continue;
      hits.push([k * step, c.toUpperCase() === 'X' ? 'X' : c.toUpperCase(), GRID_ACC[c]]);
    }
    return hits;
  }
  const cmpHit = (a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || (a[2] - b[2]);

  // ---------------------------------------------------------------- 编译
  function compile(text) {
    const P = parseMd(text);
    const meta = P.meta, errors = [], warns = [];
    const key = meta.key || 'C';
    const scale = SCALES[meta.mode] || SCALES.major;
    const tonicPc = KEY_PC[key];
    if (tonicPc === undefined) errors.push("未知调号 key: '" + key + "'");
    const tonic = 12 * (parseInt(meta.base_octave || '4', 10) + 1) + (tonicPc || 0);
    const scalePcs = new Set(scale.map((s) => mod((tonicPc || 0) + s, 12)));
    const [mn, md] = (meta.meter || '4/4').split('/').map((x) => parseInt(x, 10));
    const bpb = mn * 4 / md;
    const tempo = num(meta.tempo, 100);

    let tracks = P.tracks.map((r) => {
      const id = r['轨道'] || r.track;
      return id ? { id, preset: r['音色'] || r.preset || 'lead', vol: num(r['音量'] || r.vol, 0.8),
        pan: num(r['声像'] || r.pan, 0), desc: r['说明'] || '' } : null;
    }).filter(Boolean);
    if (!tracks.length) tracks = DEFAULT_TRACKS.map((t) => Object.assign({}, t));
    tracks.forEach((t) => {
      if (!(t.preset in REL)) {
        errors.push("[轨道 " + t.id + "] 音色 '" + t.preset + "' 不存在，只能是 " + Object.keys(REL).join(' / ') + "（已临时按 lead 播放）");
        t.preset = 'lead';
      }
    });
    const presetOf = {}; tracks.forEach((t) => { presetOf[t.id] = t.preset; });

    const grids = {};
    P.strums.forEach((r) => {
      const n = r['名称'] || r.name, g = r['网格'] || r.grid;
      if (n && g) grids[n] = g;
    });

    // 展开曲式
    let formItems = [];
    try { formItems = parseForm(P.form); } catch (e) { errors.push(e.message); }
    if (!P.form.trim()) errors.push('缺少 ```form 曲式代码块');
    const seq = [], markers = [];
    formItems.forEach((it) => {
      const sec = P.sections[it.id];
      if (!sec) { errors.push('曲式引用了不存在的段落: ' + it.id); return; }
      for (let r = 0; r < it.rep; r++) {
        const lab = sec.title + (it.explicit ? ' ' + it.pass : '') + (it.rep > 1 ? ' ×' + (r + 1) : '');
        markers.push({ beat: seq.length * bpb, sec: sec.id, label: lab });
        sec.rows.forEach((row, k) => seq.push({ sec, pass: it.pass, row, first: k === 0, last: k === sec.rows.length - 1 }));
      }
    });
    const where = (sec, row) => '[' + sec.id + ' 第' + (row['小节'] || '?') + '小节]';
    const melOf = (row, p) => ((row['旋律' + p] || '').trim() ? row['旋律' + p] : (row['旋律'] || ''));
    const hasLyrCol = (sec, p) => sec.rows.some((r) => ('词' + p) in r);
    const lyrOf = (row, p, sec) => ((sec && p > 1 && !hasLyrCol(sec, p)) ? row['词1'] : row['词' + p]) || '';   // 没有 词n 列时沿用 词1

    // 和弦
    const barChords = []; let prev = null;
    seq.forEach(({ sec, row }) => {
      const txt = (row['和弦'] || '').trim(); let ch;
      if (NC_RE.test(txt)) {
        ch = []; prev = null;                     // N.C.：本小节没有和声
      } else if (txt === '' || txt === '%') {
        ch = prev ? [Object.assign({}, prev[prev.length - 1], { start: 0, end: bpb })] : [];
      } else {
        try { ch = parseChords(txt, bpb); } catch (e) { errors.push(where(sec, row) + ' ' + e.message); ch = prev || []; }
      }
      barChords.push(ch);
      if (ch.length) prev = ch;
    });

    // 旋律
    const pitchOf = (acc, deg, octs) => tonic + scale[+deg - 1] + 12 * (cnt(octs, "'") - cnt(octs, ',')) + (acc === '#' ? 1 : acc === 'b' ? -1 : 0);
    const mel = [];
    seq.forEach(({ sec, pass, row }, i) => {
      const items = []; let trip = false;
      melOf(row, pass).split(/\s+/).filter(Boolean).forEach((tok) => {
        if (tok === '-') {
          if (!items.length) { errors.push(where(sec, row) + " 增时线 '-' 不能在小节开头"); return; }
          items[items.length - 1].dur += 1; return;
        }
        const m = NOTE_RE.exec(tok);
        if (!m) { errors.push(where(sec, row) + " 无法识别的音符记号 '" + tok + "'"); return; }
        if (m[1]) { if (trip) errors.push(where(sec, row) + ' 三连音括号嵌套'); trip = true; }
        let dur = [1, 0.5, 0.25][m[5].length] * (m[6] ? 1.5 : 1);
        if (trip) dur *= 2 / 3;
        if (m[8]) { if (!trip) errors.push(where(sec, row) + " 多余的 '}'"); trip = false; }
        items.push({ pitch: m[3] === '0' ? null : pitchOf(m[2], m[3], m[4]), dur, tie: !!(m[7] || m[9]) });
      });
      if (trip) errors.push(where(sec, row) + " 三连音缺少 '}'");
      const total = items.reduce((a, x) => a + x.dur, 0);
      if (Math.abs(total - bpb) > 1e-6) errors.push(where(sec, row) + ' 旋律时值合计 ' + fmtNum(total) + ' 拍，应为 ' + fmtNum(bpb) + ' 拍');
      let pos = i * bpb;
      items.forEach((x) => { mel.push(Object.assign({}, x, { beat: pos, sec })); pos += x.dur; });
    });

    const events = [];
    for (let j = 0; j < mel.length;) {
      const it = mel[j];
      if (it.pitch === null) { j++; continue; }
      let dur = it.dur, k = j;
      while (mel[k].tie && k + 1 < mel.length && mel[k + 1].pitch === it.pitch) { k++; dur += mel[k].dur; }
      if (mel[k].tie && (k + 1 >= mel.length || mel[k + 1].pitch !== it.pitch))
        warns.push('[' + it.sec.id + '] 第 ' + fmtNum(it.beat / bpb + 1) + ' 小节的延音线后面不是同音，已忽略');
      const opts = it.sec.opts;
      const vel = Math.abs(it.beat % 1) < 1e-6 ? 0.95 : 0.82;
      events.push([it.beat, dur * 0.93, opts.lead || 'lead', it.pitch, vel]);
      const dbl = opts.double || 'none';
      if (dbl && dbl !== 'none') {
        const at = dbl.indexOf('@');
        const dt = at >= 0 ? dbl.slice(0, at) : dbl, semi = at >= 0 ? parseInt(dbl.slice(at + 1) || '0', 10) : 0;
        events.push([it.beat, dur * 0.93, dt, it.pitch + semi, vel * 0.55]);
      }
      j = k + 1;
    }

    // 字数检查：每个实际演奏的小节，发音的音符数（不含休止和被延音线连过来的音）不能少于歌词字数
    const sylCount = (t) => {
      t = String(t || '').replace(/[（(][^）)]*[）)]/g, '');     // 括号里的字不计（如儿化音「花(儿)」）
      const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
      const lat = (t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z']+/g) || []).length;
      return cjk + lat;
    };
    const attacks = new Array(seq.length).fill(0);
    mel.forEach((it, q) => {
      if (it.pitch === null) return;
      const pv = q > 0 ? mel[q - 1] : null;
      if (pv && pv.tie && pv.pitch === it.pitch) return;
      attacks[Math.floor(it.beat / bpb + 1e-9)]++;
    });
    const sylSeen = new Set();
    seq.forEach(({ sec, pass, row }, i) => {
      const ly = lyrOf(row, pass, sec), n = sylCount(ly);
      const key = sec.id + '|' + (row['小节'] || i) + '|' + melOf(row, pass) + '|' + ly;
      if (!n || sylSeen.has(key)) return;
      sylSeen.add(key);
      if (n > attacks[i]) errors.push(where(sec, row) + (pass > 1 ? ' 第' + pass + '遍' : '') + ' 歌词「' + ly.replace(/\s+/g, '') + '」' + n +
        ' 个字，但只有 ' + attacks[i] + ' 个发音的音符：漏了音、多了字、字放错了小节，或把延音线连过来的音当成了新音');
    });

    // 伴奏
    const stepDown = (m) => { m -= 1; while (!scalePcs.has(mod(m, 12))) m -= 1; return m; };
    seq.forEach(({ sec, last, first }, i) => {
      const t0 = i * bpb, opts = sec.opts, ch = barChords[i];
      if (!ch.length) return;
      const chordAt = (pos) => { for (const c of ch) if (c.start - 1e-6 <= pos && pos < c.end - 1e-6) return c; return ch[ch.length - 1]; };

      const style = opts.strum || 'folk';
      let base = null;
      if (STRUMS[style]) base = STRUMS[style];
      else if (grids[style]) base = gridHits(grids[style], bpb);
      else if (style !== 'none') { errors.push("[" + sec.id + "] 未定义的扫弦型 '" + style + "'"); }
      if (base) {
        const hits = base.filter((h) => h[0] < bpb).map((h) => h.slice());
        ch.forEach((c) => { if (hits.every((h) => Math.abs(h[0] - c.start) > 1e-6)) hits.push([c.start, 'D', 0.9]); });
        hits.sort(cmpHit);
        hits.forEach((h, hi) => {
          const [pos, dirn, acc] = h, c = chordAt(pos);
          let notes = voicing(c);
          if (dirn === 'X') {                       // 切音：极短的闷音和弦
            notes.forEach((n, ni) => events.push([t0 + pos + ni * 0.01, 0.06, 'guitar', n, acc]));
            return;
          }
          if (dirn === 'U') notes = notes.slice().reverse().slice(0, 3);
          let nxt = hi + 1 < hits.length ? hits[hi + 1][0] : bpb;
          if (style === 'hold') nxt = c.end + (last ? 2 : 0);
          notes.forEach((n, ni) => {
            const st = pos + ni * 0.03;
            events.push([t0 + st, Math.max(0.05, nxt - st - 0.02), 'guitar', n, acc * (dirn === 'U' ? 0.85 : 1)]);
          });
        });
      }

      const bstyle = opts.bass || 'walk';
      if (bstyle !== 'none') {
        ch.forEach((c, ci) => {
          const bm = bassNote(c.bass), L = c.end - c.start;
          if (bstyle === 'root' || L < bpb) {
            const ring = style === 'hold' && last ? 2 : 0;
            events.push([t0 + c.start, L * 0.95 + ring, 'bass', bm, 0.9]);
            return;
          }
          if (bpb < 4) {                            // 3/4、2/4：根音 + 五音
            events.push([t0, Math.min(1.4, bpb * 0.45), 'bass', bm, 0.95]);
            if (bpb >= 3) events.push([t0 + 2, 0.9, 'bass', bm + 7 <= 55 ? bm + 7 : bm - 5, 0.8]);
            return;
          }
          events.push([t0, 1.4, 'bass', bm, 0.95]);
          const fifth = bm + 7 <= 55 ? bm + 7 : bm - 5;
          let approach = null;
          if (bstyle === 'walk' && ci === ch.length - 1 && i + 1 < seq.length && barChords[i + 1].length) {
            const nb = bassNote(barChords[i + 1][0].bass);
            for (const cand of [nb, nb - 12, nb + 12]) {
              if (Math.abs(cand - bm) >= 1 && Math.abs(cand - bm) <= 2) { const a2 = stepDown(cand); approach = [stepDown(a2), a2]; break; }
            }
          }
          if (approach) {
            events.push([t0 + 2, 0.95, 'bass', fifth, 0.8]);
            events.push([t0 + 3, 0.45, 'bass', approach[0], 0.8]);
            events.push([t0 + 3.5, 0.45, 'bass', approach[1], 0.85]);
          } else events.push([t0 + 2, 1.8, 'bass', fifth, 0.8]);
        });
      }

      if (opts.arp === 'on') {
        const ord = [0, 1, 2, 3, 2, 1, 2, 3];
        for (let k = 0; k < Math.floor(bpb * 2); k++) {
          const pos = k * 0.5, v = voicing(chordAt(pos));
          const tones = v.slice(0, 3).map((x) => x + 12).concat([v[0] + 24]);
          events.push([t0 + pos, 0.45, 'arp', tones[ord[k % 8] % tones.length], k % 2 === 0 ? 0.7 : 0.55]);
        }
      }

      const dst = opts.drums || 'none'; let D = [];
      const hats = (open) => { const a = []; for (let k = 0; k < Math.floor(bpb * 2); k++) a.push(open && k * 0.5 === 3.5 ? [k * 0.5, 46, 0.5] : [k * 0.5, 42, k % 2 === 0 ? 0.5 : 0.3]); return a; };
      if (dst === 'light') {
        D = [[0, 36, 0.6]];
        for (let k = 0; k < Math.floor(bpb * 2); k++) D.push([k * 0.5, 42, k % 2 === 0 ? 0.35 : 0.2]);
      } else if (dst === 'beat' || dst === 'full') {
        D = [[0, 36, 0.9], [2, 36, 0.8], [1, 38, 0.8], [3, 38, 0.85]];
        if (dst === 'full') D.push([1.5, 36, 0.55], [3.5, 36, 0.4]);
        D = D.concat(hats(dst === 'full'));
        if (dst === 'full' && first) D.push([0, 49, 0.8]);
        if (last && bpb >= 4) D = D.filter((d) => d[0] < 3).concat([[3, 36, 0.7]], [0, 1, 2, 3].map((q) => [3 + q * 0.25, 38, 0.45 + q * 0.12]));
        D = D.filter((d) => d[0] < bpb);
      } else if (dst === 'crash') D = [[0, 49, 0.9], [0, 36, 1.0]];
      D.forEach(([pos, m, v]) => events.push([t0 + pos, 0.25, 'drum', m, v]));
    });

    for (const e of events) if (!(e[2] in presetOf)) { errors.push("事件使用了未定义的轨道 '" + e[2] + "'（请在「轨道」表中添加）"); break; }
    const ev = events.map((e) => [r4(e[0]), r4(e[1]), e[2], Math.round(e[3]), r3(e[4])]);
    ev.sort((a, b) => (a[0] - b[0]) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) || (a[3] - b[3]));

    // 峰值声部估算
    const pts = [];
    ev.forEach((e) => { pts.push([e[0], 1]); pts.push([e[0] + e[1] + (REL[presetOf[e[2]]] !== undefined ? REL[presetOf[e[2]]] : 0.2), -1]); });
    pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    let curV = 0, peak = 0; pts.forEach((p) => { curV += p[1]; if (curV > peak) peak = curV; });

    const bars = seq.map(({ sec, pass, row }, i) => ({ t: i * bpb, sec: sec.id, title: sec.title, pass, src: row['小节'] || '',
      chords: row['和弦'] || '%', mel: melOf(row, pass), lyric: lyrOf(row, pass, sec) }));

    // 接缝检查：段落衔接（反复、跳转）处，前一小节句尾的歌词在曲中别处后面接的是什么
    const plain = (t) => String(t || '').replace(/[\s（）()，,。、·…!！?？]/g, '');
    const LY = bars.map((b) => plain(b.lyric));
    const joins = [];
    markers.forEach((mk, k) => {
      if (k === 0) return;
      const b = Math.round(mk.beat / bpb), pb = bars[b - 1], nb = bars[b];
      if (!pb || !nb) return;
      const before = LY[b - 1], after = LY[b];
      const jn = { bar: b, from: pb.sec + ' 第' + pb.src + '小节', to: nb.sec + ' 第' + nb.src + '小节', before: before, after: after, ok: null, expect: [] };
      if (before.length >= 2 && after) {
        const tail = before.slice(-3), fol = new Set();
        for (let i = 0; i + 1 < LY.length; i++) {
          if (i === b - 1 || !LY[i] || !LY[i + 1]) continue;
          if (LY[i].endsWith(tail)) fol.add(LY[i + 1][0]);
        }
        if (fol.size) { jn.expect = Array.from(fol); jn.ok = fol.has(after[0]); }
        if (jn.ok === false) warns.push('[接缝 ' + jn.from + ' → ' + jn.to + '] 「…' + tail + '」在曲中别处后面接的是「' + jn.expect.join('/') +
          '…」，这里接的是「' + after.slice(0, 4) + '…」：反复或跳转可能走错了');
      }
      joins.push(jn);
    });
    const score = [], seen = new Set();
    seq.forEach(({ sec }) => {
      if (seen.has(sec.id)) return; seen.add(sec.id);
      const lcols = Array.from(new Set([].concat(...sec.rows.map((r) => Object.keys(r).filter((k) => /^词\d+$/.test(k))))))
        .sort((a, b) => +a.slice(1) - +b.slice(1));
      const mcols = Array.from(new Set([].concat(...sec.rows.map((r) => Object.keys(r).filter((k) => /^旋律\d+$/.test(k))))))
        .sort((a, b) => +a.slice(2) - +b.slice(2));
      score.push({ id: sec.id, title: sec.title, opts: sec.opts, rows: sec.rows.map((r) => ({ src: r['小节'] || '', chords: r['和弦'] || '',
        mel: r['旋律'] || '', alt: mcols.map((c) => r[c] || '').filter(Boolean), lyrics: lcols.map((c) => r[c] || ''), note: r['备注'] || '' })) });
    });

    const poly = parseInt(meta.polyphony || '32', 10);
    const totalBeats = seq.length * bpb;
    if (peak > poly) warns.push('估算峰值声部 ' + peak + ' 超过 ' + poly + '，播放时会触发声部抢占');
    const song = { format: VERSION,
      meta: { title: meta.title || '未命名', artist: meta.artist || '', source: meta.source || '', key, meter: mn + '/' + md, tempo, beatsPerBar: bpb, polyphony: poly },
      tracks, events: ev, bars, markers, score, totalBeats };
    const report = { format: VERSION, bars: seq.length, events: ev.length, duration_sec: Math.round(totalBeats * 60 / tempo * 10) / 10,
      peak_polyphony_est: peak, polyphony_limit: poly, errors, warnings: warns, joins };
    return { song, report };
  }

  // ---------------------------------------------------------------- MIDI 导出
  const GM_PROGRAM = { lead: 80, bell: 9, pad: 25, pluck: 10, bass: 33 };
  function vlq(n) { const out = [n & 0x7f]; n >>= 7; while (n) { out.unshift((n & 0x7f) | 0x80); n >>= 7; } return out; }
  function toMidi(song, ppq) {
    ppq = ppq || 480;
    const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const us = Math.round(60000000 / song.meta.tempo);
    const chunks = [[0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]];
    let nxt = 0;
    song.tracks.forEach((tr) => {
      let chan;
      if (tr.preset === 'drum') chan = 9; else { chan = nxt !== 9 ? nxt : 10; nxt = chan + 1; }
      const msgs = [];
      song.events.forEach(([b, d, tid, m, v]) => {
        if (tid !== tr.id) return;
        const on = Math.round(b * ppq), off = Math.round((b + (chan === 9 ? 0.1 : d)) * ppq);
        const vel = Math.max(1, Math.min(127, Math.floor(v * 110)));
        msgs.push([on, 1, [0x90 | chan, m, vel]], [Math.max(off, on + 1), 0, [0x80 | chan, m, 0]]);
      });
      msgs.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
      const name = Array.from(unescape(encodeURIComponent(tr.id))).map((c) => c.charCodeAt(0));
      let data = [0, 0xff, 0x03].concat(vlq(name.length), name);
      if (chan !== 9) data = data.concat([0, 0xc0 | chan, GM_PROGRAM[tr.preset] || 0]);
      data = data.concat([0, 0xb0 | chan, 7, Math.floor(Math.min(1, tr.vol) * 110)]);
      data = data.concat([0, 0xb0 | chan, 10, Math.max(0, Math.min(127, Math.floor(64 + (tr.pan || 0) * 63)))]);
      let lastT = 0;
      msgs.forEach(([tk, , mb]) => { data = data.concat(vlq(tk - lastT), mb); lastT = tk; });
      chunks.push(data.concat([0, 0xff, 0x2f, 0]));
    });
    let out = [0x4d, 0x54, 0x68, 0x64].concat(u32(6), [0, 1, (chunks.length >> 8) & 255, chunks.length & 255, (ppq >> 8) & 255, ppq & 255]);
    chunks.forEach((c) => { out = out.concat([0x4d, 0x54, 0x72, 0x6b], u32(c.length), c); });
    return new Uint8Array(out);
  }

  // ---------------------------------------------------------------- 播放引擎（浏览器）
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function Engine(song, options) {
    options = options || {};
    this.song = song; this.tempo = song.meta.tempo; this.poly = song.meta.polyphony || 32;
    this.volume = options.volume !== undefined ? options.volume : 0.8;
    this.loop = !!options.loop;
    this.playing = false; this.stolen = 0; this.muted = {};
    this._aBeat = 0; this._aTime = 0; this._idx = 0; this._timer = null; this._voices = []; this._vis = [];
    this._handlers = {}; this._lastBar = -1; this.ctx = null;
  }
  Engine.prototype.on = function (name, fn) { (this._handlers[name] = this._handlers[name] || []).push(fn); return this; };
  Engine.prototype._emit = function (name, arg) { (this._handlers[name] || []).forEach((fn) => { try { fn(arg); } catch (e) { console.error(e); } }); };
  Engine.prototype._init = function () {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = this.ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    this.master.connect(comp); comp.connect(ctx.destination);
    const nb = this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.bus = {};
    this.song.tracks.forEach((t) => {
      const g = ctx.createGain(); g.gain.value = t.vol;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = t.pan || 0; g.connect(p); p.connect(this.master); } else g.connect(this.master);
      this.bus[t.id] = { gain: g, preset: t.preset };
    });
  };
  function env(g, t, a, peak, dec, sus, end, rel) {
    const p = g.gain, endT = Math.max(end, t + a + 0.001);
    p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(peak, t + a); p.setTargetAtTime(peak * sus, t + a, dec);
    p.setValueAtTime(peak * sus + (peak - peak * sus) * Math.exp(-(endT - (t + a)) / dec), endT);
    p.linearRampToValueAtTime(0.0001, endT + rel);
    return endT + rel;
  }
  const INST = {
    lead(E, t, d, m, v, out) {
      const c = E.ctx, f = mtof(m), end = t + d, stopT = end + 0.15;
      const o = osc(c, 'square', f, t, stopT), lfo = osc(c, 'sine', 5.6, t, stopT), lg = c.createGain();
      lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + 0.4); lfo.connect(lg); lg.connect(o.frequency);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.7;
      const g = c.createGain(); o.connect(lp); lp.connect(g); g.connect(out);
      return { g, srcs: [o, lfo], end: env(g, t, 0.008, 0.16 * v, 0.2, 0.65, end, 0.08) };
    },
    bell(E, t, d, m, v, out) {
      const c = E.ctx, f = mtof(m), end = t + d, stopT = end + 0.5, g = c.createGain(); g.connect(out);
      const o1 = osc(c, 'sine', f, t, stopT), o2 = osc(c, 'sine', f * 4, t, stopT), g2 = c.createGain();
      g2.gain.setValueAtTime(0.35, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.25); o1.connect(g); o2.connect(g2); g2.connect(g);
      return { g, srcs: [o1, o2], end: env(g, t, 0.002, 0.3 * v, 0.45, 0.12, end, 0.4) };
    },
    pad(E, t, d, m, v, out) {
      const c = E.ctx, f = mtof(m), end = t + d, o = osc(c, 'sawtooth', f, t, end + 0.25);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.5;
      lp.frequency.setValueAtTime(3000, t); lp.frequency.exponentialRampToValueAtTime(900, t + 0.3);
      const g = c.createGain(); o.connect(lp); lp.connect(g); g.connect(out);
      return { g, srcs: [o], end: env(g, t, 0.003, 0.075 * v, 0.25, 0.4, end, d < 0.06 ? 0.03 : 0.12) };
    },
    pluck(E, t, d, m, v, out) {
      const c = E.ctx, f = mtof(m), end = t + d, o = osc(c, 'triangle', f, t, end + 0.3), g = c.createGain();
      o.connect(g); g.connect(out);
      return { g, srcs: [o], end: env(g, t, 0.002, 0.2 * v, 0.12, 0.08, end, 0.15) };
    },
    bass(E, t, d, m, v, out) {
      const c = E.ctx, f = mtof(m), end = t + d, stopT = end + 0.1;
      const o = osc(c, 'square', f, t, stopT), s = osc(c, 'sine', f, t, stopT);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 560; lp.Q.value = 1.2;
      const g = c.createGain(); o.connect(lp); lp.connect(g); s.connect(g); g.connect(out);
      return { g, srcs: [o, s], end: env(g, t, 0.005, 0.22 * v, 0.25, 0.6, end, 0.06) };
    },
    drum(E, t, d, m, v, out) {
      const c = E.ctx, g = c.createGain(); g.connect(out);
      if (m === 36) {
        const o = c.createOscillator(); o.type = 'sine';
        o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
        o.connect(g); g.gain.setValueAtTime(0.9 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28); o.start(t); o.stop(t + 0.3);
        return { g, srcs: [o], end: t + 0.3 };
      }
      const n = c.createBufferSource(); n.buffer = E.noise;
      const f = c.createBiquadFilter(); n.connect(f); f.connect(g);
      const srcs = [n]; let len;
      if (m === 38) {
        f.type = 'highpass'; f.frequency.value = 1200; len = 0.16;
        const o = c.createOscillator(); o.type = 'triangle';
        o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(120, t + 0.08);
        const og = c.createGain(); og.gain.setValueAtTime(0.4 * v, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.12); srcs.push(o);
      } else if (m === 42) { f.type = 'highpass'; f.frequency.value = 7500; len = 0.045; }
      else if (m === 46) { f.type = 'highpass'; f.frequency.value = 6500; len = 0.28; }
      else { f.type = 'highpass'; f.frequency.value = 4500; len = 1.6; }
      g.gain.setValueAtTime((m === 38 ? 0.5 : m === 49 ? 0.35 : 0.22) * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
      n.start(t, Math.random() * 0.5); n.stop(t + len + 0.02);
      return { g, srcs, end: t + len };
    }
  };
  function osc(c, type, f, t, stopT) { const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.start(t); o.stop(stopT); return o; }
  function kill(vo, at) {
    try { vo.g.gain.cancelScheduledValues(at); vo.g.gain.setTargetAtTime(0, at, 0.006); } catch (e) { /* 已结束 */ }
    vo.srcs.forEach((o) => { try { o.stop(at + 0.05); } catch (e) { /* 已结束 */ } });
    vo.end = Math.min(vo.end, at + 0.05);
  }
  Engine.prototype._play = function (e, t) {
    const b = this.bus[e[2]]; if (!b || !INST[b.preset]) return;
    const dur = Math.max(0.03, e[1] * 60 / this.tempo);
    this._voices = this._voices.filter((x) => x.end > t);
    if (this._voices.length >= this.poly) {                       // 满 32 声部：抢占最早开始的声部
      let old = this._voices[0]; this._voices.forEach((x) => { if (x.start < old.start) old = x; });
      kill(old, t); this._voices.splice(this._voices.indexOf(old), 1); this.stolen++;
    }
    const vo = INST[b.preset](this, t, dur, e[3], e[4], b.gain);
    vo.start = t; vo.trk = e[2]; this._voices.push(vo); this._vis.push(vo);
  };
  Engine.prototype.currentBeat = function () { return this.playing ? this._aBeat + (this.ctx.currentTime - this._aTime) * this.tempo / 60 : this._aBeat; };
  Engine.prototype._lower = function (b) { const E = this.song.events; let lo = 0, hi = E.length; while (lo < hi) { const m = (lo + hi) >> 1; if (E[m][0] < b - 1e-6) lo = m + 1; else hi = m; } return lo; };
  Engine.prototype._tick = function () {
    const E = this.song.events, now = this.ctx.currentTime, horizon = now + 0.2;
    while (this._idx < E.length) {
      const e = E[this._idx], t = this._aTime + (e[0] - this._aBeat) * 60 / this.tempo;
      if (t > horizon) break;
      if (t >= now - 0.01 && !this.muted[e[2]]) this._play(e, Math.max(t, now));
      this._idx++;
    }
    const cb = this.currentBeat(), bi = Math.min(this.song.bars.length - 1, Math.floor(cb / this.song.meta.beatsPerBar));
    if (bi !== this._lastBar && cb < this.song.totalBeats) { this._lastBar = bi; this._emit('bar', bi); }
    if (cb >= this.song.totalBeats + 3) {
      if (this.loop) { this.seek(0); this._emit('loop'); } else { this.stop(); this._emit('end'); }
    }
  };
  Engine.prototype._silence = function () { if (!this.ctx) return; const now = this.ctx.currentTime; this._voices.forEach((v) => kill(v, now)); this._voices = []; this._vis = []; };
  Engine.prototype.play = function () {
    this._init();
    const p = this.ctx.resume ? this.ctx.resume() : null;
    if (this._aBeat >= this.song.totalBeats) this._aBeat = 0;
    this._aTime = this.ctx.currentTime + 0.06; this._idx = this._lower(this._aBeat); this.playing = true; this._lastBar = -1;
    clearInterval(this._timer); this._timer = setInterval(() => this._tick(), 25); this._tick();
    this._emit('state', 'playing');
    return p;
  };
  Engine.prototype.pause = function () { if (!this.playing) return; this._aBeat = this.currentBeat(); this.playing = false; clearInterval(this._timer); this._silence(); this._emit('state', 'paused'); };
  Engine.prototype.stop = function () { this.pause(); this._aBeat = 0; this._lastBar = -1; this._emit('state', 'stopped'); };
  Engine.prototype.toggle = function () { return this.playing ? this.pause() : this.play(); };
  Engine.prototype.seek = function (beat) {
    const was = this.playing;
    if (was) { clearInterval(this._timer); this.playing = false; this._silence(); }
    this._aBeat = Math.max(0, Math.min(this.song.totalBeats - 0.001, beat)); this._lastBar = -1;
    if (was) this.play();
  };
  Engine.prototype.seekBar = function (i) { this.seek(i * this.song.meta.beatsPerBar); };
  Engine.prototype.setTempo = function (bpm) { if (this.playing) { this._aBeat = this.currentBeat(); this._aTime = this.ctx.currentTime; } this.tempo = bpm; };
  Engine.prototype.setVolume = function (v) { this.volume = v; if (this.master) this.master.gain.value = v; };
  Engine.prototype.setMuted = function (id, on) { this.muted[id] = !!on; };
  Engine.prototype.activeVoices = function () {
    if (!this.ctx) return [];
    const now = this.ctx.currentTime; this._vis = this._vis.filter((v) => v.end > now);
    return this._vis.filter((v) => v.start <= now);
  };
  Engine.prototype.timeOf = function (beat) { return beat * 60 / this.tempo; };

  /** 自动播放：先直接尝试；浏览器要求用户手势时，等第一次点击/触摸/按键再开始。返回 'started' | 'waiting'。 */
  function autoplay(engine, opts) {
    opts = opts || {};
    const target = opts.target || document;
    try { engine.play(); } catch (e) { /* 无 AudioContext */ }
    if (engine.ctx && engine.ctx.state === 'running') return 'started';
    engine.pause();
    const go = () => { ['pointerdown', 'keydown', 'touchstart'].forEach((n) => target.removeEventListener(n, go, true)); engine.play(); if (opts.onStart) opts.onStart(); };
    ['pointerdown', 'keydown', 'touchstart'].forEach((n) => target.addEventListener(n, go, true));
    if (opts.onWait) opts.onWait();
    return 'waiting';
  }

  return { VERSION, compile, parseMd, toMidi, Engine, autoplay, voicing, KEY_PC, QUAL, STRUMS };
});
