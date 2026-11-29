/**
 * FM 19.82 · 树洞电台 —— 漂流磁带 + 深夜磁带纪念卡
 *
 * 纯静态，无后端：
 *   1. 「送出这盘漂流磁带」→ 弹窗里写句悄悄话（≤30 字）+ 可选署名
 *      → 生成 #tape=034&note=<b64>&from=<b64> 链接，一键复制
 *   2. 收到链接的人打开 → 自动执行翻带演出装入那盘带子并播放，
 *      公屏由阿猫念出留言
 *   3. 「存成纪念卡」→ Canvas 纯前端画一张 720×1080 复古像素卡带 PNG 下载
 *
 * 文案与规格全部来自 src/phase3-config.json（Gemini 产出）
 */
(function (root) {
  const CFG = (typeof PHASE3_CONFIG !== 'undefined') ? PHASE3_CONFIG : {
    anonymousSenders: ['一位深夜老伙计'],
    driftBroadcast: { withNote: '「{from}」托播音室给你点了这盘磁带，留了句话：“{note}”',
                      withoutNote: '「{from}」托播音室给你点了这盘磁带，话没多说，让你先听前奏。' },
    driftModalCopy: { title: '📼 送出这盘漂流磁带', notePlaceholder: '写句悄悄话，或留空直接送出（≤30字）',
                      fromPlaceholder: '你的署名（选填，不填则随机匿名）', copyBtn: '复制漂流链接',
                      copiedTip: '链接已复制，发给想念的人吧', cardBtn: '存成纪念卡' },
    souvenirCard: { width: 720, height: 1080, bgColor: '#110e1d', accentColor: '#ffae52',
                    headerLeft: 'FM 19.82 · 树洞电台', headerRight: 'SIDE A · #{no}',
                    defaultQuoteFallback: '这盘带子转得很慢，今晚先把心事放这儿。',
                    selfSign: '—— 主播阿猫 · 深夜播音室', footerTag: '致 80 后的夜',
                    footerUrl: '27701197zack-jpg.github.io/shudong-radio' }
  };

  // ---------- Base64(UTF-8) ----------
  function b64encode(str) {
    try {
      const bytes = new TextEncoder().encode(String(str || ''));
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (e) { return ''; }
  }

  function b64decode(str) {
    try {
      let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4) s += '=';
      const bin = atob(s);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (e) { return ''; }
  }

  // ---------- Hash 解析 ----------
  function parseHash(hash) {
    const h = String(hash || (root.location && root.location.hash) || '').replace(/^#/, '');
    if (!h) return null;
    const out = {};
    h.split('&').forEach((kv) => {
      if (!kv) return;
      const i = kv.indexOf('=');
      const k = i < 0 ? kv : kv.slice(0, i);
      const v = i < 0 ? '' : kv.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    });
    if (!out.tape) return null;
    out.noteText = out.note ? b64decode(out.note) : '';
    out.fromText = out.from ? b64decode(out.from) : '';
    return out;
  }

  function buildLink(tape, note, from) {
    const base = (root.location && root.location.href || '').split('#')[0];
    let h = 'tape=' + encodeURIComponent(tape.no);
    if (note) h += '&note=' + encodeURIComponent(b64encode(note));
    if (from) h += '&from=' + encodeURIComponent(b64encode(from));
    return base + '#' + h;
  }

  function randomSender() {
    const arr = CFG.anonymousSenders || [];
    if (!arr.length) return '一位深夜老伙计';
    return arr[Math.floor(Math.random() * arr.length)];
  }

  /** dataURL → Blob（用来预缓存 PNG，按钮点击时就不用再异步渲染，能保住用户手势） */
  function dataUrlToBlob(dataUrl) {
    return new Promise((resolve, reject) => {
      try {
        const parts = String(dataUrl || '').split(',');
        const mime = (parts[0].match(/:(.*?);/) || [, 'image/png'])[1];
        const bin = atob(parts[1]);
        const buf = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
        resolve(new Blob([buf], { type: mime || 'image/png' }));
      } catch (e) { reject(e); }
    });
  }

  /** 浏览器是否支持把文件分享出去（部分内置浏览器不支持） */
  function canShareFiles(blob) {
    try {
      if (!navigator.share || !navigator.canShare || typeof File === 'undefined' || !blob) return false;
      const f = new File([blob], 'fm1982-tape.png', { type: 'image/png' });
      return navigator.canShare({ files: [f] });
    } catch (e) { return false; }
  }

  // ---------- 弹窗 ----------
  function currentTape() {
    const st = (typeof state !== 'undefined') ? state : null;
    return st ? st.selectedTape : null;
  }

  function openShareModal(tape) {
    const t = tape || currentTape();
    if (!t) return;
    const C = CFG.driftModalCopy;

    const old = document.getElementById('shareModal');
    if (old) old.remove();

    const wrap = document.createElement('div');
    wrap.id = 'shareModal';
    wrap.className = 'fixed inset-0 z-[900] flex items-center justify-center px-4';
    wrap.style.backgroundColor = 'rgba(4,6,12,.78)';
    wrap.innerHTML = `
      <div class="pixel-panel w-full max-w-[420px] p-4 rounded-lg" style="background-color:var(--bg-bubble-bot);">
        <div class="font-vt text-sm tracking-wider mb-3" style="color:var(--accent-amber);">${C.title}</div>
        <div class="text-xs mb-3" style="color:var(--text-sub);">
          当前磁带 <span style="color:var(--accent-amber);">#${t.no}</span>
          ${t.title ? '《' + escapeHtml(t.title) + '》' : ''}
        </div>
        <textarea id="shareNote" maxlength="30" rows="2" placeholder="${C.notePlaceholder}"
          class="w-full px-2 py-1.5 text-xs mb-2" style="background-color:#12151f;color:#e8e8f0;border:1px solid rgba(255,255,255,.12);border-radius:4px;"></textarea>
        <input id="shareFrom" maxlength="10" placeholder="${C.fromPlaceholder}"
          class="w-full px-2 py-1.5 text-xs mb-3" style="background-color:#12151f;color:#e8e8f0;border:1px solid rgba(255,255,255,.12);border-radius:4px;"/>
        <div class="flex gap-2">
          <button type="button" id="shareCopyBtn"
            class="pixel-btn flex-1 px-2 py-1.5 text-xs cursor-pointer"
            style="background-color:var(--accent-amber);color:#1d140c;">${C.copyBtn}</button>
          <button type="button" id="shareCardBtn"
            class="pixel-btn flex-1 px-2 py-1.5 text-xs cursor-pointer"
            style="background-color:var(--bg-walkman-face);color:var(--accent-mint);">${C.cardBtn}</button>
        </div>
        <div id="shareTip" class="text-[11px] mt-2 text-center" style="color:var(--accent-mint);min-height:14px;"></div>
        <button type="button" id="shareCloseBtn"
          class="w-full mt-2 px-2 py-1 text-[11px] cursor-pointer" style="color:var(--text-sub);">收起 ✕</button>
      </div>`;
    document.body.appendChild(wrap);

    const noteEl = wrap.querySelector('#shareNote');
    const fromEl = wrap.querySelector('#shareFrom');
    const tipEl = wrap.querySelector('#shareTip');

    const close = () => { const m = document.getElementById('shareModal'); if (m) m.remove(); };
    wrap.querySelector('#shareCloseBtn').addEventListener('click', close);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });

    wrap.querySelector('#shareCopyBtn').addEventListener('click', async () => {
      const note = (noteEl.value || '').trim().slice(0, 30);
      const from = (fromEl.value || '').trim().slice(0, 10) || randomSender();
      const link = buildLink(t, note, from);
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(link);
          ok = true;
        }
      } catch (e) { ok = false; }
      if (!ok) {
        // 降级：用临时 textarea + execCommand
        try {
          const ta = document.createElement('textarea');
          ta.value = link;
          ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch (e) { ok = false; }
      }
      tipEl.textContent = ok ? C.copiedTip : ('复制失败，请手动复制：' + link);
      if (!ok) tipEl.style.color = '#ffae52';
    });

    // 预览容器：一开始就建好，出图时只改内容
    const stage = document.createElement('div');
    stage.id = 'sharePreview';
    stage.style.cssText = 'width:100%;margin-top:8px;border:1px solid rgba(255,255,255,.14);border-radius:4px;overflow:hidden;display:none;';
    tipEl.parentNode.insertBefore(stage, tipEl.nextSibling);

    // 出图后才有意义的按钮：下载并复制 / 发给朋友
    const actRow = document.createElement('div');
    actRow.id = 'shareActions';
    actRow.className = 'flex gap-2 mt-2';
    actRow.style.display = 'none';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = '下载并复制图片';
    copyBtn.className = 'pixel-btn flex-1 px-2 py-1.5 text-xs cursor-pointer';
    copyBtn.style.cssText = 'background-color:var(--bg-walkman-face);color:var(--accent-amber);';
    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.textContent = '发给朋友';
    shareBtn.className = 'pixel-btn flex-1 px-2 py-1.5 text-xs cursor-pointer';
    shareBtn.style.cssText = 'background-color:var(--bg-walkman-face);color:var(--accent-mint);';
    shareBtn.style.display = 'none';
    actRow.appendChild(copyBtn); actRow.appendChild(shareBtn);
    tipEl.parentNode.insertBefore(actRow, stage.nextSibling);

    // 预缓存的 PNG Blob
    let cachedBlob = null;

    copyBtn.addEventListener('click', async () => {
      if (!cachedBlob) { tipEl.textContent = '还没出图，先点「存成纪念卡」。'; return; }
      // 下载
      try {
        const url = URL.createObjectURL(cachedBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'fm1982-tape-' + t.no + '.png';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      } catch (e) { /* 下载失败不阻塞复制 */ }
      // 复制到剪贴板（图片剪贴板很多浏览器不支持，失败就降级提示）
      try {
        if (navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': cachedBlob })]);
          tipEl.textContent = '已下载并复制，去微信直接粘贴';
          return;
        }
      } catch (e) { /* 微信内置浏览器等不支持图片剪贴板 */ }
      tipEl.textContent = '已保存，或长按上方图片转发';
    });

    shareBtn.addEventListener('click', async () => {
      if (!cachedBlob) { tipEl.textContent = '还没出图，先点「存成纪念卡」。'; return; }
      try {
        const file = new File([cachedBlob], 'fm1982-tape-' + t.no + '.png', { type: 'image/png' });
        await navigator.share({ files: [file], title: 'FM 19.82 · 树洞电台' });
      } catch (e) { /* 用户取消分享 */ }
    });

    wrap.querySelector('#shareCardBtn').addEventListener('click', async () => {
      const note = (noteEl.value || '').trim().slice(0, 30);
      const from = (fromEl.value || '').trim().slice(0, 10) || randomSender();
      tipEl.textContent = '正在生成纪念卡…';

      // ① 优先用内联 SVG：0ms 出图，绝不白屏，也不依赖任何字体加载
      let svgUrl = '';
      if (window.SouvenirCard && typeof window.SouvenirCard.buildSouvenirSvg === 'function') {
        try {
          const svg = window.SouvenirCard.buildSouvenirSvg({
            no: t.no, clue: t.clue, bubble: t.bubble, note: note, from: from
          });
          stage.style.display = 'block';
          stage.innerHTML = svg.replace('<svg ', '<svg style="width:100%;height:auto;display:block;" ');
          tipEl.textContent = '纪念卡已出图，正在准备 PNG…';
          svgUrl = 'ok';
        } catch (e) { console.warn('[FM 19.82] SVG 纪念卡失败', e); }
      }

      // ② 后台把 SVG 转成 PNG，手机/微信里可长按保存
      if (svgUrl && window.SouvenirCard.svgToPngDataUrl) {
        try {
          const svg = window.SouvenirCard.buildSouvenirSvg({
            no: t.no, clue: t.clue, bubble: t.bubble, note: note, from: from
          });
          const pngUrl = await window.SouvenirCard.svgToPngDataUrl(svg);
          stage.innerHTML = '<img id="sharePreviewImg" src="' + pngUrl +
            '" alt="FM 19.82 纪念卡" style="width:100%;height:auto;display:block;"/>';
          Share._lastCardUrl = pngUrl;
          // 预缓存 PNG Blob：按钮点击时就不用再异步渲染，能保住用户手势授权
          try { cachedBlob = await dataUrlToBlob(pngUrl); } catch (e) { cachedBlob = null; }
          actRow.style.display = 'flex';
          if (canShareFiles(cachedBlob)) shareBtn.style.display = '';
          // 顺带触发一次下载（桌面端）
          try {
            const a = document.createElement('a');
            a.href = pngUrl;
            a.download = 'fm1982-tape-' + t.no + '.png';
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
          } catch (e) {}
          tipEl.textContent = '纪念卡已生成 · 手机上可长按图片保存';
          return;
        } catch (e) { console.warn('[FM 19.82] SVG→PNG 失败，回退 Canvas', e); }
      }

      // ③ 兜底：Canvas 版本
      const url = await exportCard(t, note, from);
      if (!url) { tipEl.textContent = '纪念卡生成失败，换个浏览器再试试。'; return; }
      stage.style.display = 'block';
      stage.innerHTML = '<img id="sharePreviewImg" src="' + url +
        '" alt="FM 19.82 纪念卡" style="width:100%;height:auto;display:block;"/>';
      try { cachedBlob = await dataUrlToBlob(url); } catch (e) { cachedBlob = null; }
      actRow.style.display = 'flex';
      if (canShareFiles(cachedBlob)) shareBtn.style.display = '';
      tipEl.textContent = '纪念卡已生成 · 手机上可长按图片保存';
    });

    try { noteEl.focus(); } catch (e) {}
  }

  /**
   * 字体等待：最多等 maxMs 毫秒就放弃，用系统字体直接画。
   * 国内网络连不上 Google Fonts 时 document.fonts.ready 会一直不 resolve，
   * 直接 await 它会把整张卡卡死 —— 所以必须有硬上限。
   */
  function waitFonts(maxMs) {
    const max = maxMs || 500;
    return new Promise((resolve) => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      setTimeout(fin, max);                      // 硬上限：到点就走
      try {
        if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
          document.fonts.ready.then(fin, fin);
        } else fin();
      } catch (e) { fin(); }
    });
  }

  // ---------- 纪念卡 Canvas ----------
  function wrapText(ctx, text, x, y, maxW, lh) {
    const chars = String(text || '').split('');
    let line = '';
    let yy = y;
    for (const ch of chars) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, yy);
        line = ch; yy += lh;
      } else line = test;
    }
    if (line) { ctx.fillText(line, x, yy); yy += lh; }
    return yy;
  }

  /** 画一个像素盒式磁带（与页面同款造型） */
  function drawCassette(ctx, t, W, H, top) {
    const cw = 460, ch = 268;
    const x = Math.round((W - cw) / 2);
    const y = top;
    // 机身
    ctx.fillStyle = '#2b314a';
    ctx.fillRect(x, y, cw, ch);
    ctx.strokeStyle = '#090b12';
    ctx.lineWidth = 6;
    ctx.strokeRect(x + 3, y + 3, cw - 6, ch - 6);
    // 贴纸
    ctx.fillStyle = '#f6e7cb';
    ctx.fillRect(x + 26, y + 34, cw - 52, 74);
    ctx.fillStyle = '#241b15';
    ctx.font = 'bold 26px "PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('SIDE A', x + 40, y + 44);
    ctx.font = 'bold 22px ui-monospace,Menlo,monospace';
    ctx.fillStyle = '#5a4632';
    ctx.textAlign = 'right';
    ctx.fillText('#' + t.no, x + cw - 40, y + 50);
    ctx.textAlign = 'left';
    // 标签大字（裁剪在贴纸内，最多两行，超出加省略号）
    // 贴纸下半部分的线索文字（首行已画了 SIDE A / 编号）
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 26, y + 74, cw - 52, 34);
    ctx.clip();
    ctx.font = 'bold 22px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillStyle = '#241b15';
    const stickerText = String(t.clue || t.bubble || '');
    const shown = stickerText.length > 26 ? stickerText.slice(0, 25) + '…' : stickerText;
    wrapText(ctx, shown, x + 40, y + 78, cw - 80, 26);
    ctx.restore();
    // 双卷轴
    const reelY = y + 140, reelR = 40;
    [x + 130, x + cw - 130].forEach((rx) => {
      ctx.fillStyle = '#12151f';
      ctx.beginPath(); ctx.arc(rx, reelY, reelR, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f7d098';
      ctx.beginPath(); ctx.arc(rx, reelY, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2b2129';
      ctx.fillRect(rx - 3, reelY - 26, 6, 52);
      ctx.fillRect(rx - 26, reelY - 3, 52, 6);
    });
    // 带窗
    ctx.fillStyle = '#12151f';
    ctx.fillRect(x + 190, reelY - 26, cw - 380, 52);
    ctx.fillStyle = '#3a261d';
    ctx.fillRect(x + 200, reelY - 14, cw - 400, 28);
    // 底部磁头
    ctx.fillStyle = '#1a1d28';
    ctx.fillRect(x + 60, y + 222, cw - 120, 26);
    ctx.fillStyle = '#8d99ae';
    ctx.fillRect(x + 120, y + 230, 54, 10);
    ctx.fillRect(x + cw - 174, y + 230, 54, 10);
  }

  async function exportCard(tape, note, from) {
    // 等字体，但最多 500ms：连不上 Google Fonts 也不能把卡片卡死
    await waitFonts(500);
    const S = CFG.souvenirCard;
    const W = S.width, H = S.height;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');

    // 底
    ctx.fillStyle = S.bgColor;
    ctx.fillRect(0, 0, W, H);

    // 顶栏
    ctx.textBaseline = 'top';
    ctx.fillStyle = S.accentColor;
    ctx.font = 'bold 24px ui-monospace,Menlo,monospace';
    ctx.fillText(S.headerLeft, 42, 40);
    ctx.textAlign = 'right';
    ctx.font = '20px ui-monospace,Menlo,monospace';
    ctx.fillStyle = 'rgba(255,174,82,.72)';
    ctx.fillText(S.headerRight.replace('{no}', tape.no), W - 42, 44);
    ctx.textAlign = 'left';

    // 像素磁带
    drawCassette(ctx, tape, W, H, 110);

    // 留言大字
    const quote = (note && note.trim()) || tape.bubble || tape.clue || S.defaultQuoteFallback;
    ctx.fillStyle = '#f2efe6';
    ctx.font = 'bold 38px "PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
    const endY = wrapText(ctx, quote, 42, 452, W - 84, 52);

    // 署名
    ctx.font = '24px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillStyle = 'rgba(232,232,240,.62)';
    ctx.fillText('「' + from + '」', 42, endY + 12);

    // 自签
    ctx.fillStyle = 'rgba(255,174,82,.62)';
    ctx.font = '22px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(S.selfSign, 42, endY + 52);

    // 底部
    const d = new Date();
    const dateStr = d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
    ctx.fillStyle = 'rgba(255,255,255,.34)';
    ctx.font = '19px ui-monospace,Menlo,monospace';
    ctx.fillText(S.footerTag + '　' + dateStr, 42, H - 74);
    ctx.fillText('https://' + S.footerUrl, 42, H - 44);

    // 35mm 暗房颗粒噪点（极淡）
    // 用 96×96 的噪点贴片平铺，而不是逐像素改 310 万个像素 ——
    // 后者在移动端要跑好几秒，看起来就像「渲染不出来」。
    try {
      const NS = 96;
      const tile = document.createElement('canvas');
      tile.width = NS; tile.height = NS;
      const tc = tile.getContext('2d');
      const id = tc.createImageData(NS, NS);
      for (let i = 0; i < id.data.length; i += 4) {
        const v = 128 + (Math.random() - 0.5) * 26;
        id.data[i] = v; id.data[i + 1] = v; id.data[i + 2] = v; id.data[i + 3] = 255;
      }
      tc.putImageData(id, 0, 0);
      const pat = ctx.createPattern(tile, 'repeat');
      if (pat) {
        ctx.save();
        ctx.globalAlpha = 0.05;
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    } catch (e) { /* 不支持就跳过噪点，不影响出图 */ }

    // 微暗角
    try {
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.78);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,.42)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } catch (e) {}

    // 出图
    let url = '';
    try {
      url = c.toDataURL('image/png');
    } catch (e) {
      console.warn('[FM 19.82] 纪念卡导出失败', e);
      return '';
    }
    Share._lastCardUrl = url;

    // 触发下载。iOS Safari 不认 a.download —— 那边的兜底是弹窗里的预览图，
    // 用户长按图片即可保存。
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fm1982-tape-' + tape.no + '.png';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) { /* 下载失败不影响预览图 */ }

    return url;
  }

  // ---------- 收到漂流链接：自动装带 + 念白 ----------
  function handleHash() {
    const p = parseHash();
    if (!p) return false;
    const lib = (typeof TAPE_LIBRARY !== 'undefined') ? TAPE_LIBRARY : [];
    const tape = lib.find((t) => t.no === p.tape);
    if (!tape) return false;

    const from = p.fromText || randomSender();
    const B = CFG.driftBroadcast;
    const line = p.noteText
      ? B.withNote.replace('{from}', from).replace('{note}', p.noteText)
      : B.withoutNote.replace('{from}', from);

    // 自动执行翻带演出装入并播放
    setTimeout(() => {
      if (root.Studio && root.Studio.performSwap) {
        root.Studio.performSwap(tape);
      } else {
        const st = (typeof state !== 'undefined') ? state : null;
        if (st) { st.selectedTape = tape; if (typeof insertAndPlaySelectedTape === 'function') insertAndPlaySelectedTape(); }
      }
      // 阿猫念白
      setTimeout(() => {
        if (typeof appendHostMessage === 'function') appendHostMessage(line, false);
      }, 1400);
    }, 900);
    return true;
  }

  root.Share = {
    openShareModal,
    exportCard,
    parseHash,
    buildLink,
    handleHash,
    b64encode,
    b64decode,
    randomSender,
    CFG,
    _lastCardUrl: ''
  };
})(window);
