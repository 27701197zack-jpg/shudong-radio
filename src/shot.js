// 真实 Chrome 截图
const { spawn } = require('child_process');
const fs = require('fs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE = '/tmp/cdp-profile-shot';
const PORT = 9334;
const target = process.argv[2];
const out = process.argv[3] || '/tmp/shot.png';
const waitMs = Number(process.argv[4] || 5000);
const clipJs = process.argv[5] || 'null';
const postDelay = Number(process.argv[6] || 1200);

fs.rmSync(PROFILE, { recursive: true, force: true });
const chrome = spawn(CHROME, [
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE,
  '--no-first-run', '--no-default-browser-check', '--allow-file-access-from-files',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=' + (process.env.FM_WINDOW || '1200,1600'), 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let ws = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(target)}`, { method: 'PUT' });
      ws = (await r.json()).webSocketDebuggerUrl; break;
    } catch (e) {}
  }
  const sock = new WebSocket(ws);
  let id = 0; const pending = new Map();
  const send = (method, params) => new Promise((res) => {
    const i = ++id; pending.set(i, res);
    sock.send(JSON.stringify({ id: i, method, params: params || {} }));
  });
  sock.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  await new Promise((r) => sock.addEventListener('open', r));
  await send('Runtime.enable');
  await send('Page.enable');
  if (process.env.FM_UA) {
    try { await send('Emulation.setUserAgentOverride', { userAgent: process.env.FM_UA }); } catch (e) {}
  }
  await sleep(waitMs);
  if (clipJs !== 'null') { await send('Runtime.evaluate', { expression: clipJs }); await sleep(postDelay); }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('saved ' + out + ' (' + fs.statSync(out).size + ' bytes)');
  sock.close(); chrome.kill(); process.exit(0);
})();
