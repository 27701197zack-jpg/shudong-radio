/**
 * FM 19.82 · 树洞电台 —— 环境底噪层（纯代码合成，零音频文件）
 *
 * 三种极低音量环境音，复用页面唯一的单例 AudioContext：
 *   关 → 磁带沙沙底噪 → 深夜雨声 → 老式电风扇 → 关（循环）
 *
 * 红线：绝不新建第二个 AudioContext，全部挂到 getSharedAudioCtx() 上。
 */
(function (root) {
  const MODES = ['off', 'hiss', 'rain', 'fan'];
  const LABEL = { off: '环境音：关', hiss: '环境音：磁带底噪', rain: '环境音：深夜雨声', fan: '环境音：老电风扇' };

  let mode = 'off';
  let nodes = null;      // 当前环境音节点组
  let noiseBuf = null;
  let timer = null;

  function ctx() {
    return typeof getSharedAudioCtx === 'function' ? getSharedAudioCtx() : null;
  }

  /** 一段可循环的白噪声 */
  function getNoise(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    const len = Math.floor(c.sampleRate * 2);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    if (nodes) {
      try { nodes.src.stop(); } catch (e) {}
      try { nodes.src.disconnect(); } catch (e) {}
      try { nodes.gain.disconnect(); } catch (e) {}
      try { nodes.extra && nodes.extra.disconnect(); } catch (e) {}
      nodes = null;
    }
  }

  function build(kind) {
    const c = ctx();
    if (!c) return null;
    const src = c.createBufferSource();
    src.buffer = getNoise(c);
    src.loop = true;

    const gain = c.createGain();
    gain.gain.value = 0;

    let extra = null;

    if (kind === 'hiss') {
      // 磁带沙沙：宽带噪声 + 轻微高频提亮
      const hp = c.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 2200;
      const pk = c.createBiquadFilter();
      pk.type = 'peaking'; pk.frequency.value = 5200; pk.gain.value = 5; pk.Q.value = 0.8;
      src.connect(hp); hp.connect(pk); pk.connect(gain);
      gain.gain.value = 0.028;
    } else if (kind === 'rain') {
      // 雨声：低通噪声 + 缓慢起伏
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 1600; lp.Q.value = 0.4;
      const hp = c.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 380;
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      lfo.frequency.value = 0.07; lfoGain.gain.value = 0.006;
      lfo.connect(lfoGain); lfoGain.connect(gain.gain);
      src.connect(hp); hp.connect(lp); lp.connect(gain);
      gain.gain.value = 0.022;
      extra = lfo;
    } else if (kind === 'fan') {
      // 老式电风扇：低频噪声 + 叶片规律拍频
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 1.2;
      const peak = c.createBiquadFilter();
      peak.type = 'peaking'; peak.frequency.value = 190; peak.gain.value = 9; peak.Q.value = 3;
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      lfo.type = 'triangle'; lfo.frequency.value = 11.5;   // 叶片拍频
      lfoGain.gain.value = 0.010;
      lfo.connect(lfoGain); lfoGain.connect(gain.gain);
      src.connect(lp); lp.connect(peak); peak.connect(gain);
      gain.gain.value = 0.020;
      extra = lfo;
    }

    gain.connect(c.destination);
    try { src.start(); } catch (e) {}
    if (extra) { try { extra.start(); } catch (e) {} }
    return { src, gain, extra };
  }

  function setMode(next) {
    stop();
    mode = MODES.includes(next) ? next : 'off';
    if (mode !== 'off') {
      nodes = build(mode);
      if (!nodes) mode = 'off';
    }
    updateIcon();
    return mode;
  }

  function cycle() {
    const i = MODES.indexOf(mode);
    return setMode(MODES[(i + 1) % MODES.length]);
  }

  function updateIcon() {
    const el = document.getElementById('ambienceBtn');
    if (!el) return;
    el.textContent = mode === 'off' ? '🔇' : (mode === 'hiss' ? '📼' : mode === 'rain' ? '🌧' : '🌀');
    el.title = LABEL[mode] + '（点击切换）';
    el.setAttribute('aria-label', LABEL[mode]);
  }

  root.Ambience = {
    cycle,
    setMode,
    getMode: () => mode,
    label: () => LABEL[mode],
    init() { updateIcon(); },
    _modes: MODES
  };
})(window);
