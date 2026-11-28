/**
 * FM 19.82 · 树洞电台 —— 端侧模型 Worker
 *
 * 为什么要单独开 Worker：
 *   ONNX 推理是同步的 CPU 计算，如果跑在主线程上，会把主线程卡死，
 *   磁带的 Web Audio 定时调度跟着停 → 演奏出现断音。
 *   放进 Worker 之后，主线程始终空闲，演奏不会断。
 *
 * 一个实例只加载一个模型（host / cohost 各一个实例），
 * 跨实例的「同一时刻只跑一个模型」由主线程调度器串行化；
 * 本文件内部也保留了一把锁，防止单个实例内并发。
 *
 * 协议：
 *   ← { type:'boot',     spec:{ key, url, dtype, device } }
 *   → { type:'ready',    which, backend, loadMs }
 *   → { type:'bootError',which, message }
 *   → { type:'libRetry', attempt, message }
 *   ← { type:'generate', id, engine, messages, maxNewTokens, temperature, topP, repetitionPenalty }
 *   → { type:'token',   id, text }
 *   → { type:'done',     id, text, which }
 *   → { type:'error',    id, message }
 *   ← { type:'abort' }
 */

let T = null;
const pipes = {};      // engine -> { pipeline, key }
let chain = Promise.resolve();   // 串行推理锁
let aborted = false;

async function getLib() {
  if (!T) {
    // CDN 偶尔会抖一下，导入失败一次整个端侧 AI 就废了 —— 这里重试三次
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        T = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
        break;
      } catch (e) {
        lastErr = e;
        self.postMessage({ type: 'libRetry', attempt, message: String((e && e.message) || e) });
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    if (!T) throw lastErr || new Error('transformers.js 导入失败');
    if (T.env) {
      T.env.allowLocalModels = true;
      T.env.allowRemoteModels = false;
      T.env.useBrowserCache = true;
    }
  }
  return T;
}

async function boot(spec) {
  const t0 = Date.now();
  const L = await getLib();
  const g = await L.pipeline('text-generation', spec.url, {
    dtype: spec.dtype,
    device: spec.device
  });
  pipes[spec.engine] = { pipeline: g, key: spec.key };
  self.postMessage({
    type: 'ready', which: spec.key, engine: spec.engine,
    backend: spec.device, loadMs: Date.now() - t0
  });
}

async function runGenerate(msg) {
  const slot = pipes[msg.engine] || pipes.main || pipes.small;
  if (!slot) {
    self.postMessage({ type: 'error', id: msg.id, message: '模型未就绪' });
    return;
  }
  const L = T;
  const pipe = slot.pipeline;
  let streamed = '';
  const streamer = new L.TextStreamer(pipe.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (t) => {
      if (aborted) return;
      streamed += t;
      self.postMessage({ type: 'token', id: msg.id, text: t });
    }
  });
  try {
    const out = await pipe(msg.messages, {
      max_new_tokens: msg.maxNewTokens,
      do_sample: true,
      temperature: msg.temperature,
      top_p: msg.topP,
      repetition_penalty: msg.repetitionPenalty,
      return_full_text: false,
      streamer: streamer
    });
    let final = streamed;
    if (!final && Array.isArray(out) && out[0]) {
      const g = out[0].generated_text;
      final = (typeof g === 'string') ? g : ((g && g.at(-1) && g.at(-1).content) || '');
    }
    self.postMessage({ type: 'done', id: msg.id, text: final, which: slot.key });
  } catch (e) {
    self.postMessage({ type: 'error', id: msg.id, message: String((e && e.message) || e) });
  }
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'boot') {
    boot(m.spec).catch((e) => {
      self.postMessage({ type: 'bootError', which: m.spec.key, message: String((e && e.message) || e) });
    });
  } else if (m.type === 'generate') {
    // 串行锁：同一时刻只跑一个推理
    chain = chain.then(() => runGenerate(m)).catch(() => {});
  } else if (m.type === 'abort') {
    aborted = true;
    setTimeout(function () { aborted = false; }, 500);
  }
};
