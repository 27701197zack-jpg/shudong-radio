# FM 19.82 · 树洞电台 —— 工程交接说明

> 写给 Jasmine：这是一份「现状 + 方案 + 已踩的坑 + 需要你帮忙的问题」的完整交代。
> 所有结论都带实测数据，不是推测。看完可以直接回我编号问题。

---

## 一、这是什么

一个**单文件网页**：80 后的深夜电台。底部是一台老式随身听（Walkman），磁带架上 58 盘老歌；
点开一盘会真的用 32 声部引擎演奏出来，磁带贴纸上写一句线索让你猜歌名；
猜中之后可以跟电台主播聊天。

**线上**：https://27701197zack-jpg.github.io/shudong-radio/
**仓库**：https://github.com/27701197zack-jpg/shudong-radio

两条产品线：
1. **32 和弦引擎** —— 58 盘磁带每盘一首完整的 32 声部编曲，浏览器实时合成
2. **端侧 AI 陪聊** —— 浏览器里跑一个 MiniMind2 小模型，替代原来预设的对话脚本

---

## 二、工程结构

```
index.html                 成品（3100 行，自包含；含 UI + 全部曲库数据 + 32和弦引擎）
ai-worker.js               端侧模型 Worker（114 行）★ 新增
models/
  minimind2-onnx/          大模型  76.1 MB（0.1B，85M 参数）
  minimind2-small-onnx/    小模型  27.0 MB（25.8M 参数）★ 新增
src/
  build.py                 曲库构建：乐谱目录 → index.html（打补丁式改写 radio.src.html）
  build_onnx_model.py      模型构建：HF 权重 → 带 KV cache 的 ONNX → 4-bit 量化 ★ 新增
  export_with_cache.py     带 KV cache 的 ONNX 导出（optimum 不支持，自己写的）★ 新增
  export_onnx_q4.py        4-bit 量化（旧方案，已被 build_onnx_model.py 取代）
  merge_answers.py         合并 Gemini 的线索/钩子答案 + 7 道校验
  merge_bubbles.py         合并 Gemini 的气泡答案 + 5 道校验
  gen_questions.py         生成给 Gemini 的线索问题清单
  gen_bubbles.py           生成给 Gemini 的气泡问题清单
  songs.json               58 首的文案库（clue/hint/hooks/bubble/keywords）
  clue_overrides.json      手工修正表（不污染 Gemini 原始答案）
  clue_syntax.json         58 首的句式预分配（10 种，避免整排一个腔调）
  song_dimensions.json     每首的底色维度（理想/爱人/朋友/亲人/自己/多维）
  test-inject.js           功能断言（26 项，真实 Chrome 跑）
  test-ai-module.js        AI 模块断言（8 项）★ 新增
  cdp-test.js              CDP 测试驱动（真实 Chrome，可直接注入线上页面测）
  shot.js                  截图工具
  radio.src.html           原始树洞电台（未改动，可回溯）
  player.src.html          原始 32和弦播放器
```

---

## 三、已完成

### 3.1 32 和弦引擎（早前完成）

- 删掉原网页自制的合成器（`BASE_FREQ` / `KEY_SCALES` / `KEY_CHORDS` / `play32PolyStep`），
  换成真正的 `chord32.js`：6 轨 / 32 声部上限 / 声部抢占 / 防削波压缩器
- 曲库从 42 首手写音级 + 410 首数字串伪简谱（460 首），换成 **58 首真谱**
  （每个 `.md` 就是一首 32chord-md/1.1 乐谱）
- 修了原页面一个崩溃：打字动画共用 `state.typingTimer` / `state.finishCallback`，
  两条消息同时打字会互相踩，老定时器活下来后回调已置空 → `TypeError`

### 3.2 文案流水线（Gemini 批量产出，我负责校验）

| 字段 | 作用 | 约束 |
|---|---|---|
| `clue` | 磁带贴纸上的线索 | ≤22 字；含「那年他几岁」+ 年代场景；**禁出现歌名/艺人/歌词** |
| `hint` | 用户说"没听出来"时给的提示 | 可点歌名/歌手/一句歌词 |
| `hooks[0]` | 猜中后的第一句 | **人生维度推理**：不把意象写死，拆成朋友/爱人/亲人/理想/事业反问 |
| `hooks[1]` | 第二句 | 具体场景/物件追问 |
| `bubble` | 磁带转动时飘出的一句 | 不复述线索、不复述追问、不客套、直接说事 |

线索刻意**不引歌词**，而是写「1982 年生的人在那一年几岁、在干什么」——
歌从 1979 到 2013 年横跨，同一个人听它们时从「还没出生」到 31 岁都有，这条生命线才是集体记忆。

`merge_answers.py` 会拦下：缺歌 / 文件名对不上 / clue 超 22 字 / **clue 剧透歌名或艺人** /
clue 没有年龄线索 / hint 空 / hooks 少于 2 句 / bubble 为空、客套、复述线索或复述追问。

### 3.3 端侧模型（本次重点）

**目录结构**（兼容 `@huggingface/transformers@3`，`dtype:'q4'` → `onnx/model_q4.onnx`）：

```
models/minimind2-onnx/
  config.json  generation_config.json  tokenizer.json
  tokenizer_config.json  special_tokens_map.json  chat_template.jinja
  onnx/model_q4.onnx        76.1 MB
```

- 底模：`jingyaogong/MiniMind2`（0.1B）
- 4-bit 量化：**MatMulNBits**（`QuantFormat.QOperator`），block_size=64
- 单文件 76.1 MB，低于 GitHub 单文件 100 MB 硬限制（push 只有「建议 <50MB」的 warning）

---

## 四、关键技术结论（踩坑清单，请重点看这部分）

### 4.1 三个候选模型的实测对照

| 模型 | 参数 | PyTorch 直接推理 | 结论 |
|---|---|---|---|
| `C10X/qwen_finetune_16biv2t` | 25.8M | `'The user is: "I'm going to the Mean Steps…'`（英文垃圾+死循环） | ❌ 权重已损坏 |
| `jingyaogong/MiniMind2-Small` | 25.8M | 中文通顺，但**完全不响应 system prompt**（一直说"作为一个AI助手…"） | ⚠️ 只能兜底 |
| `jingyaogong/MiniMind2` | 85M | 中文通顺 **且会响应 system prompt** | ✅ 主力 |

> 我一开始用了 C10X 那个（因为附件给的就是它），实测是坏的。已换官方 0.1B。
> 这条结论请复核：C10X 的 README 写着 "Finetuned from model: jingyaogong/MiniMind2-Small"，
> 但它的权重与基座差异巨大且输出退化，怀疑 Unsloth 合并或训练环节出了问题。

### 4.2 onnxruntime 版本矩阵（4-bit 动态量化这条路基本走不通）

| ORT 版本 | `QuantType.QUInt4` | `quantize_dynamic` 输出 | 能否被 onnxruntime-web 加载 |
|---|---|---|---|
| 1.16 / 1.17 / 1.18 | 不存在 | — | — |
| 1.19 / 1.20 | 有 | `MatMulInteger(uint4)` | ❌ 图校验直接拒：`Type 'tensor(uint4)' ... is invalid` |
| 1.21 | 有 | 同上 | ❌ 同上 |
| 1.32 | 有 | **直接报错**：`Quantized weights ... must be 8-bit before packing as 4-bit values` | ❌ |

**最终方案**：`matmul_nbits_quantizer.MatMulNBitsQuantizer(bits=4, quant_format=QuantFormat.QOperator)`
→ 产出 `MatMulNBits` 算子，onnxruntime-web 可加载。

⚠️ 另外：`quant_pre_process`（symbolic shape inference）在 ORT 1.19 上会抛
`TypeError: object of type 'NoneType' has no len()`，所以我们的流程**跳过 pre_process**。

### 4.3 transformers.js v3 的 ONNX 契约（花时间最多的地方）

**必须带 KV cache**，IO 命名必须严格对齐：

```
输入: input_ids, attention_mask, position_ids,
      past_key_values.{i}.key, past_key_values.{i}.value     (i = 0..num_hidden_layers-1)
输出: logits, present.{i}.key, present.{i}.value
```

- **optimum 的 `LlamaOnnxConfig` 不支持导出 with-past 变体**（`_variant='with_past'` 直接报
  `The variant with_past is not supported for the ONNX config LlamaOnnxConfig`），
  所以 `src/export_with_cache.py` 是自己写的 `torch.onnx.export` 封装
- 导出时 `dynamic_axes` 必须覆盖 **past 的序列维**（`past_key_values.{i}.key` 的 dim 2），
  否则会被固定成导出时的样例长度（3），transformers.js 首次调用传空 past（长度 0）就炸
- **opset 必须 ≥ 21**（int4 要求），用 opset 17 导出时 ORT 会强制升版并导致
  `ReduceMean` 的 `axes` 属性不兼容 → `Unrecognized attribute: axes for operator ReduceMean`
- **`chat_template` 要内嵌进 `tokenizer_config.json`**。
  transformers.js 只从 `tokenizer_config.json` 的 `chat_template` 字段读，
  **不读** 独立的 `chat_template.jinja` 文件（那是给 HF 侧工具用的）
- **模型路径必须是相对路径**。给绝对 URL（如 `https://host/models/xxx`）时，
  transformers.js 会判定为"远程模型"，在 `allowRemoteModels=false` 下直接拒绝：
  `env.allowRemoteModels=false, but attempted to load a remote file from: ...`

### 4.4 WebGPU 后端跑不了 int4（表现为乱码，不是报错）

| 后端 | 量化格式 | 结果 |
|---|---|---|
| WebGPU | BlockQ4（`DequantizeLinear`） | **静默算错**，输出乱码（`郁缩�姜布ident�到了…`） |
| WebGPU | MatMulNBits | 明确报错 `Kernel "[MatMulNBits] ... failed. Error: cannot convert shape` |
| WASM | 两种格式都正常 | ✅ |

onnxruntime-web 的 WebGPU EP 目前不完整支持 int4 kernel。
已在 `index.html` 的 `detectDevice()` 里让 `q4` 直接返回 `'wasm'`（只改后端选择，未动 UI）。

### 4.5 Worker 的两个坑

- **必须用真实文件，不能用 Blob URL**。Chrome 的 blob module worker 里
  `import()` 外部 ESM 会失败：`Failed to fetch dynamically imported module`
  → 改成真实的 `ai-worker.js`，`new Worker('./ai-worker.js', {type:'module'})`
- **CDN 偶尔会抖**。同一段代码在主线程能 import 成功、在 worker 里失败，
  冷启动复测又能成功 —— 判断为偶发网络问题。
  已在 worker 里对 `import()` 加了 3 次重试（退避 1.5s/3s/4.5s）

### 4.6 其他

- **AudioContext 必须单例**。UI 音效和 32 和弦引擎各开一个 `AudioContext` 时，
  Chrome 里**只有第一个拿得到音频时钟**，第二个卡住 → 表现为"磁带在转但没声音"。
  现在全页共用一个（`getSharedAudioCtx()`）
- **播放必须在用户手势里 `resume()`**，否则音频时钟不推进
- **headless Chrome 不能用来验音频**。本机 headless 下 `ctx.currentTime` 恒为 0，
  官方原始播放器也一样 —— 是环境问题不是代码问题。
  所有测试都用**真实 Chrome + CDP**（`src/cdp-test.js`）

---

## 五、本轮（最新一轮）改动与验证结果

### 5.1 改了什么

| 改动 | 目的 |
|---|---|
| **推理搬进 Web Worker** | 推理时主线程不被阻塞 → **磁带演奏不断** |
| **一大一小渐进加载** | 小模型（27MB）先就绪先用；大模型（76MB）后台加载，好了自动换上 |
| **system prompt 重写** | 明确它是个电台主播；要求 1–2 句、20–55 字、不灌鸡汤、不提自己是 AI |
| **跑偏拉回规则层** | 问写代码/查资料/百科/翻译/时事 → 不正经答，用电台腔把话头递回去 |
| **回复质量守卫** | 命中客服腔/助手腔/训练语料残渣 → 退回原版树洞话术 |
| **开场白加留白钩子** | 第三句引导"先挑两盘完整的听会儿"，给模型加载腾时间 |

### 5.2 实测结果（真实 Chrome，本地 http 服务）

```
PASS | 模型就绪 | {"status":"ready","backend":"WASM","model":"small"} 20.5s
PASS | 小模型先上位 | 当前模型=small
PASS | 跑题被拉回电台 | "这个我还真答不上来，播音室今晚不干这个。倒是你——是不是又跟这些东西较上劲了？"
PASS | 推理期间主线程未被阻塞 | 179 ticks / 期望 ~180（推理 7.2s）
PASS | 推理期间磁带演奏持续推进 | beat 2.69 → 16.12   ← 演奏没停
PASS | 生成的是中文回复 | "你好！很高兴看到您的状态正在日新月替，感谢您的反馈。"
PASS | 开场白含留白引导
PASS | 客服腔回复被守卫拦下 | "这段旋律还转着呢。你要是心里有点什么，我这就认真听着。"
PASS | 推理时主线程不卡 | 159 ticks / 期望~159
PASS | 推理时磁带演奏推进 | beat 1.52 → 10.02
--- 页面错误 (无) ---
```

加载耗时：小模型 **14–20s**；大模型首次约 **55s**（76MB ÷ 1.4MB/s），之后走浏览器缓存。

---

## 六、还存在的问题（希望 Jasmine 帮忙看看）

### 问题 1：模型质量不够（最核心）

**现象**：0.1B base 模型做"中文电台主播陪聊"很吃力。实测输出：

| 输入 | 输出 | 是否放行 |
|---|---|---|
| 我今天有点累。 | 「你好！很高兴看到您的状态正在日新月替，感谢您的反馈。」 | 守卫拦下 ✓ |
| 这首歌是谁唱的？ | 「目前我没有关于歌曲的音乐版本或历史信息，也无法找到它的主演信息…」 | 守卫拦下 ✓ |
| 我今天有点累。 | 「在这20000首歌曲中，我们以"Clounge"为例，让我们开始"Cloun Le Go to th」 | 守卫拦下 ✓（串训练语料） |

**现在的应对**：质量守卫（黑名单 + 「您」字 + 长度 + 英文单词数）+ 退回预设树洞话术。

**想问 Jasmine**：
1. **有没有更合适的中文小模型**？要求 ≤ 100MB 能塞进 GitHub、能在浏览器 WASM 跑、
   中文对话能力明显强于 {{SECRET_k6wh3fak}} 0.1B。MiniMind2 系列之外还有推荐吗？
   （比如 Qwen2.5-0.5B / SmolLM2-360M / MiniCPM 之类，但要有 ONNX 导出可行性）
2. **{{SECRET_k6wh3fak}} 有没有更好的权重**？官方 repo 里 `model.safetensors` 有多个版本吗？
   有没有 SFT 质量更高的 checkpoint（比如 `{{SECRET_k6wh3fak}}-Small` 之外、或某个 chat/instruct 变体）？
3. **prompt 还能怎么改**？现在 ~250 字，0.1B 对长 prompt 遵循度差。
   有没有更适合小模型的「角色 + 格式」写法？或者用 few-shot 给 2–3 个示例比讲规则有效？
4. **中文小模型的 system prompt 有没有已知最佳实践**（比如必须写"用第二人称你"、
   禁止列表、给输出示例、限制长度用数字还是示例）？

### 问题 2：小模型到底该不该真用

现在的设计是"小的先上位、大的好了再换"。但 25.8M 那个的输出基本全被守卫拦下，
等于**体验上还是预设话术**，只是多花了一次推理时间。

**想问 Jasmine**：
- 有没有更划算的做法？比如：
  (a) 小模型**只用来预热下载**（把大模型权重提前拉进缓存），对话仍走预设话术；
  (b) 小模型**只做「歌词/歌名补全」这类窄任务**，不负责陪聊；
  (c) 就是现在这样，小模型兜底 + 守卫，大模型接管；
  (d) 别的？
- 从产品体感看，"55 秒后 AI 才上线" 这个等待期，有没有什么设计能让它不显得长？

### 问题 3：质量守卫的启发式够不够稳

现在的规则：
```
BAD_REPLY: 感谢您的反馈 | 很高兴(为您|能够|看到|帮助) | 有什么我可以帮您 | 作为AI/助手
            | 日新月异 | 敬请 | 让我们开始 | 作为例子 | 参考版权 | 在这N首 | 歌曲中 | 专辑中
            | 我(没有|无法|不能)(关于|找到|提供) | 根据您提供 | 您是否 | 此外 | 另请 | 如有其他
            | 请随时 | 欢迎随时 | 我的功能 | 远小于
另外：含「您」→ 拦；长度 > 60 → 拦；中文标点为 0 → 拦；英文单词 ≥ 2 个 → 拦（歌名/歌手名除外）
```

**想问 Jasmine**：
- 这套黑名单里**漏了哪些常见的「助手腔」句式**？（中文小模型常见的跑偏模式）
- 「用『您』就是助手腔」这个判据可靠吗？会不会误杀正常的中文回复？
- 有没有更稳的**判别方法**？比如用一个廉价的小模型/规则先做一次「这句话像不像电台主播」的判别？
  （我们已经有 25.8M 的小模型闲置着，拿来当判别器？）
- 误杀率怎么估？我们现在**没有**「这句到底好不好」的标注集，
  能不能搞一套几十条的正/负样本，用来回归测试守卫规则？

### 问题 4：跑偏拉回的规则覆盖度

现在只有 3 条正则（技术 / 百科实用 / 问你是谁），命中就直接返回预设回复、不走模型。

**想问 Jasmine**：
- 还有哪些**提问类型**会被 0.1B 答得很糟、值得提前拦掉？
  （常识问答 / 数学计算 / 时事新闻 / 翻译 / 写代码 / 查快递 / 医疗法律建议 / 情绪危机 …）
- 「问的是这首歌」和「问的是不相干的事」怎么区分更准？
  现在用「文本里含歌名/艺人」或「这首歌/这盘/谁唱/哪年」这类关键词。
- **情绪危机**（自伤、抑郁、想死）这类要不要**强制**走预设的求助话术、绝不交给模型？
  这是安全红线，我倾向强制，但想听听你的意见和具体话术建议。

### 问题 5：工程层面的两个小疑问

- `src/export_with_cache.py` 里为了避开 transformers 4.57 的 `DynamicCache` 在
  TorchScript 追踪时炸掉（`IndexError: unordered_map::at: key not found`），
  导出用的 venv 锁在 **transformers 4.46.3 + Python 3.12**。
  有没有更干净的姿势（比如 4.57 下用 `cache_position` 或手动实现 KV）？
  现在导出 venv 和量化 venv 是分开的（`.venv-exp2` / `.venv-export`），有点笨重。
- ONNX 导出的 `opset=21`、`dynamo=False`（legacy TorchScript exporter），
  torch 2.15 已经把 `torch.export` 设为默认。切到新导出器会不会更好？
  我试过 `dynamo=True`，它要求 `dynamic_shapes` 而不是 `dynamic_axes`。

---

## 七、复现与验证

```bash
cd /Users/zackpi/PI/work/publish

# 本地起服务（模型需要 http，不能用 file://）
python3 -m http.server 8899 --directory . &

# 功能断言（26 项）
node src/cdp-test.js "http://127.0.0.1:8899/index.html" 15000 src/test-inject.js

# AI 模块断言（8 项）
node src/cdp-test.js "http://127.0.0.1:8899/index.html" 220000 src/test-ai-module.js

# 截图
node src/shot.js "http://127.0.0.1:8899/index.html" out.png 5000

# 重新构建曲库（改了 songs.json 之后）
python3 src/build.py

# 重新构建模型（改了权重/量化参数之后）
.venv-exp2/bin/python src/build_onnx_model.py --src /tmp/mm2-01b --name minimind2-onnx --block-size 64
.venv-exp2/bin/python src/build_onnx_model.py --src /tmp/mm2-small --name minimind2-small-onnx --block-size 64
```

> `cdp-test.js` 的第三个参数可以直接传测试脚本的路径，用来**对线上页面做同样的断言**
> （它会把脚本 eval 进页面，不需要改文件）。

---

## 八、当前未提交的工作

```
M  index.html                  AI 模块重写（Worker / 双模型 / 新 prompt / 守卫 / 开场白留白）
M  src/cdp-test.js             加了控制台抓取 + 真实点击注入
?? ai-worker.js                端侧模型 Worker
?? models/minimind2-small-onnx/ 小模型
?? src/build_onnx_model.py     模型构建流水线
?? src/test-ai-module.js       AI 模块断言
```

等 Jasmine 的意见回来再一起提交，免得改两遍。

---

## 九、最后

- 目前**引擎、曲库、58 首文案、模型产物、线上部署**都已完成并验证过；
  这一轮在改的是「AI 陪聊」这一层的体验（演奏不断 / 主持人人格 / 跑偏拉回 / 大小模型渐进）。
- 如果你只想先看一个东西：**跑一下 §7 的 AI 模块断言**，那 8 条 PASS 就是这轮改动的全部意义。
- 优先级上我排序是：**问题 1（模型质量）> 问题 4（跑偏拉回与安全红线）> 问题 2（小模型定位）> 问题 3（守卫规则）> 问题 5（工程细节）**。
  如果时间有限，先回问题 1 和 4 就够我把这一轮收尾了。
