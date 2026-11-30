/**
 * FM 19.82 树洞电台 · 微信/移动端熔断、云端 API 兜底与音频解锁模块
 * 零外部依赖，兼容浏览器全局挂载 (window.WeChatCloudBridge) 与 Node.js require()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WeChatCloudBridge = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  // 阿里云 FC 3.0 杭州区公网 HTTP 触发器（无需认证）
  // ⚠️ 这个地址换过一次：旧的 -xkcmukadpa 自定义域名的 ingress 挂了
  //    （HEAD 能秒回 403，GET/POST 零字节无响应），换 -logscgxevi 后正常。
  const CLOUD_ENDPOINT = 'https://shudongio-proxy-logscgxevi.cn-hangzhou.fcapp.run';

  /**
   * 检测运行环境并给出推荐推理通道
   * - 微信内置浏览器：强制 'cloud'（跳过本地 WASM 防 OOM 重载）
   * - 非微信低内存/移动端：'small'（只加载 27MB 小模型）
   * - 桌面高内存设备：'main'（完整双模型）
   */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function detectEnv() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    const isWeChat = /MicroMessenger/i.test(ua);
    const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(ua);
    const rawMem = typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined;
    const effectiveMem = typeof rawMem === 'number' ? rawMem : (isMobile || isWeChat ? 2 : 8);

    if (isWeChat) {
      return {
        isWeChat: true,
        isMobile,
        deviceMemory: effectiveMem,
        recommendedChannel: 'cloud',
        shouldSkipLocalWasm: true,
        degradeReason: 'WeChat WebView 内存保护，跳过本地 WASM，启用云端播音室'
      };
    }

    if (effectiveMem < 4 || isMobile) {
      return {
        isWeChat: false,
        isMobile,
        deviceMemory: effectiveMem,
        recommendedChannel: 'small',
        shouldSkipLocalWasm: false,
        degradeReason: rawMem !== undefined
          ? `deviceMemory=${rawMem}，只加载小模型`
          : '移动端默认内存保护，只加载小模型'
      };
    }

    return {
      isWeChat: false,
      isMobile: false,
      deviceMemory: effectiveMem,
      recommendedChannel: 'main',
      shouldSkipLocalWasm: false,
      degradeReason: ''
    };
  }

  /**
   * 调用阿里云 FC + 智谱 glm-4-flash 云端中转
   * 超时或网络异常时返回 { ok: false, reply: null }，由外层无缝退回预设话术池
   */
  /**
   * 调阿里云 FC + 智谱 glm-4-flash 云端中转。
   *
   * ⚠️ 协议说明（踩过坑）：
   *   这个 FC 函数是**裸的 OpenAI 兼容代理**，只认 { model, messages }，
   *   返回 { choices: [{ message: { content } }] }。
   *   如果只传 { text, songTitle, timeSlot }，它会走桩分支，
   *   永远回一句「你好，测试成功！」—— 那是假通，不是阿猫在说话。
   *   所以**人格提示词必须由前端自己拼进 messages**（人格文案在 persona-config.js 里，
   *   比放在云端更可控、也更好迭代）。
   *
   * 超时或网络异常时返回 { ok: false, reply: null }，由外层无缝退回预设话术池。
   */
  async function askCloudRadio({
    text = '', songTitle = '', timeSlot = 'night', timeoutMs = 4000,
    endpoint = CLOUD_ENDPOINT, messages = null,
    model = 'glm-4-flash', maxTokens = 160, temperature = 0.75
  } = {}) {
    const cleanText = String(text || '').trim().slice(0, 120);
    let msgs = null;
    if (Array.isArray(messages) && messages.length) {
      msgs = messages;
    } else if (cleanText) {
      // 没给 messages 时，兜底拼一条最简的（仍走 OpenAI 格式）
      msgs = [{ role: 'user', content: cleanText }];
    }
    if (!msgs) {
      return { ok: false, reply: null, latencyMs: 0, reason: 'empty_input' };
    }

    const start = Date.now();
    const deadline = start + timeoutMs;
    const payload = JSON.stringify({
      model: model,
      messages: msgs,
      max_tokens: maxTokens,
      temperature: temperature
    });

    // 单次尝试（带独立超时）
    async function once(budgetMs) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), budgetMs) : null;
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal: controller ? controller.signal : undefined
        });

        const latencyMs = Date.now() - start;
        if (!resp.ok) {
          // ⚠️ 别把错误体吞掉：之前只报 `http_400`，看到 400 根本不知道是谁拒的
          //    （上游模型？代理自己？内容策略？）。带上正文片段，调试面板才有用。
          let detail = '';
          try { detail = String(await resp.text() || '').replace(/\s+/g, ' ').slice(0, 300); } catch (e) {}
          // 把现场留下来：出问题时只有「http_400」是查不出原因的，
          // 得看得到「发了什么」+「对方说了什么」。
          try {
            console.warn('[云端] HTTP ' + resp.status + '｜返回：' + detail.slice(0, 200) +
              '｜发出：' + payload.slice(0, 500));
          } catch (e) {}
          return {
            ok: false, reply: null, latencyMs,
            status: resp.status,
            reason: `http_${resp.status}${detail ? ':' + detail : ''}`
          };
        }

        const data = await resp.json();
        // OpenAI 兼容形状；同时兼容 { reply } 的旧形状
        const reply =
          (data && data.choices && data.choices[0] && data.choices[0].message &&
            typeof data.choices[0].message.content === 'string'
              ? data.choices[0].message.content.trim()
              : '')
          || (data && typeof data.reply === 'string' ? data.reply.trim() : '');
        if (!reply) {
          return { ok: false, reply: null, latencyMs, reason: 'empty_reply' };
        }

        return { ok: true, reply, latencyMs, reason: '' };
      } catch (err) {
        const latencyMs = Date.now() - start;
        const isTimeout = !!(err && err.name === 'AbortError');
        const reason = isTimeout ? 'timeout' : (err?.message || 'network_error');
        // net=true 表示是网络层抖动（断流/DNS/CORS 被挡），值得重试；
        // 超时不算 —— 那是慢，不是抖。
        return { ok: false, reply: null, latencyMs, reason, net: !isTimeout };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    // ⚠️ 这个代理偶尔会**快速**回一个 5xx / 429 / 400：同样的请求体用 curl
    //    连打十几次都能过，所以不是请求体的问题，是它上游的抖动。
    //    一次偶发 400 就把用户丢回本地预设树洞，太浪费 —— 重试一次。
    //
    //    重试预算：**只在还剩时间时重试**。
    //    FC 冷启动首次可能要 6~8 秒，第一次调用会把整个预算吃掉，
    //    这时既没预算也该不重试（超时不是抖动）；
    //    反过来，400 这种 300ms 就返回的失败，还剩 8 秒多，重试绰绰有余。
    let last = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = deadline - Date.now();
      if (attempt > 0 && left < 800) break;   // 预算不够就别试了
      last = await once(Math.max(400, left));
      if (last.ok) { last.attempts = attempt + 1; return last; }
      // 只重试「抖动类」的错误：5xx / 429 / 偶发 400 / 网络层断流
      const st = last.status || 0;
      const jittery = (st >= 500 || st === 429 || st === 400) || last.net === true;
      if (!jittery) break;
      // 抖一下再试：上游可能只是短暂卡住
      await sleep(300);
      last.attempts = attempt + 1;
    }
    return last || { ok: false, reply: null, latencyMs: 0, reason: 'no_attempt' };
  }

  /**
   * 云端连通性自检：GET 探活 + 一次最小 POST。
   * 给 ?debug=1 面板的「测云端」按钮用。
   */
  async function probeCloud(endpoint = CLOUD_ENDPOINT, timeoutMs = 6000) {
    const out = { alive: false, chat: false, latencyMs: 0, reply: '', error: '' };
    const t0 = Date.now();
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const r = await fetch(endpoint, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: ctl ? ctl.signal : undefined
      });
      out.alive = !!r.ok;
      if (!r.ok) out.error = 'HTTP ' + r.status;
    } catch (e) {
      out.error = (e && e.name === 'AbortError') ? '探活超时' : (e && e.message) || 'network_error';
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (out.alive) {
      const res = await askCloudRadio({
        messages: [{ role: 'user', content: '报个平安' }],
        timeoutMs: timeoutMs,
        endpoint
      });
      out.chat = !!res.ok;
      out.latencyMs = res.latencyMs;
      out.reply = res.reply || '';
      if (!res.ok) out.error = res.reason || 'chat_failed';
    }
    out.totalMs = Date.now() - t0;
    return out;
  }

  /**
   * 同步唤醒 Web Audio 通道（必须在点击/触摸同步回调中调用）
   * 附带 1 帧静音 buffer 彻底打通 iOS Safari / 微信 WKWebView 硬件输出
   */
  function unlockAudioContext(audioCtx) {
    if (!audioCtx) return false;
    try {
      if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') {
        audioCtx.resume();
      }
      const emptyBuf = audioCtx.createBuffer(1, 1, 22050);
      const src = audioCtx.createBufferSource();
      src.buffer = emptyBuf;
      src.connect(audioCtx.destination);
      src.start(0);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 监听微信 WeixinJSBridgeReady 与首次手势，双保险解锁 AudioContext
   * @param {Function} getAudioCtx - 返回全局唯一 AudioContext 的 getter
   * @param {Function} [onUnlocked] - 解锁后可选回调
   */
  function setupWeChatAudioUnlock(getAudioCtx, onUnlocked) {
    if (typeof document === 'undefined') return;
    let unlockedFired = false;

    const tryUnlock = () => {
      const ctx = typeof getAudioCtx === 'function' ? getAudioCtx() : getAudioCtx;
      if (!ctx) return;
      unlockAudioContext(ctx);
      if (ctx.state === 'running' && !unlockedFired) {
        unlockedFired = true;
        if (typeof onUnlocked === 'function') onUnlocked(ctx);
      }
    };

    // 保险 1：微信桥接就绪事件
    if (typeof WeixinJSBridge !== 'undefined') {
      try {
        WeixinJSBridge.invoke('getNetworkType', {}, tryUnlock);
      } catch {
        tryUnlock();
      }
    } else {
      document.addEventListener('WeixinJSBridgeReady', function () {
        try {
          if (typeof WeixinJSBridge !== 'undefined') {
            WeixinJSBridge.invoke('getNetworkType', {}, tryUnlock);
          } else {
            tryUnlock();
          }
        } catch {
          tryUnlock();
        }
      }, false);
    }

    // 保险 2：首次用户手势兜底
    const onFirstGesture = () => {
      tryUnlock();
      const ctx = typeof getAudioCtx === 'function' ? getAudioCtx() : getAudioCtx;
      if (ctx && ctx.state === 'running') {
        document.removeEventListener('touchstart', onFirstGesture);
        document.removeEventListener('click', onFirstGesture);
      }
    };
    document.addEventListener('touchstart', onFirstGesture, { passive: true });
    document.addEventListener('click', onFirstGesture);
  }

  /**
   * 扫码带 #tape= 进入且音频被锁时，弹出「拆封磁带」复古手势遮罩
   * 在按钮点击的同步回调中执行 onUnseal()，确保 100% 出声
   */
  function showUnsealOverlay({ from = '一位深夜老伙计', note = '', tapeNo = '', onUnseal } = {}) {
    if (typeof document === 'undefined') return null;

    const existing = document.getElementById('fm1982-unseal-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'fm1982-unseal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:99999',
      'background:rgba(17,14,29,0.92)', 'backdrop-filter:blur(6px)',
      'display:flex', 'align-items:center', 'justify-content:center',
      'padding:24px', 'font-family:system-ui,-apple-system,sans-serif'
    ].join(';');

    const card = document.createElement('div');
    card.style.cssText = [
      'width:100%', 'max-width:340px',
      'background:#1a152e', 'border:1px solid rgba(255,174,82,0.45)',
      'border-radius:12px', 'padding:24px 20px', 'text-align:center',
      'color:#f4ead5', 'box-shadow:0 16px 40px rgba(0,0,0,0.6)'
    ].join(';');

    const badge = document.createElement('div');
    badge.textContent = tapeNo ? `FM 19.82 · 漂流磁带 #${tapeNo}` : 'FM 19.82 · 漂流磁带';
    badge.style.cssText = 'font-size:12px;letter-spacing:2px;color:#ffae52;margin-bottom:12px;';

    const senderEl = document.createElement('div');
    senderEl.textContent = `「${from}」托播音室给你留了这盘带子`;
    senderEl.style.cssText = 'font-size:15px;line-height:1.6;margin-bottom:12px;color:#fff;';

    card.appendChild(badge);
    card.appendChild(senderEl);

    if (note && note.trim()) {
      const noteEl = document.createElement('div');
      noteEl.textContent = `“${note.trim()}”`;
      noteEl.style.cssText = [
        'font-size:14px', 'line-height:1.7', 'color:#ffda9e',
        'background:rgba(255,174,82,0.08)', 'border-radius:8px',
        'padding:10px 12px', 'margin-bottom:18px'
      ].join(';');
      card.appendChild(noteEl);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '▶ 放入随身听收听';
    btn.style.cssText = [
      'width:100%', 'padding:12px 16px', 'border:none', 'border-radius:8px',
      'background:#ffae52', 'color:#110e1d', 'font-size:15px', 'font-weight:700',
      'cursor:pointer', 'letter-spacing:1px'
    ].join(';');

    const tip = document.createElement('div');
    tip.textContent = '如使用 iPhone，请确认机身左侧未拨至静音';
    tip.style.cssText = 'font-size:11px;color:rgba(244,234,213,0.55);margin-top:10px;';

    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      overlay.remove();
      if (typeof onUnseal === 'function') {
        onUnseal();
      }
    });

    card.appendChild(btn);
    card.appendChild(tip);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    return overlay;
  }

  return {
    CLOUD_ENDPOINT,
    detectEnv,
    askCloudRadio,
    probeCloud,
    unlockAudioContext,
    setupWeChatAudioUnlock,
    showUnsealOverlay
  };
});