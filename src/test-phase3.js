// Phase 3 验收：漂流磁带 + 深夜磁带纪念卡
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 200 && typeof window.Share === 'undefined'; i++) await sleep(150);
  // 等页面脚本全部就绪（线上 CDN 慢时脚本是逐个执行的）
  for (let i = 0; i < 400; i++) {
    if (window.Ambience && window.Memory && window.Share && window.Studio &&
        typeof getTimeSlot === 'function' && typeof insertAndPlaySelectedTape === 'function' &&
        document.readyState === 'complete') break;
    await sleep(150);
  }
  const S = window.Share;

  // ---- 1. Base64 中文编解码 ----
  {
    log(!!S, 'Share 模块可用');
    const src = '今晚的磁带转得很慢，想你了';
    const enc = S.b64encode(src);
    const dec = S.b64decode(enc);
    log(dec === src, 'Base64 中文编解码往返无损', JSON.stringify(enc.slice(0, 24)) + '…');
    log(/^[A-Za-z0-9_-]+$/.test(enc), 'Base64 是 URL 安全字符（无 + / =）');
    log(S.b64decode('!!!bad!!!') === '' || typeof S.b64decode('!!!bad!!!') === 'string', '坏输入不抛异常');
  }

  // ---- 2. Hash 解析 ----
  {
    const lib = (typeof TAPE_LIBRARY !== 'undefined') ? TAPE_LIBRARY : [];
    const tape = lib[3];
    const note = '给你的磁带';
    const from = '楼上老伙计';
    const link = S.buildLink(tape, note, from);
    const hash = link.split('#')[1];
    const p = S.parseHash('#' + hash);
    log(!!p && p.tape === tape.no, 'Hash 解析：磁带编号', p ? ('tape=' + p.tape) : '-');
    log(!!p && p.noteText === note, 'Hash 解析：留言明文还原', JSON.stringify(p ? p.noteText : ''));
    log(!!p && p.fromText === from, 'Hash 解析：署名明文还原', JSON.stringify(p ? p.fromText : ''));
    log(!S.parseHash('#nothing=1'), '没有 tape 参数时返回 null');
  }

  // ---- 3. 打开链接自动装带 + 阿猫念白 ----
  {
    const lib = (typeof TAPE_LIBRARY !== 'undefined') ? TAPE_LIBRARY : [];
    const tape = lib[5];
    const link = S.buildLink(tape, '想你', '老同学');
    // 直接调 handleHash 的内部流程：改 hash 后触发
    location.hash = link.split('#')[1];
    const before = document.getElementById('messageList').textContent;
    const ok = S.handleHash();
    log(ok, 'handleHash 识别到漂流磁带');
    await sleep(4200);
    const after = document.getElementById('messageList').textContent;
    log(after !== before && /托播音室给你点了这盘磁带/.test(after), '阿猫念出留言',
        after.replace(/\s+/g, ' ').slice(-60));
    log(state.selectedTape && state.selectedTape.no === tape.no, '自动装入对应磁带',
        '当前 #' + (state.selectedTape ? state.selectedTape.no : '-'));
    location.hash = '';
  }

  // ---- 4. 纪念卡导出 ----
  {
    const lib = (typeof TAPE_LIBRARY !== 'undefined') ? TAPE_LIBRARY : [];
    const tape = lib[2];
    let dataUrl = '', err = '';
    try {
      dataUrl = await S.exportCard(tape, '今晚的风有点凉', '一位老伙计');
    } catch (e) { err = e.message; }
    log(!err && dataUrl.indexOf('data:image/png;base64,') === 0, '纪念卡导出为 PNG dataURL',
        err || ('长度 ' + dataUrl.length));
    if (dataUrl) {
      const bytes = dataUrl.length;
      log(bytes > 20000, 'PNG 非空（有实际像素数据）', (bytes / 1024).toFixed(0) + ' KB');
      // 解码校验 PNG 头
      const head = atob(dataUrl.slice('data:image/png;base64,'.length, 'data:image/png;base64,'.length + 16));
      log(head.slice(1, 4) === 'PNG', 'PNG 文件头正确', head.slice(0, 8));
    }
    // 尺寸
    const cfg = S.CFG.souvenirCard;
    log(cfg.width === 720 && cfg.height === 1080, '纪念卡尺寸 720×1080', cfg.width + '×' + cfg.height);
    log(!!cfg.bgColor && !!cfg.accentColor && !!cfg.defaultQuoteFallback, '纪念卡配色与兜底文案齐全');

    // 4a. 画布像素不能全是纯色 / 全透明
    if (dataUrl) {
      try {
        const im = new Image();
        im.src = dataUrl;
        await im.decode();
        const cc = document.createElement('canvas');
        cc.width = 720; cc.height = 1080;
        const cx = cc.getContext('2d');
        cx.drawImage(im, 0, 0);
        const px = cx.getImageData(0, 0, 720, 1080).data;
        let opaque = 0, total = 0;
        const colors = new Set();
        for (let i = 0; i < px.length; i += 4 * 97) {   // 抽样
          total++;
          if (px[i + 3] > 0) opaque++;
          colors.add(px[i] + ',' + px[i + 1] + ',' + px[i + 2]);
        }
        log(opaque > 0, '画布不是全透明', '不透明像素占比 ' + (opaque / total * 100).toFixed(0) + '%');
        log(colors.size > 5, '画布不是纯色（有实际内容层次）', '抽样到 ' + colors.size + ' 种颜色');
      } catch (e) { log(false, '画布像素检查', e.message); }
    } else log(false, '画布像素检查', '没有拿到 dataUrl');
  }

  // ---- 5. 匿名代称 ----
  {
    const arr = S.CFG.anonymousSenders;
    log(Array.isArray(arr) && arr.length >= 6, '内置匿名代称 ≥6 个', String(arr && arr.length));
    const s1 = S.randomSender();
    log(!!s1 && arr.indexOf(s1) >= 0, '随机匿名代称取自内置列表', s1);
  }

  // ---- 6. 弹窗（必须点按钮，验证全局 openShareModal 真的存在）----
  {
    try {
      log(typeof openShareModal === 'function', '全局 openShareModal 可用（磁带面板的 onclick 直接调它）');
      const btn = document.querySelector('button[onclick*="openShareModal"]');
      log(!!btn, 'Walkman 面板有「送出这盘带子」入口');
      if (btn) btn.click();
      await sleep(600);
      const m = document.getElementById('shareModal');
      log(!!m, '点按钮能打开弹窗（不是靠直接调函数）');
      if (m) {
        log(!!m.querySelector('#shareNote') && !!m.querySelector('#shareFrom') &&
            !!m.querySelector('#shareCopyBtn') && !!m.querySelector('#shareCardBtn'),
            '弹窗含：留言框 / 署名框 / 复制按钮 / 纪念卡按钮');
        const note = m.querySelector('#shareNote');
        log(note && note.getAttribute('maxlength') === '30', '留言框上限 30 字');
        const from = m.querySelector('#shareFrom');
        log(from && from.getAttribute('maxlength') === '10', '署名框上限 10 字');
        // 点「存成纪念卡」→ 弹窗内应直接渲染出预览图（先 SVG 秒出，再换 PNG）
        // 包裹 renderPreview 记录调用（它内部调私有 buildSouvenirSvg，包导出的那个拦不到）
        let svgCalled = 0, origRP = null;
        // 防御：极端情况下某个脚本没加载成功，这里不能直接把整个弹窗用例带崩
        const SC = window.SouvenirCard;
        if (!SC) {
          log(false, 'SouvenirCard 脚本已加载', 'window.SouvenirCard 未定义');
        } else {
          origRP = SC.renderPreview;
          SC.renderPreview = function () {
            svgCalled++;
            return origRP.apply(this, arguments);
          };
        }
        const cardBtn = m.querySelector('#shareCardBtn');
        cardBtn.click();
        await sleep(50);
        const stage = m.querySelector('#sharePreview');
        log(!!stage && stage.style.display !== 'none', '弹窗内出现纪念卡预览容器');
        log(svgCalled > 0, '内联 SVG 秒出（不走字体加载，直接拼字符串）',
            'renderPreview 调用 ' + svgCalled + ' 次');
        if (SC) SC.renderPreview = origRP;
        // 等 PNG 换上来（新版用 id="souvenirPreview"，兼容旧的 sharePreviewImg）
        for (let i = 0; i < 60; i++) {
          if (stage && (stage.querySelector('#souvenirPreview') || stage.querySelector('#sharePreviewImg'))) break;
          await sleep(200);
        }
        const pv = stage && (stage.querySelector('#souvenirPreview') || stage.querySelector('#sharePreviewImg'));
        // SVG 原文从缓存状态里取（renderPreview 会把它存进 cachedState.svg）
        const cs0 = (SC && SC.getCachedState) ? SC.getCachedState() : null;
        const svgRaw = (cs0 && cs0.svg) || '';
        log(!!pv, '预览图已换成 PNG');
        log(!!pv && pv.naturalWidth === 720 && pv.naturalHeight === 1080,
            '预览图尺寸 720×1080', pv ? (pv.naturalWidth + '×' + pv.naturalHeight) : '无预览图');
        log(!!pv && /^data:image\/png;base64,/.test(pv.getAttribute('src') || ''),
            '预览图 src 是 PNG dataURL');
        // 新按钮：下载并复制 / 发给朋友
        const acts = m.querySelector('#shareActions');
        log(!!acts && acts.style.display !== 'none', '出图后出现「下载并复制 / 发给朋友」按钮',
            acts ? ('display=' + acts.style.display) : '没有按钮行');
        const copyBtn2 = acts && acts.querySelector('button');
        log(!!copyBtn2 && /下载并复制/.test(copyBtn2.textContent), '有「下载并复制图片」按钮',
            copyBtn2 ? copyBtn2.textContent : '-');
        const shareBtn2 = acts && acts.querySelectorAll('button')[1];
        log(!!shareBtn2 && /发给朋友/.test(shareBtn2.textContent), '有「发给朋友」按钮',
            shareBtn2 ? shareBtn2.textContent : '-');
        // 「发给朋友」只在浏览器支持文件分享时显示（桌面 Chrome 一般不支持 → 隐藏是正确行为）
        const canShareOk = (function () {
          try { return !!(navigator.canShare && navigator.share); } catch (e) { return false; }
        })();
        log(shareBtn2 && (!canShareOk || shareBtn2.style.display !== 'none'),
            '「发给朋友」的显示与否符合浏览器能力',
            '浏览器支持=' + canShareOk + ' 按钮display=' + (shareBtn2 ? shareBtn2.style.display : '-'));
        // 点「下载并复制」不应报错（剪贴板不支持时要降级提示而不是抛异常）
        if (copyBtn2) {
          try { copyBtn2.click(); await sleep(800); log(true, '点「下载并复制」不报错'); }
          catch (e) { log(false, '点「下载并复制」', e.message); }
        }

        // ── 二维码（Gemini 像素风方案）──────────────────────────────
        log(typeof window.qrcode === 'function' && typeof SC === 'object',
            '二维码库 qrcode 与 SouvenirCard 都就位',
            'qrcode=' + typeof window.qrcode);
        log(/id="souvenirQr"/.test(svgRaw), '纪念卡 SVG 里有 souvenirQr 图层');
        log(/data-url="[^"]*#tape=\d+/.test(svgRaw), '二维码内容是 #tape=磁带号（不塞留言）',
            (svgRaw.match(/data-url="[^"]*"/) || ['-'])[0]);
        log(!/data-url="[^"]*(note|from)=/.test(svgRaw), '二维码里没有留言/署名（不泄露明文）');
        const qrRectCount = (svgRaw.match(/<rect/g) || []).length;
        log(qrRectCount > 100, '二维码点阵已画出（rect > 100）', 'rect 总数 ' + qrRectCount);
        // 图层顺序：#souvenirQr 必须在暗角 vignette 之上，否则会被压灰扫不出来
        const iQr = svgRaw.indexOf('id="souvenirQr"');
        const iVig = svgRaw.indexOf('url(#vignette)');
        log(iQr > 0 && iVig > 0 && iQr > iVig,
            '#souvenirQr 位于暗角 vignette 之上（不会被压灰）',
            'qr@' + iQr + ' vignette@' + iVig);
        // PNG Blob 缓存
        const cs = (SC && SC.getCachedState) ? SC.getCachedState() : null;
        log(!!cs && !!cs.pngBlob, 'SouvenirCard 已缓存 PNG Blob（点按钮时不用再异步渲染）',
            cs ? ('blob=' + (cs.pngBlob ? cs.pngBlob.size + 'B' : 'null')) : '无状态');

        // PNG 像素不能全是纯色 / 全透明
        if (pv) {
          try {
            const cc = document.createElement('canvas');
            cc.width = 720; cc.height = 1080;
            const cx = cc.getContext('2d');
            cx.drawImage(pv, 0, 0);
            const px = cx.getImageData(0, 0, 720, 1080).data;
            let opaque = 0, total = 0;
            const colors = new Set();
            for (let i = 0; i < px.length; i += 4 * 97) {
              total++;
              if (px[i + 3] > 0) opaque++;
              colors.add(px[i] + ',' + px[i + 1] + ',' + px[i + 2]);
            }
            log(opaque > 0, 'PNG 不是全透明', '不透明像素 ' + (opaque / total * 100).toFixed(0) + '%');
            log(colors.size > 5, 'PNG 不是纯色（有实际内容层次）', '抽样 ' + colors.size + ' 种颜色');
          } catch (e) { log(false, 'PNG 像素检查', e.message); }
        }
        m.remove();
      }
    } catch (e) { log(false, '弹出弹窗', e.message); }
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
