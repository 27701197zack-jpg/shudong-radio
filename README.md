# FM 19.82 · 树洞电台（32 和弦版）

> 致 80 后的夜。一个单文件网页：抽出老式随身听里的磁带，放的是八九十年代的老歌，
> 磁带贴纸上写着一句线索，**你得靠这句话猜出歌名**。

🎧 **在线试玩：** <https://27701197zack-jpg.github.io/shudong-radio/>

零依赖、零构建，双击 `index.html` 就能玩。

---

## 是什么

| | |
|---|---|
| **58 盘真磁带** | 每盘一首 32 和弦编曲，MIDI 级别的完整谱，不是采样播放 |
| **真 32 声部引擎** | 6 条轨（主旋律/铃音/和弦/琶音/贝斯/鼓组）、32 声部上限、声部抢占、防削波压缩器 |
| **自包含单文件** | 引擎、58 份完整乐谱、文案全部内联在一个 HTML 里 |
| **猜歌 + 树洞对话** | 猜对了，主播会跟你聊聊这首歌在你生命里的那个位置 |

## 线索是怎么写的

**听众锚点：1982 年生。** 歌从 1979 年到 2013 年，同一个人在它们出生时的年龄
从「还没出生」到 31 岁都有 —— 这条生命线才是 80 后真正的集体记忆。

| 位置 | 它说什么 | 例（《山丘》） |
|---|---|---|
| **贴纸上的线索** | 那年他在干什么 —— 场景、年代、物证 | 「三十出头那几年，加班夜归的路上」 |
| **追问第一句** | 我问你什么 —— 人生维度反问 | 「歌里的『山丘』对应着朋友、爱人、亲人、理想还是事业？」 |
| **气泡** | 我对这歌的判断 —— 一句态度 | 「年轻时听着嫌啰嗦，三十岁后走过几道坎，才发现山后面还有山。」 |

线索刻意不写歌名、不写艺人、不引歌词原句 —— 剧透了就没得猜了。
线索句式统一预先分配 10 种（年龄+动作 / 年龄+场所 / 年龄+时代坐标 / 物证 /
生活处境 / 感官记忆 / 时间点+关系 / 反常识错位 / 柜台货架 / 直接说事），
58 首摊开，避免整排贴纸读起来像同一句话。

## 曲库

| # | 线索 | → |
|---|---|---|
| 001 | 十岁那年满街放港乐，你第一次听它 | 不再犹豫 |
| 008 | 你妈在厨房做饭，客厅录音机响着它 | 真的爱你 |
| 011 | 你还没记事它就唱过了，听懂时已长大 | 风继续吹 |
| 016 | 十五岁那年香港回归，你躺在床上听随身听 | 人间 |
| 018 | 高中晚自习下课踩着单车 | 红豆 |
| 025 | 三十出头那几年，加班夜归的路上 | 山丘 |
| 041 | 毕业纪念册传了一圈，大家一起唱这首 | 朋友 |
| 049 | 十八岁那年千禧年将至，KTV里唱得哑嗓子 | 后来 |
| 055 | 和发小在院子里疯跑，跟着喊那几声 | Amani |
| … | | 共 58 首 |

完整清单见 [`src/songs.json`](src/songs.json)。

## 怎么重新构建

`src/` 是完整工程，`index.html` 是产物。

```bash
cd src
python3 build.py                              # 读 ~/Desktop/未命名文件夹，重建 ../index.html
python3 build.py <乐谱文件夹> <输出文件>
```

**往乐谱文件夹里丢新的 `.md` 文件，重跑一次 `build.py` 就能加新歌。**
每个 `.md` 就是一首 32 和弦 MD 乐谱（`32chord-md/1.1`）。

### 文案流水线

文案由 Gemini 批量产出，本仓库只做合并 + 校验 + 验收：

```
src/gemini-questions.md  ──Gemini──▶  答案.json
                                          ↓  merge_answers.py   （校验 + 手工修正）
src/gemini-bubbles.md      ──Gemini──▶  气泡.json
                                          ↓  merge_bubbles.py
                                        songs.json
                                          ↓  build.py
                                       index.html
```

- `merge_answers.py` 拦下：缺歌 / 文件名对不上 / 线索超 22 字 / **线索剧透歌名或艺人** /
  线索没有年代信号 / 提示为空 / 追问少于 2 句 / **气泡为空、客套、复述线索或复述追问**
- `clue_overrides.json` —— 手工修正表，不污染 Gemini 的原始答案，每条都记着为什么改
- `clue_syntax.json` —— 58 首的句式预分配
- `song_dimensions.json` —— 每首的底色维度

### 测试

```bash
cd src
node cdp-test.js "file:///绝对路径/index.html" 15000   # 真实 Chrome 跑 26 项断言
node shot.js     "file:///绝对路径/index.html" out.png 5000
```

> ⚠️ **必须用真实 Chrome，不能用 `--headless`。**
> 无头 Chrome 在 macOS 上音频时钟完全不走（`ctx.currentTime` 恒为 0），
> 官方原始播放器也一样 —— 是环境问题，不是代码问题。

## 技术要点

### 单例 AudioContext

UI 音效（咔哒、弹出）和 32 和弦引擎原本各开一个 `AudioContext`。
**Chrome 里只有第一个上下文拿得到音频时钟**，第二个会卡住不动 ——
表现是「磁带在转但没声音」。现在全页共用一个。

### 播放必须在用户手势里 resume

浏览器要求音频时钟只能在用户手势里启动。`startPlayback()` 显式 `ctx.resume()`，
若仍被拦截，就挂一次性的 `pointerdown / keydown / touchstart` 监听等下一次交互。

### 预编译全部乐谱

页面加载后把 58 份 MD 全部编译一遍（约 600ms），卡带架上能直接显示真实小节数，
装带时零延迟。用 `DOMContentLoaded` 而非 `load` 触发 —— 页面引了 tailwind CDN，
`load` 事件可能迟迟不来。

## 端侧模型（models/minimind2-onnx）

页面内置一个**跑在浏览器里的 MiniMind2 小模型**，用来做树洞电台的 AI 陪聊。
模型与页面同级，走相对路径 `./models/minimind2-onnx`，离线可用。

| 文件 | 说明 |
|---|---|
| `onnx/model_q4.onnx` | **76.1 MB**，4-bit 量化（MatMulNBits，block_size=64） |
| `config.json` / `generation_config.json` | 模型配置 |
| `tokenizer.json` / `tokenizer_config.json` / `special_tokens_map.json` | 分词器（`chat_template` 已内嵌进 tokenizer_config.json，transformers.js 从那里读） |
| `chat_template.jinja` | 对话模板（HF 侧工具用） |

- 底模：`jingyaogong/MiniMind2`（0.1B，LlamaForCausalLM 标准格式）
- 导出：自建流水线（`src/export_with_cache.py` → `src/export_onnx_q4.py`）
- 运行：`@huggingface/transformers@3`，`dtype: 'q4'`

### 为什么是这几个文件

transformers.js v3 按 `dtype` 决定文件名：`q4` → `onnx/model_q4.onnx`。
它要求 ONNX **带 KV cache**，且 IO 命名必须是：
输入 `input_ids / attention_mask / position_ids / past_key_values.{i}.key / past_key_values.{i}.value`，
输出 `logits / present.{i}.key / present.{i}.value`。optimum 的 Llama 配置不支持导出
with-past 变体，所以 KV cache 版是自建脚本导的（`src/export_with_cache.py`）。

### 两个踩过的坑

1. **WebGPU 后端会算错。** onnxruntime-web 的 WebGPU EP 不完整支持 int4 kernel：
   - BlockQ4（`DequantizeLinear`）→ **静默算错，输出乱码**
   - MatMulNBits → 明确报错 `cannot convert shape`
   所以 `index.html` 的 `detectDevice()` 对 `q4` 直接返回 `'wasm'`（只改后端选择，未动 UI）。

2. **ORT 1.32 的 4-bit 动态量化器有 bug**（`must be 8-bit before packing as 4-bit values`），
   且 1.19+ 的动态量化产出的是 `MatMulInteger(uint4)`，onnxruntime-web 加载不了。
   最终走 `matmul_nbits_quantizer` + `QuantFormat.QDQ`。

### 体积

单文件 76.1 MB，低于 GitHub 单文件 100 MB 硬限制（push 时只有「建议 <50MB」的 warning）。
实测从 GitHub Pages 拉取约 **55 秒**（1.4 MB/s），页面在此期间保持预设树洞模式，
模型就绪后自动切换。

## 双人电台播音室（阿猫 + 阿喵）

| | 阿猫（主播） | 阿喵（助手） |
|---|---|---|
| 模型 | `minimind2-onnx` 76.1MB（0.1B） | `minimind2-small-onnx` 27.0MB（25.8M） |
| 职责 | 控场、扣题、认真回应听众 | 附和、感叹、轻吐槽 |
| 标签色 | 暖琥珀 `var(--accent-amber)` | 薄荷绿 `var(--accent-mint)` |
| 上限 token | 64 | 20（锁死，捧哏就该短） |
| 兜底话术 | 5 条 | 5 条短捧哏 |

- **推理全在 Worker**：主线程不被 ONNX 阻塞 → **磁带演奏不断**（实测推理 3.4s 期间 beat 2.32 → 7.70 持续推进）
- **串行推理锁**：同一时刻只跑一个模型（主线程调度器 + Worker 内锁）
- **公屏记忆池**：最近 6 条，带角色标签（阿猫/阿喵/听众）
- **有限回合接力**：`autoTurnsLeft = 3`，阿猫说完停 2.2–3.2s 阿喵捧哏，聊完自动静默听歌
- **听众最高优先级**：一说话就作废旧接力、中断当前推理、切换话题
- **三层上下文注入**：今日主题 + 当前磁带 + 听众最新插话（最高权重）

### 规则层（绝不交给 0.1B 自由发挥）

| 规则 | 行为 |
|---|---|
| 情绪危机红线 | 命中 `自杀/想死/轻生/割腕/…` → 强制返回陪伴话术 + **12356** / **400-161-9995**，不进模型 |
| 歌曲事实直答 | 问歌名/歌手/年份/背景 → 由规则层拼 `answer + hint + hooks[0]` 直接答 |
| 跑题拉回 | 技术/百科/计算/医疗法律/时事 → 电台腔把话头递回去 |
| 回复质量守卫 | 客服腔·助手腔·`您`·列表体·复读机（Jaccard>0.55）→ 拦下换兜底话术 |

守卫回归样本在 `src/guard-cases.json`（正样本 10 条 + 负样本 20 条），跑 `test-ai-module.js` 自动回归。

### 重要文件

- `persona-config.js` —— **人设、台词、兜底话术全在这里**，改配置不改代码
- `ai-worker.js` —— 端侧模型 Worker（串行锁 + engine 选择 + 导入重试）

## 版权

原曲版权归原作者及出版方所有。本仓库只收录**乐谱转写与编曲实现**。
