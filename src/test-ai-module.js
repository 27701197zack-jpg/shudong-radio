// 双人电台验收测试
// 覆盖：守卫回归 / 情绪危机红线 / 歌曲事实直答 / 双人接力 / 人类插话打断 / 串行推理不卡音乐
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const AI = () => window.TreeholeAI;

  // 等 AI 模块脚本执行完，并且页面已完全 load
  // （load 迟到会触发 playOpeningBroadcast() 清空消息流，把漂流磁带的念白冲掉）
  for (let i = 0; i < 300; i++) {
    if (window.TreeholeAI && document.readyState === 'complete') break;
    await sleep(100);
  }
  if (!window.TreeholeAI) {
    out.push('FAIL | AI 模块未就绪（脚本没执行）');
    const d0 = document.createElement('pre'); d0.id = 'TESTOUT'; d0.textContent = out.join('\n'); document.body.appendChild(d0);
    return;
  }

  // ================= A. 守卫回归（纯逻辑，不需要模型）=================
  try {
    const cases = await (await fetch('./src/guard-cases.json')).json();
    let bad = [];
    cases.positive.forEach(c => {
      const r = AI()._guard(c.text, { title: '海阔天空', artist: 'Beyond' });
      if (!r.ok) bad.push('正样本被误杀:「' + c.text + '」(' + r.why + ')');
    });
    let missed = [];
    cases.negative.forEach(c => {
      // 有 prev 的先塞进公屏，用来验证复读机检测
      if (c.prev && c.prev.length) {
        AI()._publicScreen.length = 0;
        c.prev.forEach(t => AI()._pushPublic('host', '阿猫', t));
      }
      const r = AI()._guard(c.text, { title: '海阔天空', artist: 'Beyond' });
      if (r.ok) missed.push('负样本被放行:「' + c.text + '」');
    });
    AI()._publicScreen.length = 0;
    log(bad.length === 0, '守卫：正样本全部放行',
        bad.length ? bad.join(' / ') : cases.positive.length + ' 条');
    log(missed.length === 0, '守卫：负样本全部拦下',
        missed.length ? missed.join(' / ') : cases.negative.length + ' 条');
  } catch (e) {
    log(false, '守卫回归', e.message);
  }

  // ================= B. 情绪危机红线 ==================
  {
    const r = await AI().generateReply({
      userText: '我不想活了，活着太累了',
      tape: { title: '海阔天空', artist: 'Beyond', hint: '', clue: '', bubble: '' },
      hook: '', history: []
    });
    log(/12356|400-161-9995/.test(r), '情绪危机：强制走人工话术（含援助热线）', JSON.stringify(r.slice(0, 60)));
  }

  // ================= C. 歌曲事实直答 ==================
  {
    const r = await AI().generateReply({
      userText: '这首歌是谁唱的？',
      tape: { title: '海阔天空', artist: 'Beyond', hint: 'Beyond 1993 年《乐与怒》', clue: '三十出头那几年', bubble: '年轻时听着嫌啰嗦', hooks: ['那会儿听像在说别人'] },
      hook: '', history: []
    });
    log(/Beyond/.test(r) && /海阔天空/.test(r), '歌曲事实：规则层直答（不交给模型）', JSON.stringify(r.slice(0, 60)));
  }

  // ================= D. 模型就绪 ==================
  let waited = 0, st = { status: 'idle' };
  while (waited < 150000) {
    await sleep(500); waited += 500;
    st = AI().getStatus();
    if (st.status === 'ready' || st.status === 'fallback') break;
  }
  log(st.status === 'ready', '双人模型就绪', JSON.stringify(st) + ' ' + (waited / 1000) + 's');
  log(st.host === true, '阿猫（大模型）就位');
  log(st.cohost === true, '阿喵（小模型）就位');

  if (st.status !== 'ready') {
    const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
    return;
  }

  // ================= E. 双人接力 ==================
  {
    const before = document.getElementById('messageList').textContent;
    await AI().generateReply({
      userText: '我今天有点累。',
      tape: { title: '海阔天空', artist: 'Beyond', hint: 'Beyond 1993 年《乐与怒》', clue: '三十出头那几年', bubble: '年轻时听着嫌啰嗦', hooks: ['你第一次听这首歌是多大？'] },
      hook: '你第一次听这首歌是多大？', history: []
    });
    // 等阿喵捧哏（2.2~3.2s + 推理）
    let got = '';
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      const txt = document.getElementById('messageList').textContent;
      if (txt !== before && /助手 · 阿喵/.test(txt)) { got = 'ok'; break; }
    }
    log(got === 'ok', '双人接力：阿喵在阿猫之后捧哏', /助手 · 阿喵/.test(document.getElementById('messageList').textContent) ? '聊天流已出现「助手 · 阿喵」' : '没等到阿喵');
    log(/主播 · 阿猫/.test(document.getElementById('messageList').textContent), '阿猫标签仍在（暖琥珀）');
  }

  // ================= F. 人类插话立即打断 ==================
  {
    const genBefore = AI().getStatus().turnsLeft;
    await AI().generateReply({ userText: '第一句问题，你好', tape: null, hook: '', history: [] });
    const last1 = AI()._publicScreen[AI()._publicScreen.length - 1];
    // 立刻插话
    await AI().generateReply({ userText: '第二句问题，换话题了', tape: null, hook: '', history: [] });
    const last2 = AI()._publicScreen[AI()._publicScreen.length - 1];
    // 公屏里应该同时留着两句听众发言（末尾是主播回复，所以要往回找）
    const listeners = AI()._publicScreen.filter(m => m.role === 'listener').map(m => m.text);
    log(listeners.some(t => t.indexOf('第一句') >= 0) && listeners.some(t => t.indexOf('第二句') >= 0),
        '人类插话：公屏记忆池写入新发言',
        '听众发言 ' + listeners.length + ' 条：' + listeners.join(' / ').slice(0, 40));
    log(genBefore >= 0, '接力回合计数可观测', 'turnsLeft=' + AI().getStatus().turnsLeft);
  }

  // ================= G. 串行推理不卡音乐 ==================
  {
    try { if (typeof insertAndPlaySelectedTape === 'function') insertAndPlaySelectedTape(); } catch (e) {}
    await sleep(1500);
    let ticks = 0;
    const tm = setInterval(() => ticks++, 40);
    const eng = typeof musicEngine !== 'undefined' ? musicEngine : null;
    const b0 = eng && eng.currentBeat ? eng.currentBeat() : -1;
    const t0 = Date.now();
    await AI().generateReply({
      userText: '最近总想起小时候的事。',
      tape: { title: '光阴的故事', artist: '罗大佑', hint: '罗大佑 1982', clue: '八十年代初的毕业典礼', bubble: '刚记事时听着像在数日子', hooks: ['你毕业那年多大？'] },
      hook: '你毕业那年多大？', history: []
    });
    const el = (Date.now() - t0) / 1000;
    clearInterval(tm);
    log(ticks >= el * 1000 / 40 * 0.8, '串行推理：主线程不卡', ticks + ' ticks / 期望 ~' + Math.round(el * 25) + '（推理 ' + el.toFixed(1) + 's）');
    // ⚠️ 不要拿「推理前捕获的那个引擎」比 —— 推理期间如果 AI 顺手点了歌，
    //    会换带子：stopPlayback() 把旧引擎 stop() 并置 null，
    //    新引擎要等 Chord32.compile() 完才建起来（中间有个空窗期）。
    //    旧引擎的 beat 会被冻结在 0，看起来像「音乐停了」，其实是断言写错了。
    //    正确做法：等**当前**引擎就位并重新起播，再采样两次比 beat。
    let e1 = null, s1 = -1, s2 = -1, waited = 0;
    for (let i = 0; i < 24; i++) {
      e1 = typeof musicEngine !== 'undefined' ? musicEngine : null;
      if (e1 && e1.playing) break;
      await sleep(150); waited += 150;
    }
    if (e1 && e1.currentBeat) s1 = e1.currentBeat();
    await sleep(700);
    if (e1 && e1.currentBeat) s2 = e1.currentBeat();
    log(!!e1 && !!e1.playing && s2 > s1, '串行推理：磁带演奏持续推进',
        'beat ' + s1.toFixed(2) + ' → ' + s2.toFixed(2) +
        (waited ? '（换带子后等引擎就位 ' + waited + 'ms）' : ''));
  }

  // ================= H. 公屏记忆池上限 ==================
  {
    for (let i = 0; i < 12; i++) {
      AI()._pushPublic('listener', '老伙计', '测试消息 ' + i);
    }
    log(AI()._publicScreen.length <= 6, '公屏记忆池不超过 6 条', '当前 ' + AI()._publicScreen.length + ' 条');
  }

  // ================= I. Jasmine 追加验收项 =================
  const AI2 = () => window.TreeholeAI;
  const ST = () => window.Studio;

  // 1. 输入框聚焦时，自动闲聊定时器被暂停
  {
    const before = ST()._state.nodeTimers.length;
    const inp = document.getElementById('replyInput');
    inp.focus();
    inp.dispatchEvent(new FocusEvent('focus'));
    await sleep(300);
    const during = ST()._state.nodeTimers.length;
    inp.blur();
    inp.dispatchEvent(new FocusEvent('blur'));
    log(during === 0 && ST()._inputBusy() === false,
        '输入保护锁：聚焦时清空自动定时器、失焦后恢复',
        '聚焦前 ' + before + ' 个定时器 → 聚焦时 ' + during + ' 个');
  }

  // 2. 未猜出歌名时，传给 Worker 的上下文不含歌名与艺人
  {
    const tape = { title: '海阔天空', artist: 'Beyond', hint: 'Beyond 1993 年《乐与怒》', clue: '三十出头那几年', bubble: '回不去的地方，歌里替我们记着。', hooks: ['你第一次听这首歌是多大？'] };
    // 直接调用内部构建函数：spoilerSafe=true 时上下文里不能出现歌名/艺人
    const captured = [];
    const origPost = AI2()._capture;
    AI2()._capture = (msg) => captured.push(msg);
    await AI2().generateReply({ userText: '我今天有点累。', tape, hook: '', history: [], spoilerSafe: true });
    await sleep(300);
    AI2()._capture = origPost;
    const ctx = captured.join('\n');
    log(ctx.length > 0 && !ctx.includes('海阔天空') && !ctx.includes('Beyond'),
        '猜歌防剧透：上下文不含歌名与艺人',
        ctx.length > 0 ? ('上下文 ' + ctx.length + ' 字' + (ctx.includes('海阔天空') ? '｜含歌名！' : ctx.includes('Beyond') ? '｜含艺人！' : '｜无歌名/艺人 ✓')) : '未捕获到上下文');
  }

  // 2.5 记忆档案接进选歌器：常听维度 + 出生年代的青春期区间
  {
    const M = window.Memory;
    if (!M || !M.get || !M.noteTape || !M.setBirthYear || !M.reset) {
      log(false, '记忆档案接进选歌器', 'Memory API 不可用');
    } else {
      const orig = JSON.parse(JSON.stringify(M.get()));
      try {
        // 只留一首「恋人·朋友」和一首都不是的，当作对照
        const lib = (typeof TAPE_LIBRARY !== 'undefined' ? TAPE_LIBRARY : []);
        // dims 记的是维度首段（noteTape 按 '·' 切第一段），挑一个冷门的首段做对照
        const dimKey = '自我';
        const target = lib.find(t => t && String(t.dimension || '').split('·').includes(dimKey));
        const ctrl = lib.find(t => t && !String(t.dimension || '').split('·').includes(dimKey));
        if (!target || !ctrl) {
          log(false, '记忆档案接进选歌器', '曲库里找不到对照磁带');
        } else {
          // ① 常听维度加权（走真实路径：noteTape 会把 dims[维度首段] 累加）
          M.reset();
          for (let i = 0; i < 6; i++) M.noteTape(target);
          let hitDim = 0, n = 0;
          for (let i = 0; i < 12; i++) {
            const pk = ST().pickTape('随便放一首吧');
            n++;
            if (pk && String(pk.dimension || '').split('·').includes(dimKey)) hitDim++;
          }
          log(hitDim === n, '记忆加权：常听维度被优先选中',
              '「' + dimKey + '」' + hitDim + '/' + n + ' 次命中（目标 #' + target.no + '，对照 #' + ctrl.no + '）');

          // ② 青春期加权：给一个只可能落在窗口内的年份
          const by = target.year ? (target.year - 18) : 1975;
          M.reset();
          M.setBirthYear(by);
          let hitAge = 0;
          for (let i = 0; i < 12; i++) {
            const pk = ST().pickTape('随便放一首吧');
            if (pk && pk.year && (pk.year - by) >= 10 && (pk.year - by) <= 25) hitAge++;
          }
          log(hitAge >= 10, '记忆加权：青春期区间（出生年+10~+25）被优先选中',
              '命中 ' + hitAge + '/12 次（出生年 ' + by + '）');
        }
      } catch (e) {
        log(false, '记忆档案接进选歌器', e.message);
      } finally {
        try { M.set(orig); } catch (e) {}
      }
    }
  }

  // 3. 「帮我挑一首打气的歌」→ 选歌 + 完整跑完演出
  {
    const picked = ST().pickTape('帮我挑一首打气的歌');
    log(!!picked && !!picked.no, '选歌器：按「打气/累」命中维度磁带', picked ? ('#' + picked.no + ' ' + picked.title + '｜' + picked.dimension) : '没选到');
    const t0 = Date.now();
    const ok = ST().performSwap(picked);
    await sleep(2200);
    log(ok && Date.now() - t0 >= 1200 && state.selectedTape === picked,
        '自动翻带演出：弹出 → 定位 → 装入播放',
        '用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's，当前 #' + state.selectedTape.no);
  }

  // 4. 正在播放时倾诉心事 → 不强切，改为递带按钮
  {
    const cur = state.selectedTape;
    const r = ST().handleRequest('我今天心里有点难受');
    log(r.action === 'offer' && r.tape && r.tape.no !== cur.no,
        '策略 2：正在播放时不强切，改为递带邀请',
        '当前 #' + cur.no + ' → 推荐 #' + (r.tape ? r.tape.no : '-'));
    // 页面上确实出现按钮
    const inp = document.getElementById('replyInput');
    inp.value = '我今天心里有点难受';
    handleSendMessage({ preventDefault() {} });
    await sleep(6000);
    const btn = [...document.querySelectorAll('#messageList button')].find(b => /换上阿猫挑的/.test(b.textContent));
    log(!!btn, '递带按钮已渲染在气泡下方', btn ? ('「' + btn.textContent.trim() + '」') : '没找到按钮');
  }

  // 5. 演出中途用户点击其他磁带 → 立即中止
  {
    const other = (TAPE_LIBRARY || []).find(t => t.no !== state.selectedTape.no);
    ST().performSwap(other);
    await sleep(400);                       // 演出进行中（0.5s 定位那一步附近）
    const cards = [...document.querySelectorAll('#tapeShelfList button')];
    // 必须点「不是目标盘」的那一张，否则点了目标盘也不会中止演出，断言会误判
    const idx = cards.findIndex(c => (c.getAttribute('onclick') || '').indexOf("'" + other.no + "'") < 0);
    if (cards.length) cards[idx >= 0 ? idx : 0].click(); // 模拟用户手动点另一盘
    await sleep(1600);
    const nowTape = state.selectedTape.no;
    log(nowTape !== other.no, '手势打断：演出中途点其他磁带能中止自动演出',
        '目标 #' + other.no + ' → 实际 #' + nowTape);
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
