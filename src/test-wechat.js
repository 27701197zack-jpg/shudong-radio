// 微信内置浏览器验收：熔断（不加载端侧模型）+ 云端通道 + 拆封遮罩 + 两级危机红线
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const S = () => (typeof state !== 'undefined' ? state : null);

  for (let i = 0; i < 600; i++) { if (document.readyState === 'complete') break; await sleep(100); }
  await sleep(3500);

  // ── ① 环境探测 ──
  const B = window.WeChatCloudBridge;
  log(!!B, '微信云桥模块已加载');
  const env = B ? B.detectEnv() : null;
  log(!!env && env.isWeChat === true, '识别为微信内置浏览器', env ? env.isWeChat : '-');
  log(!!env && env.recommendedChannel === 'cloud', '推荐通道 = cloud', env ? env.recommendedChannel : '-');
  log(!!env && env.shouldSkipLocalWasm === true, '应跳过本地 WASM', env ? String(env.shouldSkipLocalWasm) : '-');

  // ── ② 熔断：绝不能去拉 .onnx / .wasm 模型 ──
  // 注意：模型是在 Worker 里 fetch 的，不进页面的 resource timing，
  // 所以这里用「模型有没有就绪」来判定熔断，而不是看网络请求。
  const st0 = window.TreeholeAI ? window.TreeholeAI.getStatus() : null;
  log(!!st0 && st0.host === false, '大模型没有就绪（没在微信里硬塞 76MB）', st0 ? ('host=' + st0.host) : '-');
  log(!!st0 && st0.cohost === false, '小模型没有就绪（没在微信里硬塞 27MB）', st0 ? ('cohost=' + st0.cohost) : '-');
  log(!!st0 && st0.status !== 'loading', '没有进入模型加载状态', st0 ? st0.status : '-');

  // ── ③ AI 通道状态 ──
  const st = window.TreeholeAI ? window.TreeholeAI.getStatus() : null;
  log(!!st && st.channel === 'cloud', 'AI 通道标记为 cloud', st ? st.channel : '-');
  log(!!st && !!st.degraded && /微信|WeChat|内存/i.test(st.degraded), '降级原因写入诊断', st ? String(st.degraded) : '-');

  // ── ④ 云端调用接口存在且有 4 秒超时 ──
  log(!!B && typeof B.askCloudRadio === 'function', 'askCloudRadio 可用');
  log(!!B && /^https:\/\//.test(B.CLOUD_ENDPOINT), '云端地址已内置', B ? B.CLOUD_ENDPOINT : '-');

  // ── ⑤ 拆封遮罩 ──
  log(!!B && typeof B.showUnsealOverlay === 'function', 'showUnsealOverlay 可用');
  log(!!B && typeof B.setupWeChatAudioUnlock === 'function', 'setupWeChatAudioUnlock 可用');
  log(!!B && typeof B.unlockAudioContext === 'function', 'unlockAudioContext 可用');

  // ── ⑥ 两级情绪危机红线 ──
  const R = window.CRISIS_RESPONSES || {};
  log(!!R.highRisk && !!R.distress, '两级危机话术已就位');
  log(!!R.highRisk && /12356/.test(R.highRisk) && /110/.test(R.highRisk), 'highRisk 含援助热线与急救');
  log(!!window.CRISIS_KEYWORDS_HIGH && window.CRISIS_KEYWORDS_HIGH.test('我不想活了'), 'highRisk 命中自伤表达');
  log(!!window.CRISIS_KEYWORDS_HIGH && !window.CRISIS_KEYWORDS_HIGH.test('今天上班好累'), 'highRisk 不会误伤普通抱怨');
  log(!!window.CRISIS_KEYWORDS_DISTRESS && window.CRISIS_KEYWORDS_DISTRESS.test('我快撑不住了'), 'distress 命中重度沮丧');

  // ── ⑦ 向量选歌器 + 曲库数据源 ──
  log(!!window.VectorSelector, '向量选歌器已加载');
  log(Array.isArray(window.CATALOG) && window.CATALOG.length === 58, '曲库数据源 58 首',
      window.CATALOG ? window.CATALOG.length + ' 首' : '未加载');
  log(!!(window.CATALOG && window.CATALOG[0] && window.CATALOG[0].sender), '每首歌有固定点带人');
  log(!!(window.CATALOG && window.CATALOG[0] && window.CATALOG[0].valence !== undefined), '每首歌有情绪坐标');

  // ── ⑧ 端到端：发一条消息 → 云端真的回一句 ──
  {
    const input = document.getElementById('replyInput');
    const form = input ? input.closest('form') : null;
    if (!input || !form) {
      log(false, '云端端到端：能发消息', '找不到输入框');
    } else {
      input.value = '今天加班到现在，好累啊';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      // 等云端返回（最多 15 秒）
      let waited = 0, got = null;
      while (waited < 20000) {
        await sleep(400); waited += 400;
        const st = window.TreeholeAI ? window.TreeholeAI.getStatus() : null;
        if (st && st.cloudLatencyMs != null) { got = st; break; }
      }
      const st2 = window.TreeholeAI ? window.TreeholeAI.getStatus() : null;
      log(!!got, '云端请求完成（有耗时记录）', st2 ? ('latency=' + st2.cloudLatencyMs + 'ms reason=' + (st2.cloudReason || '-')) : '-');
      log(!!got && !got.cloudReason, '云端请求成功（没有降级原因）', st2 ? String(st2.cloudReason || '无') : '-');
      log(!!got && got.cloudLatencyMs > 0 && got.cloudLatencyMs < 9500, '云端延迟在超时窗口内',
          st2 ? st2.cloudLatencyMs + 'ms' : '-');
      // 阿喵（云端接力）：接力停顿 2.2~3.2s，**再加一次云端往返**（实测 2~5.5s）
      // → 最坏要等 10 秒开外。原来这里写死 sleep(6000)，
      //    云端稍微慢一点就被误判成「接力失败」（实测线上偶发）。
      //    改成轮询，别拿固定等待赌云端速度。
      let cohostBubble = [];
      for (let w = 0; w < 18; w++) {
        await sleep(700);
        cohostBubble = [...document.querySelectorAll('#messageList > *')]
          .map(e => (e.textContent || '').trim()).filter(t => t.indexOf('阿喵') >= 0);
        if (cohostBubble.length) break;
      }
      const bubbles = [...document.querySelectorAll('#messageList > *')].map(e => (e.textContent || '').trim());
      const last = bubbles[bubbles.length - 1] || '';
      log(bubbles.length > 0 && last.length > 0, '公屏出现了回复', (last || '').slice(0, 80));
      // 阿猫的回复要在场（不是只有标签）
      const hostBubble = bubbles.filter(b => b.indexOf('阿猫') >= 0);
      const body = hostBubble.length ? hostBubble[hostBubble.length - 1].replace(/主播[^\n]*/, '') : '';
      log(body.trim().length >= 4, '阿猫有实质回复内容', body.trim().slice(0, 70));
      // 阿喵（云端接力）
      log(cohostBubble.length > 0, '阿喵也接上了（云端接力）', (cohostBubble[cohostBubble.length - 1] || '').slice(0, 60));
    }
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n');
  document.body.appendChild(d);
})();
