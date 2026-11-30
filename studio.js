/**
 * FM 19.82 · 树洞电台 —— 播音室调度器
 *
 * 干两件事：
 *   1. 双人伴随触发：按「歌曲播放生命周期」自动起话，而不是机械定时刷屏
 *      节点 A 前奏暖场 / B 中段勾人 / C 播完留白 / D 听众插话
 *   2. 智能选歌 + 自动翻带演出：听众要歌时，在主线程 1ms 内挑一盘带子，
 *      然后演出「弹出 → 定位 → 装入播放」，全程可被人类操作打断。
 *
 * 铁律（防打扰）：
 *   1. 单曲上限锁：每盘磁带最多主动伴随 2 次
 *   2. 输入保护锁：听众在打字时，立刻暂停所有自动定时器
 *   3. 沉默退让：连续 2 盘磁带零回应 → 静默陪伴模式
 *   4. 猜歌防剧透：没猜出歌名时，传给模型的上下文不含歌名/歌手
 */
(function (root) {
  const PC = root.PersonaConfig || {};

  // ---- 节点时间窗（毫秒）----
  const WIN = {
    A: [6000, 8000],      // 前奏暖场
    B: [28000, 38000],    // 中段勾人
    C: 10000,             // 播完留白
    GAP_A: [2200, 2800],  // 阿猫 → 阿喵 停顿
    GAP_B: [2500, 3000],
    GAP_C: 2000,
    GAP_D: [2200, 2800]
  };
  const MAX_AUTO_PER_TAPE = 2;      // 铁律 1
  const SILENT_AFTER_TAPES = 2;      // 铁律 3
  const RECENT_KEEP = 5;             // 最近 5 首避重

  // ---- 意图 → 维度映射（选歌器用）----
  // 注意：维度名必须和曲库 dimension 字段里的词一致
  //      （曲库里是「自我」不是「自己」）
  const INTENTS = [
    { name: '打气', dims: ['理想', '事业'], words: ['打气', '提气', '振作', '鼓劲', '加油', '带劲', '来劲', '提神', '醒醒', '来点狠的'] },
    { name: '解压', dims: ['自我', '多维'], words: ['解压', '放松', '歇歇', '歇一歇', '喘口气', '静一静', '缓缓', '放空', '别想了'] },
    { name: '怀旧', dims: ['童年', '多维'], words: ['怀旧', '老歌', '想当年', '从前', '以前', '那会儿', '当年', '那时候', '旧时光'] },
    { name: '倾诉', dims: ['爱人'], words: ['难受', '想哭', '委屈', '心里堵', 'emo', '低落', '堵得慌', '说不出口', '没人懂', '孤单', '孤独'] },
    { name: '疲惫', dims: ['理想', '事业', '亲人'], words: ['累', '加班', '扛', '撑', '压力', '疲惫', '扛不住', '卷', '熬', '撑不住'] },
    { name: '朋友', dims: ['朋友'], words: ['同学', '宿舍', '喝酒', '散伙', '兄弟', '朋友', '聚会', '老友', '发小', '同窗'] },
    { name: '家人', dims: ['亲人'], words: ['爸妈', '父母', '回家', '老家', '过年', '家人', '奶奶', '姥姥', '外婆', '爸', '妈', '家里'] },
    { name: '爱人', dims: ['爱人'], words: ['前任', '想念', '恋爱', '喜欢', '暗恋', '分手', '忘不了', '她', '他', '喜欢的人'] }
  ];
  const REQUEST_WORDS = /(帮我挑|帮我选|挑一[首首]|来一[首首]|换一[盘首]|放一[首盘]|推荐|点歌|来点|有什么歌|换点)/;

  // ---- 状态 ----
  const st = {
    nodeTimers: [],        // 自动闲聊定时器
    performTimers: [],     // 翻带演出时序
    autoThisTape: 0,      // 铁律 1：本盘已自动起话次数
    autoSpokeThisTape: false,  // 本盘是否自动起过话
    userResponded: false,      // 听众对本盘自动闲聊有没有回应
    currentTape: null,
    tapeStartedAt: 0,
    listenerSpokeSinceTape: false,   // 铁律：节点 B 要求听众没发言
    zeroResponseTapes: 0,  // 铁律 3
    silentMode: false,     // 铁律 3
    inputBusy: false,      // 铁律 2
    lastAutoLine: '',
    seq: 0
  };

  // state 是页面脚本里的顶层 const —— 全局词法绑定，不在 window 上，只能用裸标识符取
  const S = () => (typeof state !== 'undefined' ? state : null);

  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

  // 取节点台词池（按维度优先）
  function poolOf(node, key, tape) {
    const nodes = (PC && PC.nodes) || {};
    const n = nodes[node] || {};
    const arr = n[key] || [];
    if (!arr.length) return [];
    const d = String((tape && tape.dimension) || '');
    const byDim = (PC.cohost && PC.cohost.fallbacksByDimension) || {};
    const hit = Object.keys(byDim).find((k) => d.includes(k) && byDim[k] && byDim[k].length);
    if (hit && (key === 'cohost')) return byDim[hit];
    return arr;
  }
  function pickFrom(arr) {
    if (!arr || !arr.length) return '';
    return arr[Math.floor(Math.random() * arr.length)];
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ==================================================================
  // 铁律 2：输入保护
  // ==================================================================
  function inputBusy() {
    if (st.inputBusy) return true;
    const stt = S();
    if (stt && stt.isReplyMode) return true;
    const el = document.getElementById('replyInput');
    return !!(el && document.activeElement === el);
  }

  function clearNodeTimers() {
    st.nodeTimers.forEach(clearTimeout);
    st.nodeTimers = [];
  }

  function arm(fn, delay) {
    const t = setTimeout(() => {
      st.nodeTimers = st.nodeTimers.filter(x => x !== t);
      fn();
    }, delay);
    st.nodeTimers.push(t);
    return t;
  }

  // ==================================================================
  // 渲染（复用页面已有的聊天流）
  // ==================================================================
  function say(role, text) {
    if (typeof root.appendHostMessage === 'function') {
      root.appendHostMessage(text, false, role);
    }
  }

  function tapeOf() {
    const stt = S();
    return (stt && stt.selectedTape) || null;
  }

  /** 当前是否处于「猜歌未揭晓」状态（铁律 4） */
  function guessing() {
    const stt = S();
    return !!(stt && stt.pendingGuessTape);
  }

  // ==================================================================
  // 节点 A / B / C
  // ==================================================================
  async function nodeA(tape) {
    if (st.autoThisTape >= MAX_AUTO_PER_TAPE) return;      // 铁律 1
    if (inputBusy()) return;                                // 铁律 2
    if (st.silentMode) return;                             // 铁律 3
    st.autoThisTape += 1;
    st.autoSpokeThisTape = true;
    // 阿猫抛 1 句年代画面（基于 clue / bubble），不剧透歌名
    const line = tape.bubble || tape.clue || '';
    if (!line) return;
    say('host', line);
    st.lastAutoLine = line;
    await sleep(rnd(WIN.GAP_A[0], WIN.GAP_A[1]));
    if (inputBusy() || st.silentMode) return;
    let echo = await root.TreeholeAI.cohostReply({ hostLine: line, tape, fallbackPool: poolOf('nodeA', 'cohost', tape) });
    if (!echo) echo = pickFrom(poolOf('nodeA', 'cohost', tape));
    if (echo) say('cohost', echo);
  }

  async function nodeB(tape) {
    if (st.autoThisTape >= MAX_AUTO_PER_TAPE) return;
    if (inputBusy()) return;
    if (st.silentMode) return;
    if (st.listenerSpokeSinceTape) return;     // 听众已经说过话了 → 不打扰
    st.autoThisTape += 1;
    st.autoSpokeThisTape = true;
    // 阿猫抛 hooks[0] 的人生维度推想
    const hook = (tape.hooks && tape.hooks[0]) || '';
    if (!hook) return;
    say('host', hook);
    st.lastAutoLine = hook;
    await sleep(rnd(WIN.GAP_B[0], WIN.GAP_B[1]));
    if (inputBusy() || st.silentMode) return;
    let echo = await root.TreeholeAI.cohostReply({ hostLine: hook, tape, invite: true, fallbackPool: poolOf('nodeB', 'cohost', tape) });
    if (!echo) echo = pickFrom(poolOf('nodeB', 'cohost', tape));
    if (echo) say('cohost', echo);
  }

  async function nodeC() {
    if (inputBusy()) return;
    if (st.silentMode) return;
    const tape = tapeOf();
    // 阿喵先提醒带子转到头（固定台词池，比小模型现生成稳）
    const tip = pickFrom(poolOf('nodeC', 'cohost', tape));
    say('cohost', tip || '哎，这盘带子转到头了。');
    // A/B 面翻面微动效
    if (typeof root.flashFlip === 'function') root.flashFlip();
    await sleep(WIN.GAP_C);
    if (inputBusy() || st.silentMode) return;
    say('host', pickFrom(poolOf('nodeC', 'host', tape)) || '要不要再抽一盘？卡带架里还压着不少老货。');
  }

  // ==================================================================
  // 对外：绑定播放生命周期
  // ==================================================================
  function onTapePlayed(tape) {
    clearNodeTimers();
    st.currentTape = tape;
    st.tapeStartedAt = Date.now();
    st.listenerSpokeSinceTape = false;
    st.autoThisTape = 0;
    // 铁律 3：上一盘自动起过话、而听众没回应 → 累加零回应盘数；有回应就清零
    if (st.autoSpokeThisTape && !st.userResponded) {
      st.zeroResponseTapes += 1;
    } else {
      st.zeroResponseTapes = 0;
    }
    if (st.zeroResponseTapes >= SILENT_AFTER_TAPES) {
      st.silentMode = true;
    }
    // 换盘了，重置本盘的响应标记
    st.autoSpokeThisTape = false;
    st.userResponded = false;
    arm(() => nodeA(tape), rnd(WIN.A[0], WIN.A[1]));
    arm(() => nodeB(tape), rnd(WIN.B[0], WIN.B[1]));
  }

  function onPlaybackEnded() {
    clearNodeTimers();
    arm(() => nodeC(), WIN.C);
  }

  /** 节点 D：听众插话 —— 立刻中止一切自动定时器和正在进行的推理 */
  function onListenerSaid() {
    clearNodeTimers();
    st.listenerSpokeSinceTape = true;
    // 铁律 3：听众一开口就退出静默模式
    if (st.silentMode) {
      st.silentMode = false;
      st.zeroResponseTapes = 0;
    }
    // 听众对本盘自动闲聊有回应 → 零回应计数清零
    if (st.autoSpokeThisTape) {
      st.userResponded = true;
      st.zeroResponseTapes = 0;
    }
  }

  function setInputBusy(busy) {
    st.inputBusy = !!busy;
    if (busy) {
      clearNodeTimers();          // 铁律 2：立刻暂停
    } else if (!st.silentMode && st.currentTape) {
      // 离开输入态后重新按剩余时间补上节点
      const elapsed = Date.now() - st.tapeStartedAt;
      const remainA = rnd(WIN.A[0], WIN.A[1]) - elapsed;
      const remainB = rnd(WIN.B[0], WIN.B[1]) - elapsed;
      if (remainA > 0 && st.autoThisTape < MAX_AUTO_PER_TAPE) arm(() => nodeA(st.currentTape), remainA);
      if (remainB > 0 && st.autoThisTape < MAX_AUTO_PER_TAPE) arm(() => nodeB(st.currentTape), remainB);
    }
  }

  // ==================================================================
  // 智能选歌（1ms，主线程；绝不把 58 首歌单塞进 prompt）
  // ==================================================================
  const recentPlayed = [];

  function markPlayed(tape) {
    if (!tape) return;
    const i = recentPlayed.indexOf(tape.no);
    if (i >= 0) recentPlayed.splice(i, 1);
    recentPlayed.unshift(tape.no);
    while (recentPlayed.length > RECENT_KEEP) recentPlayed.pop();
  }

  /** 命中哪些意图（多意图可同时命中） */
  function matchIntents(text) {
    const hit = [];
    for (const it of INTENTS) {
      for (const w of it.words) {
        if (text.includes(w)) { hit.push(it); break; }
      }
    }
    return hit;
  }

  /**
   * 记忆加权（把 memory.js 已经存的数据真正用起来）：
   *   1. 常听维度加权 —— 听众常听的维度出题更多
   *   2. 青春期区间加权 —— 出生年 +10 ~ +25 岁发行的歌（那正好是他听歌的年纪）
   */
  function memoryWeights() {
    const out = { dims: {}, birthYear: null };
    const M = root.Memory;
    if (!M) return out;
    try {
      const mem = M.get();
      out.dims = mem.dims || {};
      out.birthYear = mem.birthYear || null;
    } catch (e) {}
    return out;
  }

  function memoryScore(tape, mw) {
    let s = 0;
    // 常听维度：次数越多加权越高（上限 3 分）
    String((tape && tape.dimension) || '').split('·').filter(Boolean).forEach((dim) => {
      const n = mw.dims[dim] || 0;
      if (n > 0) s += Math.min(3, 0.8 + n * 0.4);
    });
    // 青春期区间：轻量加权 +0.35
    if (mw.birthYear && tape && tape.year) {
      const age = tape.year - mw.birthYear;
      if (age >= 10 && age <= 25) s += 0.35;
    }
    return s;
  }

  /**
   * 向量选歌器打分（情绪坐标 + 时段 + 底噪 + 维度IDF + 防重复）
   * 返回排序后的前 N 首；曲库数据源没就绪时返回 null，调用方退回老逻辑。
   */
  function vectorRank(text) {
    const VS = root.VectorSelector;
    const CAT = root.CATALOG;
    if (!VS || !VS.pickSongs || !CAT || !CAT.length) return null;
    const mem = memoryWeights();
    const timeSlot = (typeof root.getTimeSlot === 'function') ? root.getTimeSlot() : 'night';
    let ambience = '';
    try { ambience = (root.Ambience && root.Ambience.getMode) ? root.Ambience.getMode() : ''; } catch (e) {}
    let ranked;
    try {
      // ⚠️ 候选必须取**全量**曲库，不能只取向量前 15 名。
      //    记忆加权是后处理（下面再加 bonus），如果先截到前 15 再加权，
      //    用户「常听维度」的歌可能压根不在前 15 里 → 加权根本轮不到它，
      //    「越听越懂你」就是一句空话。加权后仍然只交回前 15，
      //    所以没有记忆档案的用户，选歌结果和以前**一模一样**。
      ranked = VS.pickSongs(CAT, {
        text: text,
        timeSlot: timeSlot,
        ambience: ambience,
        recentNos: recentPlayed.slice(0, 5),
        memoryDims: mem.dims || {}
      }, CAT.length);
    } catch (e) { return null; }
    if (!ranked || !ranked.length) return null;
    // ── 叠加记忆档案加权（统一的后处理，不改向量选歌器本体）──
    //   ① 常听维度：命中的维度按次数加权（上限 0.8，强偏好但仍能被情绪翻盘）
    //   ② 青春期区间：出生年 +10~+25 岁发行的歌 +0.35
    // 不加这一步的话，向量选歌器里常听维度的权重只有 0.15×0.5=0.075，
    // 压不过情绪匹配 —— 「懂你」就等于没做。
    const by = mem.birthYear;
    const favDims = Object.keys(mem.dims || {}).filter(d => (mem.dims[d] || 0) > 0);
    if (by || favDims.length) {
      ranked.forEach((r) => {
        let bonus = 0;
        if (favDims.length) {
          const hit = (r.song.dims || []).filter(d => favDims.includes(d));
          if (hit.length) {
            const top = Math.max.apply(null, hit.map(d => mem.dims[d] || 0));
            bonus += Math.min(0.8, 0.3 + top * 0.1);
          }
        }
        const y = r.song && r.song.year;
        if (by && y) {
          const age = y - by;
          if (age >= 10 && age <= 25) bonus += 0.35;
        }
        r.total = r.total + bonus;
      });
      ranked.sort((a, b) => b.total - a.total);
    }
    // 只把加权后的前 15 名交回去（无记忆档案时排序与旧版完全相同）
    return ranked.slice(0, 15);
  }

  /** 给每一盘磁带按维度打分 */
  function scoreTape(tape, intents) {
    if (!intents.length) return 0;
    const d = String(tape.dimension || '').split('·').filter(Boolean);
    let score = 0;
    intents.forEach((it, i) => {
      // 越靠前命中的意图权重越高（先匹配到的更贴近当下诉求）
      const w = intents.length - i;
      it.dims.forEach((dim) => {
        const idx = d.indexOf(dim);
        if (idx >= 0) score += (idx === 0 ? 3 : 2) * w;
      });
    });
    return score;
  }

  /** 在曲库里挑一盘：①直接命中歌名/歌手 ②按维度关键词 ③避开最近 5 首 */
  function pickTape(userText) {
    // TAPE_LIBRARY 同样是页面里的顶层 const（全局词法绑定，不在 window 上）
    const lib = (typeof TAPE_LIBRARY !== 'undefined' ? TAPE_LIBRARY : []).filter(t => t && t.md);
    if (!lib.length) return null;
    const text = String(userText || '');

    // ① 直接命中歌名 / 歌手
    const hit = lib.find(t => (t.title && text.includes(t.title)) || (t.artist && text.includes(t.artist)));
    if (hit) return hit;

    // ② 向量选歌器：情绪坐标 + 时段 + 底噪 + 维度IDF（曲库数据源就绪时优先走这条）
    const ranked = vectorRank(text);
    if (ranked && ranked.length) {
      const byNo = {};
      lib.forEach((t) => { byNo[t.no] = t; });
      const top = ranked[0].total;
      const pool = ranked
        .filter((r) => r.total >= top - 0.25)
        .map((r) => byNo[r.song.no])
        .filter(Boolean);
      if (pool.length) {
        const fresh = pool.filter((t) => recentPlayed.indexOf(t.no) < 0);
        const finalPool = fresh.length ? fresh : pool;
        return finalPool[Math.floor(Math.random() * finalPool.length)];
      }
    }

    // ③ 按意图 → 维度打分（多意图加权，不是第一个命中就定）—— 老逻辑兜底
    const intents = matchIntents(text);
    const mw = memoryWeights();
    let pool = lib;
    if (intents.length) {
      // 有明确意图：只在命中维度的歌里排，记忆权重只做微调
      const scored = lib
        .map(t => ({ t, si: scoreTape(t, intents), sm: memoryScore(t, mw) }))
        .filter(x => x.si > 0)
        .sort((a, b) => (b.si + b.sm) - (a.si + a.sm));
      if (scored.length) {
        const top = scored[0].si + scored[0].sm;
        // 同分的一起进池，避免选歌太死板
        pool = scored.filter(x => (x.si + x.sm) >= top - 0.8).map(x => x.t);
      }
    } else {
      // 没有明确意图：靠记忆档案挑（常听维度 + 青春期）
      // 注意阈值：不能用「top - 0.8」这种宽阈值 —— 青春期只加 0.35 分，
      // 宽阈值会把全部 58 首都放进池子，权重等于白加。必须用窄阈值。
      const scored = lib
        .map(t => ({ t, s: memoryScore(t, mw) }))
        .sort((a, b) => b.s - a.s);
      const top = scored[0].s;
      if (top > 0) {
        const near = scored.filter(x => x.s >= top - 0.3);
        pool = near.length ? near.map(x => x.t) : lib;
      } else {
        pool = lib;   // 没有任何记忆 → 全库随机
      }
    }

    // ④ 避开最近 5 首
    const fresh = pool.filter(t => recentPlayed.indexOf(t.no) < 0);
    const finalPool = fresh.length ? fresh : pool;
    return finalPool[Math.floor(Math.random() * finalPool.length)];
  }

  // ==================================================================
  // 自动翻带演出（约 1.5s，可被人类操作打断）
  // ==================================================================
  function clearPerform() {
    st.performTimers.forEach(clearTimeout);
    st.performTimers = [];
    st.performing = false;
  }

  function performSwap(targetTape, opts) {
    if (!targetTape) return false;
    opts = opts || {};
    clearPerform();
    st.performing = true;
    const t0 = performance.now();

    // 0.0s 切回 Walkman 视图
    if (typeof root.switchToWalkmanMode === 'function') root.switchToWalkmanMode();
    // 0.2s 弹出卡带架
    // 漂流磁带场景要跳过：手机上这是一整屏卡片列表，闪开又闪关，
    // 看起来就像「页面又自己打开了一次」。
    if (!opts.skipDrawer) {
      st.performTimers.push(setTimeout(() => {
        if (!st.performing) return;
        if (typeof root.toggleEjectDrawer === 'function') root.toggleEjectDrawer(true);
      }, 200));
    }
    // 0.5s 滚动定位 + 高亮
    st.performTimers.push(setTimeout(() => {
      if (!st.performing) return;
      const card = document.querySelector('#tapeShelfList button[onclick*="' + targetTape.no + '"]');
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        card.classList.add('ring-2', 'ring-[#ffae52]');
        st.performTimers.push(setTimeout(() => card.classList.remove('ring-2', 'ring-[#ffae52]'), 900));
      }
    }, 500));
    // 1.2s 装入播放
    st.performTimers.push(setTimeout(() => {
      if (!st.performing) return;
      const stt = S();
      if (stt) stt.selectedTape = targetTape;
      // keepRelay=true：自动装带不该作废阿喵已经排好的接力（否则双人变单人）
      if (typeof root.insertAndPlaySelectedTape === 'function') root.insertAndPlaySelectedTape(true);
      st.performing = false;
    }, 1200));
    return true;
  }

  // ==================================================================
  // 策略判定
  // ==================================================================
  /**
   * 听众要歌 / 求推荐：
   *   正在播磁带 → 不强切，交给气泡里的「递带按钮」
   *   没在播       → 直接翻带演出
   */
  function handleRequest(userText) {
    const text = String(userText || '');
    const wantsSong = REQUEST_WORDS.test(text);
    const venting = /累|难受|想哭|烦|压力大|撑不住|心里堵|emo|低落/.test(text);
    if (!wantsSong && !venting) return { action: 'none' };
    const target = pickTape(text);
    if (!target) return { action: 'none' };
    const stt = S();
    const playing = !!(stt && stt.isPlaying);
    if (playing) return { action: 'offer', tape: target };
    return { action: 'perform', tape: target };
  }

  root.Studio = {
    onTapePlayed,
    onPlaybackEnded,
    onListenerSaid,
    setInputBusy,
    pickTape,
    performSwap,
    handleRequest,
    markPlayed,
    clearPerform,
    clearNodeTimers,
    // 测试用
    _state: st,
    _recent: recentPlayed,
    _inputBusy: inputBusy,
    _guessing: guessing
  };
})(window);
