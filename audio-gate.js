// =========================================================================
// FM 19.82 · 树洞电台 —— 音频解锁网关
//
// 为什么需要这个文件：
//   移动端浏览器（iOS Safari / Chrome Android / 微信内置浏览器）会拦截
//   “无用户手势的音频启动”。被拦截时：
//     · AudioContext.state === 'suspended'
//     · ctx.currentTime 冻结在 0
//     · 32和弦引擎的 _aTime = 0.06，永远算不出正的 beat
//       → 一个音符都调度不出去（voices = 0）
//     · 但引擎的 playing 标志仍然是 true
//       → 界面上磁带在转、「播放」按钮亮着，实际一点声音都没有
//   而且 ctx.resume() 返回的 promise 在被拦截时可能**永远不 settle**
//   （既不 resolve 也不 reject）—— 所以不能 await 它来判断成败。
//
// 这个网关做三件事：
//   1. 监听 AudioContext 的 statechange，一旦变成 running 就把闸门撤掉
//   2. 被拦截时弹一个「轻触一下，让电台转起来」的遮罩（JS 动态创建，
//      不动 index.html 的 UI 结构）
//   3. 给 resume() 加超时兜底，避免 promise 永不 settle 时界面卡在假播放
// =========================================================================
(function (root) {
  'use strict';

  let overlay = null;
  let gateShown = false;
  let unlockBound = false;
  let lastBlocked = false;
  let deferred = false;      // 交给别的遮罩接管（如微信的「拆封磁带」），本模块别再弹
  const listeners = [];

  /** 微信内置浏览器（WebView）—— 音频策略比普通浏览器更严 */
  function isWeChat() {
    try { return /MicroMessenger/i.test(navigator.userAgent); } catch (e) { return false; }
  }

  /** 闸门文案：微信里说「拆封磁带」，别处说「让电台转起来」 */
  function gateCopy() {
    if (isWeChat()) {
      return {
        title: '▶ 点击拆封磁带',
        body: '微信里要先拆封，磁带才会转。<br>点一下，声音就出来。',
        hint: 'TAP TO UNSEAL THE TAPE'
      };
    }
    return {
      title: '轻触一下，让电台转起来',
      body: '浏览器拦住了自动播放（这是它的规矩，不是电台坏了）。<br>轻触任意位置，声音就出来。',
      hint: 'TAP TO START FM 19.82'
    };
  }

  function ctx() {
    try { return typeof getSharedAudioCtx === 'function' ? getSharedAudioCtx() : null; }
    catch (e) { return null; }
  }

  /** 音频是否被浏览器拦住（ctx 存在但没在跑） */
  function isBlocked() {
    const c = ctx();
    if (!c) return false;
    return c.state !== 'running';
  }

  function notify() {
    listeners.forEach((fn) => { try { fn(isBlocked()); } catch (e) {} });
  }

  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  /** 遮罩：JS 动态创建，不改 index.html */
  function buildOverlay() {
    if (overlay) return overlay;
    const d = document.createElement('div');
    d.id = 'audioGateOverlay';
    d.setAttribute('role', 'button');
    d.setAttribute('aria-label', '轻触一下，让电台转起来');
    d.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:9999',
      'display:flex', 'flex-direction:column', 'align-items:center', 'justify-content:center',
      'gap:14px', 'background:rgba(8,7,13,0.92)', 'backdrop-filter:blur(6px)',
      '-webkit-backdrop-filter:blur(6px)', 'cursor:pointer',
      'font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif',
      'color:#f4efe6', 'text-align:center', 'padding:24px',
    ].join(';');
    const copy = gateCopy();
    d.innerHTML = [
      '<div style="font-size:54px;line-height:1;filter:drop-shadow(0 3px 10px rgba(255,174,82,0.35))">📼</div>',
      '<div style="font-size:19px;font-weight:700;color:#ffae52;letter-spacing:1px">' + copy.title + '</div>',
      '<div style="font-size:13px;color:#8e88a8;line-height:1.7;max-width:280px">' + copy.body + '</div>',
      '<div id="audioGateHint" style="font-size:11px;color:#5f5a78;font-family:ui-monospace,Menlo,monospace">',
      copy.hint,
      '</div>',
    ].join('');
    d.addEventListener('pointerdown', (e) => { e.preventDefault(); unlock(); }, { passive: false });
    d.addEventListener('touchstart', (e) => { e.preventDefault(); unlock(); }, { passive: false });
    document.body.appendChild(d);
    overlay = d;
    return overlay;
  }

  /** 让位给外部遮罩（微信「拆封磁带」），本模块不再弹闸门 */
  function defer() {
    deferred = true;
    if (gateShown) hide();
  }

  /** 外部遮罩关闭后收回控制权 */
  function release() {
    deferred = false;
  }

  function show(reason) {
    const c = ctx();
    if (!c) return;
    if (deferred) return;
    if (c.state === 'running') { hide(); return; }
    if (gateShown && overlay && overlay.parentNode) return;
    gateShown = true;
    lastBlocked = true;
    try {
      buildOverlay();
      overlay.style.display = 'flex';
    } catch (e) {}
    const hint = document.getElementById('audioGateHint');
    if (hint && reason) hint.textContent = reason;
    else if (hint) hint.textContent = gateCopy().hint;
    notify();
  }

  function hide() {
    if (!gateShown) return;
    gateShown = false;
    try { if (overlay && overlay.parentNode) overlay.style.display = 'none'; } catch (e) {}
    notify();
  }

  /**
   * 请求解锁。
   * ⚠️ ctx.resume() 的 promise 可能永远不 settle，所以：
   *   · 不 await 它来决定成败
   *   · 用 onstatechange 作为「真的解锁了」的唯一信号
   *   · 加超时兜底，超时就直接把闸门摆出来
   */
  /**
   * 播 1 帧静音 buffer —— 唤醒 iOS / 微信的音频通道。
   * 光调 ctx.resume() 在 iOS 上经常「resume 成功但还是没声音」，
   * 必须真正往 destination 送一点数据，音频通道才会被真正打开。
   */
  function wakeAudio(c) {
    try {
      if (!c || c.state === 'closed') return;
      const buf = c.createBuffer(1, 1, c.sampleRate || 44100);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      if (src.start) src.start(0);
    } catch (e) {}
  }

  function unlock() {
    const c = ctx();
    if (!c) return;
    if (c.state === 'running') { hide(); wakeAudio(c); return; }
    let settled = false;
    try {
      const p = c.resume();
      if (p && typeof p.then === 'function') {
        p.then(() => { settled = true; wakeAudio(c); onRunning(); }, () => { settled = true; });
      }
    } catch (e) { settled = true; }
    // 微信：等 JSBridge 就绪后再试一次（iOS 微信里 resume 必须挂在这个事件上）
    if (isWeChat()) {
      try {
        document.addEventListener('WeixinJSBridgeReady', function onBridge() {
          document.removeEventListener('WeixinJSBridgeReady', onBridge);
          try { c.resume(); } catch (e) {}
          wakeAudio(c);
          if (c.state === 'running') onRunning();
        }, { once: true });
      } catch (e) {}
    }
    setTimeout(() => {
      if (!settled && c.state !== 'running') show(gateCopy().hint);
    }, 700);
  }

  /** ctx 真的跑起来了 → 撤闸门 + 通知外部（让引擎真正开始发声） */
  function onRunning() {
    hide();
    if (typeof root.onAudioRunning === 'function') {
      try { root.onAudioRunning(); } catch (e) {}
    }
  }

  /** 绑定 statechange（只绑一次） */
  function bind() {
    if (unlockBound) return;
    const c = ctx();
    if (!c) return;
    unlockBound = true;
    try {
      c.onstatechange = function () {
        if (c.state === 'running') onRunning();
        else if (c.state === 'suspended') { /* 暂停：不必弹闸门，用户可能是自己暂停的 */ }
        notify();
      };
    } catch (e) {}
  }

  /** 页面加载后调用：检查一次，若被拦就摆闸门 */
  function init() {
    bind();
    const c = ctx();
    if (!c) return;
    if (c.state === 'running') { hide(); notify(); return; }
    // 加载时没有任何用户手势 → 大概率被拦
    setTimeout(() => {
      if (ctx() && ctx().state !== 'running') show(gateCopy().hint);
      else hide();
    }, 900);
  }

  /** 供 startPlayback 等处调用：尝试解锁；解不开就摆闸门 */
  function request(reason) {
    bind();
    const c = ctx();
    if (!c) return;
    if (c.state === 'running') { hide(); return; }
    unlock();
  }

  root.AudioGate = {
    init, isBlocked, show, hide, unlock, request, onChange, isWeChat, wakeAudio,
    defer, release,
    get deferred() { return deferred; },
    get shown() { return gateShown; },
    get wasBlocked() { return lastBlocked; },
  };
})(window);
