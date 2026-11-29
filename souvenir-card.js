// =========================================================================
// FM 19.82 · 树洞电台 — 纯本地 720×1080 内联 SVG 纪念卡 + 像素风动态二维码
// 特性：
//   1. 100% 离线纯本地（零外网字体阻塞、零第三方 QR API、零 Canvas 跨域）
//   2. 16-bit 像素风二维码贴纸（复刻 .pixel-panel，置顶于暗角之上，微信秒扫）
//   3. 预缓存 PNG Blob：支持「下载并复制图片」与手机端「原生系统分享」
// 依赖：本地 qrcode.min.js (qrcode-generator@1.4.4, window.qrcode)
// =========================================================================
(function (root) {
  'use strict';

  const CARD_W = 720;
  const CARD_H = 1080;
  const BASE_URL = 'https://27701197zack-jpg.github.io/shudong-radio/';
  const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace';
  const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';

  // 当前预览态缓存（保证点击复制/分享时同步拿到 Blob，不丢失浏览器手势授权）
  let cachedState = {
    no: '001',
    svg: '',
    pngDataUrl: '',
    pngBlob: null
  };

  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // 按视觉宽度折行（中文计 1 格，ASCII 计 0.55 格），超出行数末尾加省略号
  function wrapText(text, maxUnits, maxLines) {
    const clean = String(text || '').replace(/\r?\n/g, ' ').trim();
    if (!clean) return [];
    const lines = [];
    let cur = '';
    let units = 0;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const w = /[\u0000-\u00ff]/.test(ch) ? 0.55 : 1;
      if (units + w > maxUnits && cur) {
        lines.push(cur);
        if (lines.length === maxLines) {
          if (i < clean.length) {
            lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
          }
          return lines;
        }
        cur = ch;
        units = w;
      } else {
        cur += ch;
        units += w;
      }
    }
    if (cur && lines.length < maxLines) {
      lines.push(cur);
    }
    return lines;
  }

  function truncateChars(text, maxLen) {
    const s = String(text || '').trim();
    if (!s) return '';
    return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
  }

  function formatDate(d) {
    const dt = d instanceof Date ? d : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }

  // 确定性 35mm 暗房颗粒点阵（预览与 PNG 导出完全一致）
  function buildGrainLayer() {
    const dots = [];
    let seed = 1982;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 220; i++) {
      const x = Math.round(rand() * CARD_W);
      const y = Math.round(rand() * CARD_H);
      const r = rand() > 0.7 ? 1.5 : 1;
      const op = (0.02 + rand() * 0.045).toFixed(3);
      dots.push(`<rect x="${x}" y="${y}" width="${r}" height="${r}" fill="#ffffff" opacity="${op}"/>`);
    }
    return dots.join('');
  }

  // 16-bit 复古像素风二维码贴纸（使用本地 window.qrcode，M 级容错）
  function buildPixelQrSvg(url, boxX, boxY, boxSize) {
    if (typeof root.qrcode !== 'function') return '';
    let qr;
    try {
      qr = root.qrcode(0, 'M');
      qr.addData(url, 'Byte');
      qr.make();
    } catch (e) {
      return '';
    }

    const count = qr.getModuleCount();
    // ISO/IEC 18004 要求二维码四周留 4 个模块宽的「静默区」。
    // 原实现用固定 12px，版本 4（33 模块）时只有 3.5 模块 —— 低于规范，
    // 个别扫描器（尤其是截图后再压缩过的）会拒识。这里改成按模块数保底。
    const QUIET = 4;
    let cell = Math.max(2, Math.floor((boxSize - 8) / count));
    while (cell > 2 && cell * (count + QUIET * 2) > boxSize - 4) cell--;
    const qrPx = cell * count;
    const offsetX = boxX + Math.floor((boxSize - qrPx) / 2);
    const offsetY = boxY + Math.floor((boxSize - qrPx) / 2);

    // 三个角 7×7 定位框中心 3×3 实心眼用深琥珀棕呼应磁带卷轴
    function isFinderEye(r, c) {
      const topLeft = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const topRight = r >= 2 && r <= 4 && c >= count - 5 && c <= count - 3;
      const bottomLeft = r >= count - 5 && r <= count - 3 && c >= 2 && c <= 4;
      return topLeft || topRight || bottomLeft;
    }

    const rects = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          const fill = isFinderEye(r, c) ? '#8c4a12' : '#110e1d';
          rects.push(
            `<rect x="${offsetX + c * cell}" y="${offsetY + r * cell}" width="${cell}" height="${cell}" fill="${fill}"/>`
          );
        }
      }
    }

    const safeUrl = escapeXml(url);
    return `
  <g id="souvenirQr" data-url="${safeUrl}" shape-rendering="crispEdges">
    <rect x="${boxX + 4}" y="${boxY + 4}" width="${boxSize}" height="${boxSize}" fill="#08070d"/>
    <rect x="${boxX}" y="${boxY}" width="${boxSize}" height="${boxSize}" fill="#f6e7cb" stroke="#08070d" stroke-width="2"/>
    <rect x="${boxX + 2}" y="${boxY + 2}" width="${boxSize - 4}" height="4" fill="#ffae52"/>
    <rect x="${boxX + 5}" y="${boxY + 8}" width="2" height="2" fill="#8c7a62"/>
    <rect x="${boxX + boxSize - 7}" y="${boxY + 8}" width="2" height="2" fill="#8c7a62"/>
    <rect x="${boxX + 5}" y="${boxY + boxSize - 7}" width="2" height="2" fill="#8c7a62"/>
    <rect x="${boxX + boxSize - 7}" y="${boxY + boxSize - 7}" width="2" height="2" fill="#8c7a62"/>
    ${rects.join('')}
  </g>`.trim();
  }

  /**
   * 1. 构建 720×1080 内联 SVG 字符串
   * @param {Object} opts
   * @param {string} opts.no          磁带编号，如 "034"
   * @param {string} opts.clue        磁带贴纸线索（不剧透歌名）
   * @param {string} [opts.note]      听众悄悄话（留空则渲染 bubble）
   * @param {string} [opts.bubble]    磁带默认气泡文案
   * @param {string} [opts.from]      听众署名（仅 note 非空时生效）
   * @param {string} [opts.topicTitle] 当晚今日主题短标题（可选）
   * @param {string} [opts.baseUrl]   电台根地址，默认 BASE_URL
   * @param {string} [opts.stickerBg] 贴纸背景色，默认 "#f6e7cb"
   * @param {string} [opts.stickerTx] 贴纸文字色，默认 "#241b15"
   * @param {Date}   [opts.date]      日期对象
   */
  function buildSouvenirSvg(opts) {
    const o = opts || {};
    const no = String(o.no || '001').padStart(3, '0');
    const safeNo = escapeXml(no);
    const stickerBg = escapeXml(o.stickerBg || '#f6e7cb');
    const stickerTx = escapeXml(o.stickerTx || '#241b15');
    const base = String(o.baseUrl || BASE_URL).replace(/#.*$/, '');
    // 方案 B：二维码仅编码 #tape=XXX（约 50 字符，点阵稀疏、微信秒扫、不暴露私密留言）
    const qrUrl = `${base}#tape=${no}`;

    const hasNote = !!(o.note && String(o.note).trim());
    const rawQuote = hasNote
      ? `“${String(o.note).trim()}”`
      : String(o.bubble || '这盘带子转得很慢，今晚先把心事放这儿。').trim();

    const signText = hasNote
      ? `—— ${String(o.from || '一位深夜老伙计').trim()}`
      : '—— 主播阿猫 · 深夜播音室';

    const clueLines = wrapText(o.clue || '深夜播音室正在转动的老磁带', 18, 2);
    const quoteLines = wrapText(rawQuote, 14, 4);
    const dateStr = formatDate(o.date);
    const topicShort = truncateChars(o.topicTitle || '致 80 后的夜', 10);

    const clueSvg = clueLines
      .map((line, idx) =>
        `<text x="150" y="${276 + idx * 30}" fill="${stickerTx}" font-family='${FONT_SANS}' font-size="21" font-weight="700">${escapeXml(line)}</text>`
      )
      .join('');

    const quoteStartY = quoteLines.length <= 2 ? 635 : 596;
    const quoteSvg = quoteLines
      .map((line, idx) =>
        `<text x="360" y="${quoteStartY + idx * 52}" text-anchor="middle" fill="#f4efe6" font-family='${FONT_SANS}' font-size="31" font-weight="500" letter-spacing="1.5">${escapeXml(line)}</text>`
      )
      .join('');

    const signY = Math.min(826, quoteStartY + quoteLines.length * 52 + 30);
    // 176×176：模块 4px + 4 模块静默区（ISO 规范），右下角贴纸
    const qrSvg = buildPixelQrSvg(qrUrl, 480, 856, 176);

    return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_W} ${CARD_H}" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <radialGradient id="vignette" cx="50%" cy="46%" r="68%">
      <stop offset="55%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.46"/>
    </radialGradient>
    <pattern id="scanline" width="4" height="6" patternUnits="userSpaceOnUse">
      <rect width="4" height="2" fill="#000000" opacity="0.14"/>
    </pattern>
  </defs>

  <!-- 1. 深色底板 + 复古外框 -->
  <rect width="${CARD_W}" height="${CARD_H}" fill="#110e1d"/>
  <rect x="28" y="28" width="664" height="1024" fill="none" stroke="#2d334d" stroke-width="3"/>
  <rect x="36" y="36" width="648" height="1008" fill="none" stroke="#1f2338" stroke-width="1"/>

  <!-- 2. 顶部电台栏 -->
  <circle cx="72" cy="84" r="6" fill="#ff595e"/>
  <text x="92" y="92" fill="#ffae52" font-family='${FONT_MONO}' font-size="22" font-weight="700" letter-spacing="1">FM 19.82</text>
  <text x="224" y="91" fill="#a39bc2" font-family='${FONT_SANS}' font-size="20">· 树洞电台</text>
  <text x="648" y="91" text-anchor="end" fill="#a39bc2" font-family='${FONT_MONO}' font-size="18" letter-spacing="1">SIDE A · #${safeNo}</text>
  <line x1="64" y1="118" x2="656" y2="118" stroke="#2d334d" stroke-width="2"/>

  <!-- 3. 居中 16-bit 像素盒式磁带（y: 170 ~ 504） -->
  <g shape-rendering="crispEdges">
    <rect x="108" y="178" width="516" height="334" fill="#08070d"/>
    <rect x="100" y="170" width="516" height="334" fill="#2b314a" stroke="#08070d" stroke-width="4"/>
    <rect x="106" y="176" width="504" height="6" fill="#485075"/>

    <rect x="116" y="186" width="10" height="10" fill="#121521"/>
    <rect x="590" y="186" width="10" height="10" fill="#121521"/>
    <rect x="116" y="478" width="10" height="10" fill="#121521"/>
    <rect x="590" y="478" width="10" height="10" fill="#121521"/>

    <text x="358" y="197" text-anchor="middle" fill="#8f98bf" font-family='${FONT_MONO}' font-size="12" letter-spacing="3">TYPE I · FULL LENGTH 90</text>

    <!-- 手写标签纸（严格限 2 行） -->
    <rect x="132" y="212" width="452" height="122" fill="${stickerBg}" stroke="#0b0d14" stroke-width="3"/>
    <text x="150" y="238" fill="${stickerTx}" opacity="0.72" font-family='${FONT_MONO}' font-size="15" font-weight="700">SIDE A · #${safeNo}</text>
    <text x="566" y="238" text-anchor="end" fill="${stickerTx}" opacity="0.65" font-family='${FONT_SANS}' font-size="14">32CHORD · 1982</text>
    <line x1="148" y1="248" x2="568" y2="248" stroke="${stickerTx}" stroke-opacity="0.22" stroke-width="1.5"/>
    ${clueSvg}

    <!-- 中腰卷轴暗窗 -->
    <rect x="132" y="346" width="452" height="92" fill="#181c2b" stroke="#090b12" stroke-width="3"/>
    <rect x="176" y="360" width="64" height="64" fill="#10131e" stroke="#6c76a3" stroke-width="3"/>
    <rect x="204" y="370" width="8" height="44" fill="#ffae52"/>
    <rect x="186" y="388" width="44" height="8" fill="#ffae52"/>
    <rect x="192" y="376" width="8" height="8" fill="#ffae52"/>
    <rect x="216" y="400" width="8" height="8" fill="#ffae52"/>
    <rect x="216" y="376" width="8" height="8" fill="#ffae52"/>
    <rect x="192" y="400" width="8" height="8" fill="#ffae52"/>
    <rect x="200" y="384" width="16" height="16" fill="#10131e"/>

    <rect x="262" y="372" width="192" height="40" fill="#0d1018" stroke="#363d5c" stroke-width="2"/>
    <rect x="276" y="380" width="24" height="24" fill="#3a261d" stroke="#6e4736" stroke-width="2"/>
    <rect x="304" y="390" width="108" height="4" fill="#4a3226"/>
    <rect x="416" y="382" width="20" height="20" fill="#3a261d" stroke="#6e4736" stroke-width="2"/>

    <rect x="476" y="360" width="64" height="64" fill="#10131e" stroke="#6c76a3" stroke-width="3"/>
    <rect x="504" y="370" width="8" height="44" fill="#ffae52"/>
    <rect x="486" y="388" width="44" height="8" fill="#ffae52"/>
    <rect x="492" y="376" width="8" height="8" fill="#ffae52"/>
    <rect x="516" y="400" width="8" height="8" fill="#ffae52"/>
    <rect x="516" y="376" width="8" height="8" fill="#ffae52"/>
    <rect x="492" y="400" width="8" height="8" fill="#ffae52"/>
    <rect x="500" y="384" width="16" height="16" fill="#10131e"/>

    <!-- 底部读写底座 -->
    <rect x="194" y="456" width="328" height="48" fill="#202538" stroke="#0b0d14" stroke-width="3"/>
    <rect x="228" y="474" width="16" height="16" fill="#0b0d14"/>
    <rect x="276" y="476" width="24" height="12" fill="#0b0d14"/>
    <rect x="334" y="474" width="48" height="14" fill="#4a3226" stroke="#0b0d14" stroke-width="2"/>
    <rect x="416" y="476" width="24" height="12" fill="#0b0d14"/>
    <rect x="472" y="474" width="16" height="16" fill="#0b0d14"/>
  </g>

  <!-- 4. 文案与署名区 -->
  <line x1="296" y1="548" x2="424" y2="548" stroke="#ffae52" stroke-width="2" opacity="0.6"/>
  ${quoteSvg}
  <text x="628" y="${signY}" text-anchor="end" fill="#ffae52" font-family='${FONT_SANS}' font-size="22" opacity="0.9">${escapeXml(signText)}</text>

  <!-- 5. 底部栏左侧文字（右侧留给 176×176 像素二维码） -->
  <line x1="64" y1="856" x2="656" y2="856" stroke="#2d334d" stroke-width="2"/>
  <text x="64" y="914" fill="#e5def5" font-family='${FONT_MONO}' font-size="18">${dateStr} · <tspan font-family='${FONT_SANS}'>${escapeXml(topicShort)}</tspan></text>
  <text x="64" y="962" fill="#7ce8b5" font-family='${FONT_SANS}' font-size="19" font-weight="600">扫码 · 收听这盘磁带</text>
  <text x="64" y="1010" fill="#787296" font-family='${FONT_MONO}' font-size="13">27701197zack-jpg.github.io/shudong-radio</text>

  <!-- 6. 暗房扫描线 + 颗粒 + 四角暗角 -->
  <rect width="${CARD_W}" height="${CARD_H}" fill="url(#scanline)"/>
  ${buildGrainLayer()}
  <rect width="${CARD_W}" height="${CARD_H}" fill="url(#vignette)"/>

  <!-- 7. 像素风二维码贴纸（严格置于暗角与扫描线之上，确保扫码高对比度） -->
  ${qrSvg}
</svg>`.trim();
  }

  /**
   * 2. 纯本地 SVG → 720×1080 PNG（同时返回 dataUrl 与 Blob）
   */
  function svgToPng(svgString) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = function () {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = CARD_W;
          canvas.height = CARD_H;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#110e1d';
          ctx.fillRect(0, 0, CARD_W, CARD_H);
          ctx.drawImage(img, 0, 0, CARD_W, CARD_H);
          const dataUrl = canvas.toDataURL('image/png');
          canvas.toBlob((blob) => {
            resolve({ dataUrl, blob });
          }, 'image/png');
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = function () {
        reject(new Error('SVG 转 PNG 失败'));
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
    });
  }

  /**
   * 3. 弹窗内预览渲染（0ms 内联 SVG 秒出 → 后台替换 PNG <img> 并预缓存 Blob）
   */
  async function renderPreview(containerEl, opts) {
    const no = String((opts && opts.no) || '001').padStart(3, '0');
    const svg = buildSouvenirSvg(opts);
    cachedState = { no, svg, pngDataUrl: '', pngBlob: null };

    if (containerEl) {
      containerEl.innerHTML = svg.replace('<svg ', '<svg style="width:100%;height:auto;display:block;" ');
    }

    const { dataUrl, blob } = await svgToPng(svg);
    cachedState.pngDataUrl = dataUrl;
    cachedState.pngBlob = blob;

    if (containerEl) {
      containerEl.innerHTML = `<img id="souvenirPreview" src="${dataUrl}" alt="FM 19.82 纪念卡" style="width:100%;height:auto;display:block;" />`;
    }
    return cachedState;
  }

  /**
   * 4. 下载并复制 PNG 到剪贴板（电脑端可直接 Ctrl+V 发微信）
   */
  async function downloadAndCopyPng(opts) {
    if (!cachedState.pngBlob && opts) {
      const svg = buildSouvenirSvg(opts);
      const { dataUrl, blob } = await svgToPng(svg);
      cachedState = {
        no: String(opts.no || '001').padStart(3, '0'),
        svg,
        pngDataUrl: dataUrl,
        pngBlob: blob
      };
    }

    const { no, pngDataUrl, pngBlob } = cachedState;
    if (!pngDataUrl) return { downloaded: false, copied: false };

    // 触发文件下载
    const a = document.createElement('a');
    a.href = pngDataUrl;
    a.download = `fm1982-tape-${no}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // 尝试写入图片剪贴板
    let copied = false;
    if (pngBlob && navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof root.ClipboardItem === 'function') {
      try {
        await navigator.clipboard.write([new root.ClipboardItem({ 'image/png': pngBlob })]);
        copied = true;
      } catch (e) {
        copied = false;
      }
    }
    return { downloaded: true, copied };
  }

  /**
   * 5. 手机端原生系统分享（仅在支持 canShare({ files }) 时可用）
   */
  function canNativeShare() {
    if (!navigator.share || !navigator.canShare || typeof File !== 'function') return false;
    try {
      const dummy = new File([new Uint8Array([0])], 'test.png', { type: 'image/png' });
      return navigator.canShare({ files: [dummy] });
    } catch (e) {
      return false;
    }
  }

  async function sharePng() {
    if (!cachedState.pngBlob || !canNativeShare()) return false;
    const file = new File([cachedState.pngBlob], `fm1982-tape-${cachedState.no}.png`, { type: 'image/png' });
    await navigator.share({
      files: [file],
      title: 'FM 19.82 · 树洞电台'
    });
    return true;
  }

  root.SouvenirCard = {
    buildSouvenirSvg,
    buildPixelQrSvg,
    svgToPng,
    renderPreview,
    downloadAndCopyPng,
    canNativeShare,
    sharePng,
    getCachedState: () => cachedState
  };
})(window);
