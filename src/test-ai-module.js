// 双人电台验收测试
// 覆盖：守卫回归 / 情绪危机红线 / 歌曲事实直答 / 双人接力 / 人类插话打断 / 串行推理不卡音乐
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const AI = () => window.TreeholeAI;

  // 等 AI 模块脚本执行完（它在 body 最末尾，CDN 慢时会晚于本测试脚本）
  for (let i = 0; i < 100 && !window.TreeholeAI; i++) await sleep(100);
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
    const b1 = eng && eng.currentBeat ? eng.currentBeat() : -1;
    log(ticks >= el * 1000 / 40 * 0.8, '串行推理：主线程不卡', ticks + ' ticks / 期望 ~' + Math.round(el * 25) + '（推理 ' + el.toFixed(1) + 's）');
    log(b1 > b0, '串行推理：磁带演奏持续推进', 'beat ' + b0.toFixed(2) + ' → ' + b1.toFixed(2));
  }

  // ================= H. 公屏记忆池上限 ==================
  {
    for (let i = 0; i < 12; i++) {
      AI()._pushPublic('listener', '老伙计', '测试消息 ' + i);
    }
    log(AI()._publicScreen.length <= 6, '公屏记忆池不超过 6 条', '当前 ' + AI()._publicScreen.length + ' 条');
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
