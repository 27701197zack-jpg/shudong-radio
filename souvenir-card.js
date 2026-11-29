// =========================================================================
// FM 19.82 · 树洞电台 — 纯本地 720×1080 内联 SVG 纪念卡 + 一键转 PNG
// 零外网依赖 / 零 Google Fonts 阻塞 / 零跨域污染
// =========================================================================
(function (root) {
  'use strict';

  const CARD_W = 720;
  const CARD_H = 1080;
  const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace';
  const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';

  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // 按视觉宽度折行（中文计 1 格，ASCII 计 0.55 格），超出行数末尾自动加省略号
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
          // 还有剩余字符，末尾替换为省略号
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

  function formatDate(d) {
    const dt = d instanceof Date ? d : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }

  // 生成固定的轻量 35mm 暗房颗粒（纯 SVG 点阵，确定性分布，预览与 PNG 导出完全一致）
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

  /**
   * 1. 生成 720×1080 内联 SVG 字符串
   * @param {Object} opts
   * @param {string} opts.no          磁带编号，如 "034"
   * @param {string} opts.clue        磁带贴纸线索（不剧透歌名）
   * @param {string} [opts.note]      听众悄悄话（留空则自动用 bubble）
   * @param {string} [opts.bubble]    磁带默认气泡文案
   * @param {string} [opts.from]      听众署名（仅 note 非空时生效）
   * @param {string} [opts.stickerBg] 贴纸背景色，默认 "#f6e7cb"
   * @param {string} [opts.stickerTx] 贴纸文字色，默认 "#241b15"
   * @param {Date}   [opts.date]      日期对象
   */
  function buildSouvenirSvg(opts) {
    const o = opts || {};
    const no = escapeXml(String(o.no || '001').padStart(3, '0'));
    const stickerBg = escapeXml(o.stickerBg || '#f6e7cb');
    const stickerTx = escapeXml(o.stickerTx || '#241b15');

    const hasNote = !!(o.note && String(o.note).trim());
    const rawQuote = hasNote
      ? `“${String(o.note).trim()}”`
      : String(o.bubble || '这盘带子转得很慢，今晚先把心事放这儿。').trim();

    const signText = hasNote
      ? `—— ${String(o.from || '一位深夜老伙计').trim()}`
      : '—— 主播阿猫 · 深夜播音室';

    // 贴纸线索严格限 2 行，防止压住卷轴
    const clueLines = wrapText(o.clue || '深夜播音室正在转动的老磁带', 18, 2);
    // 主文案区每行约 14 字，最多 4 行
    const quoteLines = wrapText(rawQuote, 14, 4);
    const dateStr = formatDate(o.date);

    const clueSvg = clueLines
      .map((line, idx) =>
        `<text x="150" y="${282 + idx * 30}" fill="${stickerTx}" font-family='${FONT_SANS}' font-size="21" font-weight="700">${escapeXml(line)}</text>`
      )
      .join('');

    const quoteStartY = quoteLines.length <= 2 ? 660 : 625;
    const quoteSvg = quoteLines
      .map((line, idx) =>
        `<text x="360" y="${quoteStartY + idx * 54}" text-anchor="middle" fill="#f4efe6" font-family='${FONT_SANS}' font-size="32" font-weight="500" letter-spacing="1.5">${escapeXml(line)}</text>`
      )
      .join('');

    const signY = quoteStartY + quoteLines.length * 54 + 34;

    return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_W} ${CARD_H}" width="${CARD_W}" height="${CARD_H}">
  <defs>
    <!-- 35mm 暗房四角微暗角 -->
    <radialGradient id="vignette" cx="50%" cy="46%" r="68%">
      <stop offset="55%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.46"/>
    </radialGradient>
    <!-- 扫描线纹理 -->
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
  <text x="648" y="91" text-anchor="end" fill="#a39bc2" font-family='${FONT_MONO}' font-size="18" letter-spacing="1">SIDE A · #${no}</text>
  <line x1="64" y1="118" x2="656" y2="118" stroke="#2d334d" stroke-width="2"/>

  <!-- 3. 居中 16-bit 像素盒式磁带（y: 176 ~ 518） -->
  <g shape-rendering="crispEdges">
    <!-- 磁带阴影与外壳 -->
    <rect x="108" y="184" width="516" height="334" fill="#08070d"/>
    <rect x="100" y="176" width="516" height="334" fill="#2b314a" stroke="#08070d" stroke-width="4"/>
    <rect x="106" y="182" width="504" height="6" fill="#485075"/>

    <!-- 四角螺丝孔 -->
    <rect x="116" y="192" width="10" height="10" fill="#121521"/>
    <rect x="590" y="192" width="10" height="10" fill="#121521"/>
    <rect x="116" y="484" width="10" height="10" fill="#121521"/>
    <rect x="590" y="484" width="10" height="10" fill="#121521"/>

    <!-- 顶部铭文 -->
    <text x="358" y="203" text-anchor="middle" fill="#8f98bf" font-family='${FONT_MONO}' font-size="12" letter-spacing="3">TYPE I · FULL LENGTH 90</text>

    <!-- 手写标签纸（贴纸区） -->
    <rect x="132" y="218" width="452" height="122" fill="${stickerBg}" stroke="#0b0d14" stroke-width="3"/>
    <text x="150" y="244" fill="${stickerTx}" opacity="0.72" font-family='${FONT_MONO}' font-size="15" font-weight="700">SIDE A · #${no}</text>
    <text x="566" y="244" text-anchor="end" fill="${stickerTx}" opacity="0.65" font-family='${FONT_SANS}' font-size="14">32CHORD · 1982</text>
    <line x1="148" y1="254" x2="568" y2="254" stroke="${stickerTx}" stroke-opacity="0.22" stroke-width="1.5"/>
    ${clueSvg}

    <!-- 中腰卷轴暗窗 -->
    <rect x="132" y="352" width="452" height="92" fill="#181c2b" stroke="#090b12" stroke-width="3"/>

    <!-- 左卷轴齿轮 -->
    <rect x="176" y="366" width="64" height="64" fill="#10131e" stroke="#6c76a3" stroke-width="3"/>
    <rect x="204" y="376" width="8" height="44" fill="#ffae52"/>
    <rect x="186" y="394" width="44" height="8" fill="#ffae52"/>
    <rect x="192" y="382" width="8" height="8" fill="#ffae52"/>
    <rect x="216" y="406" width="8" height="8" fill="#ffae52"/>
    <rect x="216" y="382" width="8" height="8" fill="#ffae52"/>
    <rect x="192" y="406" width="8" height="8" fill="#ffae52"/>
    <rect x="200" y="390" width="16" height="16" fill="#10131e"/>

    <!-- 中央磁带透明窗 -->
    <rect x="262" y="378" width="192" height="40" fill="#0d1018" stroke="#363d5c" stroke-width="2"/>
    <rect x="276" y="386" width="24" height="24" fill="#3a261d" stroke="#6e4736" stroke-width="2"/>
    <rect x="304" y="396" width="108" height="4" fill="#4a3226"/>
    <rect x="416" y="388" width="20" height="20" fill="#3a261d" stroke="#6e4736" stroke-width="2"/>

    <!-- 右卷轴齿轮 -->
    <rect x="476" y="366" width="64" height="64" fill="#10131e" stroke="#6c76a3" stroke-width="3"/>
    <rect x="504" y="376" width="8" height="44" fill="#ffae52"/>
    <rect x="486" y="394" width="44" height="8" fill="#ffae52"/>
    <rect x="492" y="382" width="8" height="8" fill="#ffae52"/>
    <rect x="516" y="406" width="8" height="8" fill="#ffae52"/>
    <rect x="516" y="382" width="8" height="8" fill="#ffae52"/>
    <rect x="492" y="406" width="8" height="8" fill="#ffae52"/>
    <rect x="500" y="390" width="16" height="16" fill="#10131e"/>

    <!-- 底部梯形读写底座 -->
    <rect x="194" y="462" width="328" height="48" fill="#202538" stroke="#0b0d14" stroke-width="3"/>
    <rect x="228" y="480" width="16" height="16" fill="#0b0d14"/>
    <rect x="276" y="482" width="24" height="12" fill="#0b0d14"/>
    <rect x="334" y="480" width="48" height="14" fill="#4a3226" stroke="#0b0d14" stroke-width="2"/>
    <rect x="416" y="482" width="24" height="12" fill="#0b0d14"/>
    <rect x="472" y="480" width="16" height="16" fill="#0b0d14"/>
  </g>

  <!-- 4. 文案与署名区 -->
  <line x1="296" y1="572" x2="424" y2="572" stroke="#ffae52" stroke-width="2" opacity="0.6"/>
  ${quoteSvg}
  <text x="628" y="${signY}" text-anchor="end" fill="#ffae52" font-family='${FONT_SANS}' font-size="22" opacity="0.9">${escapeXml(signText)}</text>

  <!-- 5. 底部栏 -->
  <line x1="64" y1="952" x2="656" y2="952" stroke="#2d334d" stroke-width="2"/>
  <text x="64" y="996" fill="#a39bc2" font-family='${FONT_MONO}' font-size="18">${dateStr}</text>
  <text x="198" y="996" fill="#7ce8b5" font-family='${FONT_SANS}' font-size="18">· 致 80 后的夜</text>
  <text x="656" y="996" text-anchor="end" fill="#787296" font-family='${FONT_MONO}' font-size="14">27701197zack-jpg.github.io/shudong-radio</text>

  <!-- 6. 复古扫描线 + 暗房颗粒 + 四角暗角 -->
  <rect width="${CARD_W}" height="${CARD_H}" fill="url(#scanline)"/>
  ${buildGrainLayer()}
  <rect width="${CARD_W}" height="${CARD_H}" fill="url(#vignette)"/>
</svg>`.trim();
  }

  /**
   * 2. 纯本地 SVG 字符串 → 720×1080 PNG DataURL
   */
  function svgToPngDataUrl(svgString) {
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
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = function () {
        reject(new Error('SVG 渲染到图像失败'));
      };
      // 用 UTF-8 DataURL，避免部分环境下 Blob URL 触发 Canvas 污染
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
    });
  }

  /**
   * 3. 一键渲染并保存 PNG（同时返回 dataUrl，方便塞进 <img> 供手机长按保存）
   */
  async function downloadSouvenirPng(opts) {
    const svg = buildSouvenirSvg(opts);
    const pngDataUrl = await svgToPngDataUrl(svg);
    const no = String((opts && opts.no) || '001').padStart(3, '0');

    const a = document.createElement('a');
    a.href = pngDataUrl;
    a.download = `fm1982-tape-${no}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    return pngDataUrl;
  }

  root.SouvenirCard = {
    buildSouvenirSvg,
    svgToPngDataUrl,
    downloadSouvenirPng
  };
})(window);