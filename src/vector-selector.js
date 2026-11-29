/**
 * FM 19.82 向量选歌器（情绪坐标 + 时段 + 底噪 + 维度IDF + 防重复）
 * 同时支持浏览器全局挂载 (window.VectorSelector) 与 Node.js require()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VectorSelector = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const INTENT_PROFILES = [
    {
      name: '心碎失恋',
      keywords: ['分手', '失恋', '前任', '放不下', '哭', '心碎', '背叛', '离婚', '遗憾', '错过', '删了'],
      valence: -0.7, energy: 0.35, dims: ['爱人'], ambience: 'rain'
    },
    {
      name: '深夜失眠',
      keywords: ['失眠', '睡不着', '凌晨', '半夜', '安静', '独处', '发呆', '熬夜', '冷清'],
      valence: -0.35, energy: 0.25, dims: ['自我', '多维'], ambience: 'rain'
    },
    {
      name: '加班疲惫',
      keywords: ['加班', '好累', '下班', '老板', '打工', '房贷', '压力', '崩溃', '裁员', '卷不动', '生活'],
      valence: -0.25, energy: 0.45, dims: ['生计', '事业', '自我'], ambience: 'tape'
    },
    {
      name: '迷茫提气',
      keywords: ['迷茫', '理想', '梦想', '不甘心', '重新开始', '辞职', '勇气', '拼一把', '坚持', '自由'],
      valence: 0.55, energy: 0.8, dims: ['理想', '事业'], ambience: 'tape'
    },
    {
      name: '怀旧童年',
      keywords: ['小时候', '童年', '青春', '学校', '同桌', '磁带', '以前', '那时候', '毕业', '老家', '回忆'],
      valence: 0.2, energy: 0.4, dims: ['童年', '多维', '朋友'], ambience: 'fan'
    },
    {
      name: '思念亲人',
      keywords: ['妈妈', '爸爸', '父母', '外婆', '奶奶', '爷爷', '回家', '家人', '想家', '亲人'],
      valence: 0.35, energy: 0.45, dims: ['亲人'], ambience: 'tape'
    },
    {
      name: '老友聚散',
      keywords: ['朋友', '兄弟', '哥们', '闺蜜', '喝酒', '散伙', '宿舍', '室友', '好久不见', '联系'],
      valence: 0.4, energy: 0.6, dims: ['朋友'], ambience: 'fan'
    },
    {
      name: '温暖治愈',
      keywords: ['开心', '幸福', '喜欢', '恋爱', '结婚', '陪伴', '温暖', '治愈', '安慰', '抱抱'],
      valence: 0.75, energy: 0.5, dims: ['爱人', '多维'], ambience: 'tape'
    },
    {
      name: '烦躁宣泄',
      keywords: ['烦死了', '生气', '吵架', '憋屈', '想骂人', '压抑', '无语', '发泄', '燃一点'],
      valence: -0.3, energy: 0.75, dims: ['自我', '理想'], ambience: 'tape'
    }
  ];

  const SLOT_DEFAULTS = {
    day:     { valence: 0.45, energy: 0.70 },
    evening: { valence: 0.15, energy: 0.50 },
    night:   { valence: -0.25, energy: 0.35 },
    late:    { valence: -0.40, energy: 0.25 }
  };

  function buildDimIDF(catalog) {
    const freq = {};
    for (const song of catalog) {
      for (const d of song.dims || []) {
        freq[d] = (freq[d] || 0) + 1;
      }
    }
    const idf = {};
    for (const [d, count] of Object.entries(freq)) {
      idf[d] = 1 / Math.sqrt(count);
    }
    const maxVal = Math.max(...Object.values(idf), 1);
    for (const d of Object.keys(idf)) {
      idf[d] /= maxVal;
    }
    return idf;
  }

  function extractTarget(text, timeSlot, currentAmbience) {
    const matched = [];
    const input = (text || '').trim();

    if (input) {
      for (const p of INTENT_PROFILES) {
        const hits = p.keywords.filter(kw => input.includes(kw));
        if (hits.length > 0) {
          matched.push({ profile: p, weight: hits.length });
        }
      }
    }

    if (matched.length === 0) {
      const base = SLOT_DEFAULTS[timeSlot] || SLOT_DEFAULTS.night;
      return {
        valence: base.valence,
        energy: base.energy,
        dims: [],
        ambience: currentAmbience || null,
        matchedIntents: ['时段默认']
      };
    }

    let totalW = 0, vSum = 0, eSum = 0;
    const dimSet = new Set();
    for (const { profile, weight } of matched) {
      totalW += weight;
      vSum += profile.valence * weight;
      eSum += profile.energy * weight;
      profile.dims.forEach(d => dimSet.add(d));
    }

    return {
      valence: vSum / totalW,
      energy: eSum / totalW,
      dims: Array.from(dimSet),
      ambience: currentAmbience || matched[0].profile.ambience,
      matchedIntents: matched.map(m => m.profile.name)
    };
  }

  function moodSimilarity(song, target) {
    const dv = (song.valence - target.valence) / 2;
    const de = song.energy - target.energy;
    const dist = Math.sqrt(dv * dv + de * de);
    return Math.max(0, 1 - dist / Math.SQRT2);
  }

  function pickSong(catalog, ctx = {}) {
    const {
      text = '',
      timeSlot = 'night',
      ambience = '',
      recentNos = [],
      memoryDims = {}
    } = ctx;

    const recentSet = new Set(recentNos);
    const idf = buildDimIDF(catalog);
    const target = extractTarget(text, timeSlot, ambience);
    const favDim = Object.entries(memoryDims).sort((a, b) => b[1] - a[1])[0]?.[0];

    const scored = catalog.map(song => {
      const moodScore = moodSimilarity(song, target);
      const slotScore = song.slots.includes(timeSlot) ? 1.0 : 0.2;
      const ambScore = target.ambience
        ? (song.ambience === target.ambience ? 1.0 : 0.3)
        : 0.5;

      let dimScore = 0;
      if (target.dims.length > 0) {
        const hitDims = song.dims.filter(d => target.dims.includes(d));
        if (hitDims.length > 0) {
          dimScore = Math.max(...hitDims.map(d => idf[d] || 0.3));
        }
      } else if (favDim && song.dims.includes(favDim)) {
        dimScore = (idf[favDim] || 0.3) * 0.5;
      }

      const recentPenalty = recentSet.has(song.no) ? -0.85 : 0;
      const jitter = (Math.random() - 0.5) * 0.04;

      const total =
        moodScore * 0.55 +
        slotScore * 0.20 +
        ambScore * 0.10 +
        dimScore * 0.15 +
        recentPenalty +
        jitter;

      return { song, total, moodScore, slotScore, dimScore };
    });

    scored.sort((a, b) => b.total - a.total);
    const best = scored[0];

    return {
      song: best.song,
      score: Number(best.total.toFixed(3)),
      reason: `意图[${target.matchedIntents.join('+')}] 情绪契合=${best.moodScore.toFixed(2)} 时段=${best.slotScore} 维度IDF=${best.dimScore.toFixed(2)}`
    };
  }

  /**
   * 返回完整的排序列表（前 n 首）—— 给上层叠加别的权重（比如记忆档案的青春期加权）。
   * pickSong 是它的特例（n = 1）。
   */
  function pickSongs(catalog, ctx = {}, n = 10) {
    const { text = '', timeSlot = 'night', ambience = '', recentNos = [], memoryDims = {} } = ctx;
    const recentSet = new Set(recentNos);
    const idf = buildDimIDF(catalog);
    const target = extractTarget(text, timeSlot, ambience);
    const favDim = Object.entries(memoryDims).sort((a, b) => b[1] - a[1])[0]?.[0];

    const scored = catalog.map(song => {
      const moodScore = moodSimilarity(song, target);
      const slotScore = song.slots.includes(timeSlot) ? 1.0 : 0.2;
      const ambScore = target.ambience ? (song.ambience === target.ambience ? 1.0 : 0.3) : 0.5;
      let dimScore = 0;
      if (target.dims.length > 0) {
        const hitDims = song.dims.filter(d => target.dims.includes(d));
        if (hitDims.length > 0) dimScore = Math.max(...hitDims.map(d => idf[d] || 0.3));
      } else if (favDim && song.dims.includes(favDim)) {
        dimScore = (idf[favDim] || 0.3) * 0.5;
      }
      const recentPenalty = recentSet.has(song.no) ? -0.85 : 0;
      const jitter = (Math.random() - 0.5) * 0.04;
      const total = moodScore * 0.55 + slotScore * 0.20 + ambScore * 0.10 + dimScore * 0.15 + recentPenalty + jitter;
      return { song, total, moodScore, slotScore, dimScore };
    });

    scored.sort((a, b) => b.total - a.total);
    return scored.slice(0, n).map(r => ({
      song: r.song,
      total: r.total,
      score: Number(r.total.toFixed(3)),
      moodScore: r.moodScore,
      slotScore: r.slotScore,
      dimScore: r.dimScore,
      reason: `意图[${target.matchedIntents.join('+')}] 情绪契合=${r.moodScore.toFixed(2)} 时段=${r.slotScore} 维度IDF=${r.dimScore.toFixed(2)}`
    }));
  }

  return { pickSong, pickSongs, extractTarget, buildDimIDF, INTENT_PROFILES };
});