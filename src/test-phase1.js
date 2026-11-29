// Phase 1 验收：工程安全网 + 复古听觉触觉
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // 等页面脚本全部就绪（线上 CDN 慢时脚本是逐个执行的）
  for (let i = 0; i < 400; i++) {
    if (window.Ambience && window.Memory && window.Share && window.Studio &&
        typeof getTimeSlot === 'function' && typeof insertAndPlaySelectedTape === 'function' &&
        document.readyState === 'complete') break;
    await sleep(150);
  }
  // 先把磁带装上，让引擎跑起来
  try {
    if (typeof insertAndPlaySelectedTape === 'function') insertAndPlaySelectedTape();
  } catch (e) {}
  await sleep(1500);

  // ---- 1. 单例 AudioContext（红线：严禁第二个）----
  try {
    const shared = (typeof getSharedAudioCtx === 'function') ? getSharedAudioCtx() : null;
    const eng = (typeof musicEngine !== 'undefined') ? musicEngine : null;
    log(!!shared && !!eng && eng.ctx === shared,
        '全局只有一个 AudioContext（UI 音效与 32和弦引擎共用）',
        shared ? ('state=' + shared.state) : '无');
  } catch (e) { log(false, '单例 AudioContext', e.message); }

  // ---- 2. ?debug=1 诊断面板 ----
  {
    const el = document.getElementById('debugPanel');
    // 面板在 window.onload 里初始化，等它真的显示出来（最多 10s）
    for (let i = 0; i < 100 && el && el.style.display === 'none'; i++) await sleep(100);
    log(!!el && el.style.display !== 'none', '?debug=1 显示诊断面板',
        el ? ('display=' + el.style.display) : '没有面板');
    await sleep(1200);
    const txt = el ? el.textContent : '';
    log(/channel/.test(txt) && /status/.test(txt), '诊断面板显示通道/状态/首字耗时',
        txt.replace(/\n/g, ' / ').slice(0, 90));
  }

  // ---- 3. 环境底噪：4 种模式循环，且不打断演奏 ----
  {
    const eng = (typeof musicEngine !== 'undefined') ? musicEngine : null;
    await sleep(400);
    const beat0 = eng && eng.currentBeat ? eng.currentBeat() : -1;
    const modes = [];
    for (let i = 0; i < 4; i++) {
      modes.push(window.Ambience ? window.Ambience.getMode() : 'n/a');
      if (typeof cycleAmbience === 'function') cycleAmbience();
      await sleep(250);
    }
    const seen = new Set(modes);
    log(seen.size >= 3, '环境底噪 4 档可循环切换', modes.join(' → '));
    const beat1 = eng && eng.currentBeat ? eng.currentBeat() : -1;
    log(beat1 > beat0, '切环境音时 32和弦演奏不中断',
        'beat ' + beat0.toFixed(2) + ' → ' + beat1.toFixed(2));
    // 只建了一个 AudioContext（再查一次）
    const shared = (typeof getSharedAudioCtx === 'function') ? getSharedAudioCtx() : null;
    log(!!shared && eng.ctx === shared, '加环境音后仍只有一个 AudioContext');
  }

  // ---- 4. 倒带手感：长按提速 + 松手恢复 ----
  {
    const eng = (typeof musicEngine !== 'undefined') ? musicEngine : null;
    if (eng && eng.tempo) {
      const t0 = eng.tempo;
      rewindHoldStart();
      await sleep(320);
      const t1 = eng.tempo;
      rewindHoldEnd();
      await sleep(320);
      const t2 = eng.tempo;
      log(t1 > t0 && Math.abs(t2 - t0) < 2, '长按 ◀◀ 提速倒带，松手恢复',
          t0 + ' → ' + t1 + ' → ' + t2);
    } else log(false, '倒带手感', '没有正在播放的引擎');
  }

  // ---- 5. 翻面微动效 ----
  {
    const body = document.getElementById('cassetteBody');
    flashFlip();
    await sleep(60);
    log(body && body.classList.contains('flipping'), '节点C 触发 A/B 面翻面微动效');
  }

  // ---- 6. 推理微演出：推理时红灯/电平条带 thinking 类 ----
  {
    const mic = document.getElementById('micLight');
    const lvl = document.getElementById('studioLevel');
    setStudioThinking(true);
    await sleep(80);
    const on = mic && mic.classList.contains('thinking') && lvl && lvl.classList.contains('thinking');
    setStudioThinking(false);
    await sleep(80);
    const off = mic && !mic.classList.contains('thinking');
    log(on && off, '推理期间麦克风红灯 + 监听电平条联动', on ? '已点亮' : '没点亮');
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
