// 用真实 Chrome（通过 CDP）跑音频测试
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// 每轮用独立的 profile 目录和端口 —— 固定端口会在上一轮 Chrome 没退干净时撞车，
// 导致「测试根本没跑起来」却看不出原因（0 PASS / 0 FAIL）。
const PROFILE = '/tmp/cdp-profile-radio-' + process.pid;
const PORT = 9400 + (process.pid % 400);

const target = process.argv[2];
const waitMs = Number(process.argv[3] || 6000);

fs.rmSync(PROFILE, { recursive: true, force: true });
const chrome = spawn(CHROME, [
  '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + PROFILE,
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  '--allow-file-access-from-files',
  '--window-size=1280,900',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let ws = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(target)}`, { method: 'PUT' });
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

  // 先给页面一次真实点击，满足 AudioContext / 用户手势的要求
  try {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 400, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 400, button: 'left', clickCount: 1 });
    console.log('[cdp] 已注入一次真实点击');
  } catch (e) { console.log('[cdp] 点击注入失败:', e.message); }

  // 可选：把本地测试脚本直接注入线上页面（无法改文件的场景）
  const injectFile = process.argv[4];
  if (injectFile) {
    const fs = require('fs');
    const code = fs.readFileSync(injectFile, 'utf8');
    await sleep(2500);
    const r = await send('Runtime.evaluate', {
      expression: code,
      awaitPromise: false,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      console.log('[debug] 注入异常:', JSON.stringify(r.exceptionDetails).slice(0, 300));
    }
  }

  // 等页面加载 + 测试脚本跑完
  await sleep(waitMs);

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
