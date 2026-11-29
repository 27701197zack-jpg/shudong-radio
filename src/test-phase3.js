// Phase 3 验收：漂流磁带 + 深夜磁带纪念卡
(async function () {
  const out = [];
  const log = (ok, n, x) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + n + (x ? ' | ' + x : ''));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 200 && typeof window.Share === 'undefined'; i++) await sleep(150);
  // 等页面脚本全部就绪（线上 CDN 慢时脚本是逐个执行的）
  for (let i = 0; i < 400; i++) {
    if (window.Ambience && window.Memory && window.Share && window.Studio &&
        typeof getTimeSlot === 'function' && typeof insertAndPlaySelectedTape === 'function') break;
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
      dataUrl = S.exportCard(tape, '今晚的风有点凉', '一位老伙计');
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
  }

  // ---- 5. 匿名代称 ----
  {
    const arr = S.CFG.anonymousSenders;
    log(Array.isArray(arr) && arr.length >= 6, '内置匿名代称 ≥6 个', String(arr && arr.length));
    const s1 = S.randomSender();
    log(!!s1 && arr.indexOf(s1) >= 0, '随机匿名代称取自内置列表', s1);
  }

  // ---- 6. 弹窗 ----
  {
    try {
      S.openShareModal(TAPE_LIBRARY[1]);
      await sleep(300);
      const m = document.getElementById('shareModal');
      log(!!m, '「送出这盘带子」弹窗能打开');
      if (m) {
        log(!!m.querySelector('#shareNote') && !!m.querySelector('#shareFrom') &&
            !!m.querySelector('#shareCopyBtn') && !!m.querySelector('#shareCardBtn'),
            '弹窗含：留言框 / 署名框 / 复制按钮 / 纪念卡按钮');
        const note = m.querySelector('#shareNote');
        log(note && note.getAttribute('maxlength') === '30', '留言框上限 30 字');
        const from = m.querySelector('#shareFrom');
        log(from && from.getAttribute('maxlength') === '10', '署名框上限 10 字');
        m.remove();
      }
    } catch (e) { log(false, '弹出弹窗', e.message); }
  }

  const d = document.createElement('pre'); d.id = 'TESTOUT'; d.textContent = out.join('\n'); document.body.appendChild(d);
})();
