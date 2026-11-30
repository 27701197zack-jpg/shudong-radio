// 移动端场景验收：自动播放被拦截 + 扫码进入漂流磁带
// 用法：
//   FM_NO_AUTOPLAY=1 FM_NO_INITIAL_CLICK=1 FM_WINDOW=390,844 \
//   FM_INJECT_EARLY=1 FM_USER_TAP_AT=12000 \
//   node cdp-test.js "http://127.0.0.1:8899/index.html#tape=004" 80000 test-mobile.js
//
// 原理：
//   · FM_NO_AUTOPLAY=1 → 去掉 --autoplay-policy，让 Chrome 用默认（更严）策略
//   · FM_WINDOW=390,844 → 小视口 = 移动端场景
//   · FM_NO_INITIAL_CLICK=1 → 不注入开局点击，模拟「用户还没碰过屏幕」
//   · FM_INJECT_EARLY=1 → document-start 注入（Runtime.evaluate 本身会注入 user activation，
//     会把「音频被拦」这个前提直接破坏掉）
//   · FM_USER_TAP_AT=12000 → 在第 12 秒做一次带用户手势的真实轻触（解锁用）
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const S = () => (typeof state !== 'undefined' ? state : null);
  const ENG = () => (typeof musicEngine !== 'undefined' ? musicEngine : null);
  const CTX = () => (typeof getSharedAudioCtx === 'function' ? getSharedAudioCtx() : null);

  for (let i = 0; i < 500; i++) { if (document.readyState === 'complete') break; await sleep(100); }
  await sleep(1500);

  const ctx = CTX();
  const blocked = ctx && ctx.state !== 'running';

  // ── 前提：确实是「音频被拦」的场景 ──
  log(!!window.AudioGate, '音频解锁网关存在');
  log(blocked, '复现：AudioContext 被浏览器拦截（suspended）', ctx ? ('state=' + ctx.state) : 'no ctx');
  log(ctx && ctx.currentTime === 0, '音频时钟被冻结（currentTime=0）', ctx ? ('currentTime=' + ctx.currentTime) : '-');

  // ── ① 界面不能说谎 ──
  const statusText = (document.getElementById('tapeStatusText') || {}).textContent || '';
  log(!/旋转中/.test(statusText), '被拦时状态文案不说「旋转中」', statusText);
  const btnLabel = (document.getElementById('playStopLabel') || {}).textContent || '';
  log(btnLabel === '启动', '播放按钮显示「启动」而不是「停止」', btnLabel);
  const reels = document.getElementById('leftReel');
  log(!reels.classList.contains('reel-spinning'), '被拦时卷盘不转（别假装在播）');

  // ── ② 闸门出现（拆封磁带卡片 / 轻触启动遮罩，二选一）──
  const unseal = document.getElementById('fm1982-unseal-overlay');
  const ov = document.getElementById('audioGateOverlay');
  log(!!unseal || !!(window.AudioGate && window.AudioGate.shown), '弹出解锁闸门',
      unseal ? '拆封磁带卡片' : (ov ? '轻触启动遮罩' : '无'));
  log(!!unseal || (!!ov && ov.style.display === 'flex'), '闸门遮罩已渲染');
  log(!!unseal || (!!ov && /轻触/.test(ov.textContent || '')), '闸门有可读提示文案');

  // ── ③ 漂流感磁带不该把卡带架弹开（手机上是全屏遮挡，闪一下像「又打开了一次」）──
  log(S() && S().isEjected === false, '漂流感磁带不弹开卡带架', 'isEjected=' + (S() ? S().isEjected : '?'));

  // ── ④ 等 cdp 在第 12 秒做一次带手势的真实轻触 ──
  if (blocked) {
    let waited = 0;
    while (waited < 26000 && CTX().state !== 'running') { await sleep(300); waited += 300; }
    // 解锁之后还要等「自动装带 + 引擎起播」，用轮询而不是固定 sleep（消除时序抖动）
    let w2 = 0;
    while (w2 < 12000) {
      const e = ENG();
      if (e && e.playing && e.currentBeat() >= 0) break;
      await sleep(250); w2 += 250;
    }

    const ctx2 = CTX();
    log(ctx2.state === 'running', '轻触后 AudioContext 恢复运行', 'state=' + ctx2.state);
    log(ctx2.currentTime > 0.5, '轻触后音频时钟开始走', 'currentTime=' + ctx2.currentTime.toFixed(2));

    const eng = ENG();
    const beat = eng && eng.currentBeat ? eng.currentBeat() : -1;
    log(beat >= 0 && beat < 40, '引擎从开头开始播（时间基准已重置，没跳段）', 'beat=' + beat.toFixed(2));
    const voices = eng && eng.activeVoices ? eng.activeVoices().length : 0;
    log(voices > 0, '真的有声音在发（voices > 0）', 'voices=' + voices);

    const st2 = (document.getElementById('tapeStatusText') || {}).textContent || '';
    log(/旋转中/.test(st2), '解锁后状态文案恢复为「旋转中」', st2);

    const unseal2 = document.getElementById('fm1982-unseal-overlay');
    const ov2 = document.getElementById('audioGateOverlay');
    log(!unseal2 && (!ov2 || ov2.style.display === 'none'), '闸门已撤下');
    log(S() && S().selectedTape && S().selectedTape.no === '004', '解锁后漂灵感磁带装入 #004',
        (S() && S().selectedTape) ? '#' + S().selectedTape.no : '-');
    const msgs = [...document.querySelectorAll('#messageList > *')].map(e => e.textContent || '').join(' ');
    log(msgs.length > 0, '公屏有内容', msgs.length + ' 字');
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n');
  document.body.appendChild(d);
})();
