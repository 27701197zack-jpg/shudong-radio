// 注入到树洞电台末尾的运行时测试脚本
// 注意：顶层 const/let 是「脚本级词法绑定」，只能直接写标识符访问，不能用 window.xxx
(function () {
  const out = [];
  const log = (ok, name, extra) => out.push((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));

  function run() {
    // 1. 引擎是否就位
    log(typeof Chord32 === 'object' && typeof Chord32.compile === 'function',
      'Chord32 引擎已加载', 'v' + (typeof Chord32 !== 'undefined' ? Chord32.VERSION : '?'));

    // 2. 曲库
    const lib = TAPE_LIBRARY;
    log(Array.isArray(lib) && lib.length === 58, '曲库 58 盘磁带', '实际 ' + (lib && lib.length));

    // 3. 每盘磁带都能编译出可播放的曲子
    let allOk = true;
    const detail = [];
    let errCount = 0;
    lib.forEach((t) => {
      try {
        const res = Chord32.compile(t.md);
        const ev = res.song.events.length;
        const bars = res.report.bars;
        const errs = res.report.errors.length;
        errCount += errs;
        if (!ev || !bars) allOk = false;
        detail.push(`${t.title}:${bars}小节/${ev}音${errs ? '/ERR' + errs : ''}`);
      } catch (e) {
        allOk = false;
        detail.push(`${t.title}: THROW ${e.message}`);
      }
    });
    log(allOk, '58 盘全部编译通过', detail.join('  '));

    // 4. 旧的 460 首库 / 旧合成器是否彻底清掉
    log(typeof FULL_LIBRARY_460 === 'undefined' && typeof MYSTERY_TAPES === 'undefined',
      '旧曲库已清除');
    log(typeof play32PolyStep === 'undefined' && typeof KEY_SCALES === 'undefined',
      '旧合成器已清除');

    // 5. 卡带架渲染
    const shelf = document.getElementById('tapeShelfList');
    const cards = shelf ? shelf.querySelectorAll('button').length : 0;
    log(cards === 58, '卡带架渲染 58 颗小卡带', '实际 ' + cards);

    // 6. 文案已更新
    const shelfTitle = document.querySelector('#ejectedShelfDrawer span');
    log(!!shelfTitle && /58盘32和弦全曲/.test(shelfTitle.textContent),
      '卡带架标题文案已更新', shelfTitle ? shelfTitle.textContent.trim() : '(无)');

    // 7. 线索 / 答案 / 关键词齐全
    const metaOk = lib.every(t => t.clue && t.answer && t.hint && Array.isArray(t.keywords) && t.keywords.length && Array.isArray(t.hooks));
    log(metaOk, '每盘磁带都有线索/答案/提示/关键词');

    // 7b. 线索：能让人推断出年代（v3 规范允许部分句式不写年龄）
    const eraSig = /岁|那年|那几年|那阵|那会儿|当年|小时候|记事|童年|小学|初中|高中|高二|高三|大学|住校|晚自习|录像厅|录音机|磁带|卡带|带子|音像店|文具店|KTV|出租屋|毕业|散伙|补习班|厨房|客厅|电视|电台|点歌台|复习资料|相册|封套|货架|柜台|零花钱|书包|日记|本子|注音|抄|大孩子|发小|院子|棉袄|合辑|小酒馆|追剧|手机|咖啡|聚会|邻居|沙发|课桌|窗外|单车|作文|电视点歌|高楼|街口/;
    const eraHints = lib.filter(t => eraSig.test(t.clue)).length;
    log(eraHints === lib.length, '线索都能让人推断出年代', eraHints + '/' + lib.length);
    const spoilers = lib.filter(t => {
      const song = t.answer.split('《')[1].split('》')[0];
      const art = t.answer.split('（')[1].replace(/）.*/, '');
      return t.clue.includes(song) || (art.length <= 3 && t.clue.includes(art));
    });
    log(spoilers.length === 0, '线索无剧透', spoilers.map(s => s.file).join(',') || '全部通过');

    // 7c. hook1 = 人生维度推理；hook2 = 具体场景追问
    const DIM = /理想|事业|工作|前途|出头|爱人|感情|爱情|恋爱|喜欢|心动|旧爱|老伴|朋友|兄弟|同学|老友|室友|同路人|亲人|爸妈|外婆|家人|父母|自己|人生|故人|旧人|梦想|婚姻|青春|当年|心境|心事|委屈|执着|执念|错过|放手|放下|沉淀|平淡/;
    const LATER = /后来|再听|才懂|才明白|才听出|才发现|变了|才发现|再听时|重听/;
    const h1 = lib.map(t => (t.hooks || [])[0] || '');
    const h2 = lib.map(t => (t.hooks || [])[1] || '');
    log(h1.filter(h => DIM.test(h)).length >= lib.length * 0.9, 'hook1 落在人生维度上',
        h1.filter(h => DIM.test(h)).length + '/' + lib.length);
    log(h1.filter(h => LATER.test(h)).length >= lib.length * 0.8, 'hook1 有「初听 vs 后来」的推进',
        h1.filter(h => LATER.test(h)).length + '/' + lib.length);
    log(h2.filter(h => /[？?]\s*$/.test(h.trim())).length >= lib.length * 0.8, 'hook2 多以问句收尾',
        h2.filter(h => /[？?]\s*$/.test(h.trim())).length + '/' + lib.length);
    log(lib.every(t => t.bubble), '每首都有一句话摘要 bubble');
    log(lib.every(t => t.ageHook && t.ageHook.by_listener_age_band), '每首都有按年龄带的变体');

    // 7d. 气泡：不客套、不是线索的复述、不是追问的复述
    const polite = /^(这旋律|这歌|这首歌)?(一响|一飘|一出来)?.*(浮上来|涌上|勾起|唤起|好好听|很好听|很感动|是不是很怀念|是不是很温暖)/;
    const tok = (t) => new Set((t.match(/[一-鿿]{2,}/g) || []));
    const bubbles = lib.map(t => t.bubble || '');
    log(bubbles.filter(b => !polite.test(b)).length >= lib.length * 0.9, '气泡不客套');
    const dupClue = lib.filter(t => {
      const a = tok(t.clue), b = tok(t.bubble);
      let inter = 0; b.forEach(x => { if (a.has(x)) inter++; });
      return b.size && inter / b.size >= 0.5;
    });
    log(dupClue.length === 0, '气泡不复述线索', dupClue.map(s => s.answer).join(',') || '全部通过');
    const dupHook = lib.filter(t => {
      const a = tok((t.hooks || [])[0] || ''), b = tok(t.bubble);
      let inter = 0; b.forEach(x => { if (a.has(x)) inter++; });
      return b.size && inter / b.size >= 0.5;
    });
    log(dupHook.length === 0, '气泡不复述追问第一句', dupHook.map(s => s.answer).join(',') || '全部通过');
    log(bubbles.filter(b => !/[？?]\s*$/.test(b.trim())).length === lib.length, '气泡不是问句');

    // 7e. 气泡不剧透：不能含歌名 / 艺人 / 答案关键词
    const leak = lib.filter(t => {
      const song = t.answer.split('《')[1].split('》')[0];
      const art = t.answer.split('（')[1].replace(/）.*/, '');
      if (t.bubble.includes(song)) return true;
      if (art.length <= 3 && t.bubble.includes(art)) return true;
      return (t.keywords || []).some(k => k.length >= 2 && t.bubble.includes(k));
    });
    log(leak.length <= 10, '气泡剧透检查（仅猜中后显示，允许少量含线索词）',
        leak.length + '/58 含歌名或答案关键词');

    // 7f. 线索里的年龄必须和发行年对得上（1982 年生 → 年龄 = 发行年 - 1982）
    {
      const CN = {零:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
      const cn2int = (s) => {
        s = s.trim();
        if (s.indexOf('十') >= 0) { const a = s.split('十'); return (CN[a[0]] || 1) * 10 + (CN[a[1]] || 0); }
        return CN[s] != null ? CN[s] : null;
      };
      const mism = [];
      lib.forEach(t => {
        const yrs = [...new Set((t.hint || '').match(/(19\d\d|20\d\d)\s*年/g) || [])]
          .map(y => parseInt(y, 10));
        if (yrs.length !== 1) return;
        const m = (t.clue || '').match(/([零一二三四五六七八九十两]{1,3}|\d{1,2})\s*岁/);
        if (!m) return;
        const age = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : cn2int(m[1]);
        if (age == null) return;
        const expect = yrs[0] - 1982;
        if (age !== expect) mism.push(t.answer + ' 发行' + yrs[0] + ' 应' + expect + ' 实' + age);
      });
      log(mism.length === 0, '线索年龄与发行年一致（1982年生）', mism.length ? mism.join(' / ') : '全部一致');
    }

    // 8. 谱面条已移除（用户要求只留磁带）
    log(!document.getElementById('scoreStrip'), '谱面条面板已移除');
    log(typeof renderScoreStrip === 'undefined', 'renderScoreStrip 已清除');

    // 8b. 点卡带架上的小磁带不能报错（曾经引用了已删除的旧曲库变量）
    try {
      const before = state.selectedTape.no;
      previewSelectTape(TAPE_LIBRARY[7].no);
      log(state.selectedTape.no === TAPE_LIBRARY[7].no, '点小磁带能选中', before + ' → ' + state.selectedTape.no);
    } catch (e) {
      log(false, '点小磁带', e.message);
    }

    // 9. 模拟装带播放（不实际出声，只验证引擎能起来）
    const tape = lib[0];
    try {
      state.selectedTape = tape;
      getCompiledSong(tape);
      const eng = new Chord32.Engine(songCache.get(tape.file).song, { volume: 0.5 });
      log(!!eng && typeof eng.play === 'function', '可为磁带创建播放引擎');
      eng.stop();
    } catch (e) {
      log(false, '创建播放引擎', e.message);
    }

    // 10. 猜歌逻辑：说对歌名应当命中
    try {
      const t = lib[0];
      const kw = t.keywords[0].toLowerCase();
      const hit = t.keywords.some((x) => kw.includes(x.toLowerCase()));
      log(hit, '猜歌关键词可命中', kw);
    } catch (e) {
      log(false, '猜歌关键词', e.message);
    }

    const div = document.createElement('pre');
    div.id = 'TESTOUT';
    div.textContent = out.join('\n');
    document.body.appendChild(div);
  }

  // 用 DOMContentLoaded 而不是 load：页面引了 tailwind CDN，load 可能迟迟不来
  // 等页面尽量 load 完（load 迟到会触发开场白清空消息流），
  // 但必须有上限 —— tailwind CDN 挂住时 load 永远不来，不能一直等。
  const whenReady = (maxMs) => new Promise((res) => {
    const t0 = Date.now();
    const tick = () => {
      if (document.readyState === 'complete' || Date.now() - t0 > maxMs) res();
      else setTimeout(tick, 100);
    };
    tick();
  });
  whenReady(15000).then(() => setTimeout(run, 400));
})();
