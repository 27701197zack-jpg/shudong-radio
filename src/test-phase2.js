// Phase 2 验收：时间感知 + 听众记忆 + 推理微演出
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // 等页面脚本就绪（tailwind CDN 慢的时候主脚本会被延迟）
  // 等页面脚本就绪：主脚本 + memory.js 都要到（线上 CDN 慢时脚本是逐个执行的）
  for (let i = 0; i < 300; i++) {
    if (typeof getTimeSlot === 'function' && window.Memory && window.Share &&
        document.readyState === 'complete') break;
    await sleep(150);
  }
  const M = window.Memory;

  // ---- 1. 时段判断 ----
  {
    const slot = getTimeSlot();
    const cfg = timeSlotCfg();
    const expect = { day: [6, 18], evening: [18, 22], night: [22, 24], late: [0, 6] };
    log(['day', 'evening', 'night', 'late'].includes(slot) && !!cfg.label,
        '时段判断正确', slot + '（' + (cfg.label || '-') + '）');

    // 模拟不同时刻
    const h = new Date().getHours();
    const inRange = (s) => {
      if (s === 'day') return h >= 6 && h < 18;
      if (s === 'evening') return h >= 18 && h < 22;
      if (s === 'night') return h >= 22 || h < 1;
      return h >= 1 && h < 6;
    };
    log(inRange(slot), '时段与当前钟点一致', '当前 ' + h + ' 点 → ' + slot);
  }

  // ---- 2. 记忆档案：写读 ----
  {
    const ok = M && typeof M.visit === 'function';
    log(ok, '记忆档案模块可用');
    if (ok) {
      M.reset();
      M.visit();
      M.visit();
      log(M.isReturning(), '第二次访问被识别为回头客', 'visits=' + M.get().visits);
      const y = M.parseBirthYear('我是八五年的');
      log(y === 1985, '解析出生年代（八五年 → 1985）', String(y));
      log(M.parseBirthYear('我89年生的') === 1989, '解析出生年代（89年 → 1989）');
      log(M.parseBirthYear('今天天气不错') === null, '无关句子不误判年代');
      M.setBirthYear(1985);
      log(M.getBirthYear() === 1985 && M.ageBand() !== null, '年代已存且能算出年龄段', 'ageBand=' + M.ageBand());
      M.setLastTopic('老家的收音机');
      log(M.get().lastTopic === '老家的收音机', '记住了上次聊到的主题');
    }
  }

  // ---- 3. 回访问候开场 ----
  {
    M.reset(); M.visit(); M.visit();
    M.setBirthYear(1985);
    M.setLastTopic('小时候的收音机');
    const back = returningGreeting();
    log(back && back.length > 3, '回头客能生成接话开场白', JSON.stringify(back));
  }

  // ---- 4. ageHook 触发条件 ----
  {
    M.reset();
    M.setBirthYear(null);
    state.turnCount = 1;
    const early = maybeAskBirthYear();
    state.turnCount = 3;
    const later = maybeAskBirthYear();
    log(!early && later, 'ageHook：聊满 3 轮才问年代', '1轮=' + early + ' 3轮=' + later);
    M.setBirthYear(1985);
    log(!maybeAskBirthYear(), 'ageHook：已记年代就不再问');
    M.reset();
  }

  // ---- 5. 时段兜底话术 ----
  {
    const slots = (window.PersonaConfig && window.PersonaConfig.timeSlots) || {};
    const names = Object.keys(slots);
    const allHave = names.length === 4 && names.every(k =>
      slots[k].hostOpening && slots[k].hostFallbacks && slots[k].hostFallbacks.length &&
      slots[k].cohostFallbacks && slots[k].cohostFallbacks.length);
    log(allHave, '四个时段的开场白 + 兜底话术齐全', names.join('/'));
    const slot = getTimeSlot();
    const pool = slots[slot] && slots[slot].hostFallbacks;
    log(!!pool && !!pool.length, '当前时段有专属兜底话术', slot);
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
