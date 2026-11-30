// 用真实 Chrome（通过 CDP）跑音频测试
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// 每轮用独立的 profile 目录和端口 —— 固定端口会在上一轮 Chrome 没退干净时撞车，
// 导致「测试根本没跑起来」却看不出原因（0 PASS / 0 FAIL）。
const PROFILE = '/tmp/cdp-profile-radio-' + process.pid;
const net = require('net');
// 找一个真正空闲的端口 —— 固定端口 / 按 pid 取模都可能撞上别的残留 Chrome，
// 撞上了的话 CDP 会连到那个旧实例上（浏览器参数不一样，测出来的结论全是错的）。
function pickFreePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(pickFreePort()));
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

const target = process.argv[2];
const waitMs = Number(process.argv[3] || 6000);

fs.rmSync(PROFILE, { recursive: true, force: true });
let PORT = 0;
const chromePromise = (async () => {
  PORT = await pickFreePort();
  const chromeArgs = [
  '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + PROFILE,
  '--no-first-run',
  '--no-default-browser-check',
  // FM_NO_AUTOPLAY=1 → 模拟移动端默认策略（拦截无手势的音频启动）
  ...(process.env.FM_NO_AUTOPLAY === '1' ? [] : ['--autoplay-policy=no-user-gesture-required']),
  '--allow-file-access-from-files',
  // FM_WINDOW=390,844 → 模拟手机视口（Chrome 对小视口用更严的自动播放策略，
  // 这样才能复现移动端「音频被拦」的真实场景）
  '--window-size=' + (process.env.FM_WINDOW || '1280,900'),
  'about:blank',
  ];
  if (process.env.CDP_DEBUG) console.log('[cdp] chrome args:', JSON.stringify(chromeArgs));
  return spawn(CHROME, chromeArgs, { stdio: 'ignore' });
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const chrome = await chromePromise;
  let ws = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
      const info = await r.json();
      ws = info.webSocketDebuggerUrl;
      break;
    } catch (e) { /* 还没起来 */ }
  }
  if (!ws) { console.log('!! Chrome 没起来'); chrome.kill(); process.exit(1); }

  const sock = new WebSocket(ws);
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    sock.send(JSON.stringify({ id: i, method, params: params || {} }));
  });

  const logs = [];
  sock.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push('[' + m.params.type + '] ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 240));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('[EXC] ' + String(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || '').slice(0, 300));
    }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  globalThis.__cdpLogs = logs;

  await new Promise((r) => sock.addEventListener('open', r));
  await send('Runtime.enable');
  await send('Page.enable');

  // FM_UA=... → 伪装 User-Agent（用来测微信内置浏览器分支）
  // ⚠️ 必须在导航之前设：页面脚本如果先跑起来，读到的还是旧 UA，
  //    熔断判断就会失效（这正是之前「通道=main 而不是 cloud」的原因）
  if (process.env.FM_UA) {
    try {
      await send('Emulation.setUserAgentOverride', { userAgent: process.env.FM_UA });
      console.log('[cdp] 已伪装 UA:', process.env.FM_UA.slice(0, 60));
    } catch (e) { console.log('[cdp] UA 伪装失败:', e.message); }
  }
  // 注入测试脚本（必须在导航之前 —— document-start 注入才有效）
  const injectFile = process.argv[4];
  let injected = false;
  if (injectFile) {
    const fs = require('fs');
    const code = fs.readFileSync(injectFile, 'utf8');
    if (process.env.FM_INJECT_EARLY === '1') {
      // document-start 注入：不会产生 user activation，能真实复现「音频被拦」
      await send('Page.addScriptToEvaluateOnNewDocument', { source: code });
      console.log('[cdp] 已在 document-start 注入测试脚本');
      injected = true;
    }
  }

  // 再导航到目标
  try {
    await send('Page.navigate', { url: target });
    console.log('[cdp] 已导航:', target);
  } catch (e) { console.log('[cdp] 导航失败:', e.message); }
  await sleep(1200);

  // ⚠️ UA override 偶尔会没落到页面上（实测偶发，表现为
  //    「识别为微信内置浏览器」false → 熔断逻辑整条走错分支）。
  //    这里自己核对一次：不对就重设一遍，重设后立刻生效，不用重新加载。
  if (process.env.FM_UA) {
    const want = process.env.FM_UA;
    for (let i = 0; i < 3; i++) {
      const r = await send('Runtime.evaluate', {
        expression: 'String(navigator.userAgent || "")',
        returnByValue: true
      });
      const got = (r.result && r.result.value) || '';
      if (got === want) { if (i) console.log('[cdp] UA 重设后生效'); break; }
      await send('Emulation.setUserAgentOverride', { userAgent: want });
      console.log('[cdp] UA 未生效，重设第 ' + (i + 1) + ' 次｜当前=' + got.slice(0, 40));
      await sleep(300);
    }
  }

  if (injectFile && !injected) {
    const fs = require('fs');
    const code = fs.readFileSync(injectFile, 'utf8');
    const r = await send('Runtime.evaluate', {
      expression: code,
      awaitPromise: false,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      console.log('[debug] 注入异常:', JSON.stringify(r.exceptionDetails).slice(0, 300));
    }
  }

  // 先给页面一次真实点击，满足 AudioContext / 用户手势的要求
  // FM_NO_INITIAL_CLICK=1 → 跳过（否则 sticky activation 会让 AudioContext 直接跑起来，
  // 移动端「自动播放被拦截」的场景就复现不出来了）
  if (process.env.FM_NO_INITIAL_CLICK === '1') {
    console.log('[cdp] 跳过开局点击（模拟移动端未交互）');
  } else try {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 400, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 400, button: 'left', clickCount: 1 });
    console.log('[cdp] 已注入一次真实点击');
  } catch (e) { console.log('[cdp] 点击注入失败:', e.message); }


  // 指定时刻做一次「真实轻触」（userGesture:true）：用来解锁被拦的音频
  const tapAt = Number(process.env.FM_USER_TAP_AT || 0);
  if (tapAt > 0) {
    const wait1 = Math.min(waitMs, tapAt);
    await sleep(wait1);
    const r = await send('Runtime.evaluate', {
      expression: `(()=>{
        const u=document.getElementById('fm1982-unseal-overlay');
        if(u){ const b=u.querySelector('button'); if(b){ b.click(); return 'unsealed'; } }
        const g=document.getElementById('audioGateOverlay');
        const t=(g&&g.style.display!=='none')?g:document;
        t.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
        return 'tapped'; })()`,
      userGesture: true, returnByValue: true,
    });
    console.log('[cdp] 已做一次带用户手势的轻触:', r.result && r.result.value);
    await sleep(Math.max(0, waitMs - wait1));
  } else {
    await sleep(waitMs);
  }

  const r = await send('Runtime.evaluate', {
    expression: `(document.getElementById('TESTOUT')||{}).textContent || '(没有 TESTOUT)'`,
    returnByValue: true,
  });
  if (process.env.CDP_DEBUG) {
    console.log('[debug] target:', JSON.stringify(ws));
    console.log('[debug] evaluate raw:', JSON.stringify(r));
    const u = await send('Runtime.evaluate', { expression: 'location.href + " || ready=" + document.readyState', returnByValue: true });
    console.log('[debug] page:', JSON.stringify(u));
  }
  console.log(r.result && r.result.value);
  const clog = globalThis.__cdpLogs || [];
  console.log('\n--- 页面控制台 (' + clog.length + ' 条) ---');
  console.log(clog.slice(-30).join('\n'));

  const err = await send('Runtime.evaluate', {
    expression: `(window.__ERRORS__||[]).join('\\n') || '(无页面错误)'`,
    returnByValue: true,
  });
  console.log('\n--- 页面错误 ---');
  console.log(err.result && err.result.value);

  sock.close();
  chrome.kill();
  process.exit(0);
})();
