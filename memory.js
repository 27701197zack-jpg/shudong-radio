/**
 * FM 19.82 · 树洞电台 —— 听众轻量记忆档案（纯 localStorage）
 *
 * 记的东西很轻：来过几次、常听哪些维度、听完几盘带子、上次聊到的主题、
 * 自己的出生年代（可选）。不上传、不出本机。
 */
(function (root) {
  const KEY = 'fm1982.listener.v1';

  function blank() {
    return {
      visits: 0,
      lastVisit: 0,
      tapesFinished: 0,
      dims: {},              // 维度 -> 次数
      guessed: {},           // 歌名 -> 次数
      lastTopic: '',
      birthYear: null,       // 出生年（可选）
      sessions: 0
    };
  }

  let mem = blank();
  let loaded = false;

  function load() {
    if (loaded) return mem;
    loaded = true;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const o = JSON.parse(raw);
        mem = Object.assign(blank(), o);
        mem.dims = mem.dims || {};
        mem.guessed = mem.guessed || {};
      }
    } catch (e) { mem = blank(); }
    return mem;
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) {}
  }

  function visit() {
    load();
    mem.visits += 1;
    mem.lastVisit = Date.now();
    save();
    return mem.visits;
  }

  /** 是不是回头客（第 2 次及以后） */
  function isReturning() {
    load();
    return mem.visits > 1;
  }

  function daysSinceLast() {
    load();
    if (!mem.lastVisit) return null;
    return Math.floor((Date.now() - mem.lastVisit) / 86400000);
  }

  function noteTape(tape) {
    load();
    if (!tape) return;
    mem.tapesFinished += 1;
    const d = String(tape.dimension || '').split('·')[0];
    if (d) mem.dims[d] = (mem.dims[d] || 0) + 1;
    save();
  }

  function noteGuess(tape) {
    load();
    if (!tape) return;
    mem.guessed[tape.title] = (mem.guessed[tape.title] || 0) + 1;
    save();
  }

  function setLastTopic(text) {
    load();
    mem.lastTopic = String(text || '').slice(0, 40);
    save();
  }

  /** 最常听的维度 */
  function topDim() {
    load();
    const arr = Object.keys(mem.dims).sort((a, b) => mem.dims[b] - mem.dims[a]);
    return arr[0] || '';
  }

  /**
   * 从听众的话里解析出生年代。
   * 认得：1985 / 85年 / 85 / 八五 / 80后 / 90后
   */
  function parseBirthYear(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    let m = t.match(/(19[89]\d)\s*年?/);
    if (m) {
      const y = parseInt(m[1], 10);
      if (y >= 1980 && y <= 1995) return y;
      return null;
    }
    m = t.match(/(\d{2})\s*年/);
    if (m) {
      const y = parseInt(m[1], 10);
      if (y >= 80 && y <= 95) return 1900 + y;
      return null;
    }
    if (/八[零一二三四五六七八九]?后|80后/.test(t)) return 1980;
    if (/九[零一二三四五六七八九]?后|90后/.test(t)) return 1990;
    if (/八[零一二三四五六七八九]?年|85年|八五/.test(t)) return 1985;
    return null;
  }

  function setBirthYear(y) {
    load();
    mem.birthYear = y;
    save();
  }

  function getBirthYear() {
    load();
    return mem.birthYear;
  }

  /** 听众年龄段（用于 ageHook 的四个年龄带） */
  function ageBand() {
    const y = getBirthYear();
    if (!y) return null;
    const age = new Date().getFullYear() - y;
    if (age < 14) return 'pre_memory_0_6';
    if (age <= 22) return 'school_7_14';
    if (age <= 35) return 'youth_15_22';
    return 'adulthood_23_plus';
  }

  root.Memory = {
    load, save, visit, isReturning, daysSinceLast,
    noteTape, noteGuess, setLastTopic, topDim,
    parseBirthYear, setBirthYear, getBirthYear, ageBand,
    get: () => mem,
    reset() { mem = blank(); save(); }
  };
})(window);
