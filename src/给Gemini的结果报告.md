# 给 Gemini 的结果报告：FM 19.82 树洞电台 · 三个 Phase 落地情况

> 项目：https://github.com/27701197zack-jpg/shudong-radio
> 线上：https://27701197zack-jpg.github.io/shudong-radio/

---

## 一、总体状态

| Phase | 内容 | 状态 |
|---|---|---|
| **Phase 1** | 工程安全网 + 复古听觉触觉 | ✅ **已落地并上线**（9/9 验收 PASS） |
| **Phase 2** | 时间感知 + 听众记忆 + 推理微演出 | ✅ **已落地并上线**（14/14 验收 PASS） |
| **Phase 3** | 漂流磁带 + 纪念卡 | ⬜ **未做**（见第五节） |

线上回归：**功能 27 项 + AI 21 项 + Phase1 9 项 + Phase2 14 项 = 71 项断言全 PASS，零页面错误。**

---

## 二、Phase 1 做了什么（细节）

### 1. 低端设备内存熔断

- 启动前检测 `navigator.deviceMemory`，`< 4` 时**只加载小模型**，不加载 76MB 大模型
- 降级后由**阿喵（27MB 小模型）应答**，阿猫的位置由预设话术兜底
- 通道状态可查：`getStatus().channel` → `main` / `small` / `fallback`
- `getStatus().degraded` 会说明降级原因（例如 `deviceMemory=2,只加载小模型`）

### 2. `?debug=1` 隐藏式诊断面板

默认完全不渲染（`display:none`），只有 URL 带 `?debug=1` 才在左下角浮出半透明诊断条：

```
channel  main   status ready   backend WASM
first    1240 ms   degraded -
guard    海阔天空:客服腔(0.31)  情人:复读(0.78)
```

- 通道 / 状态 / 后端
- **WASM 首字耗时**（ms）
- **质量守卫的拦截原因 + Jaccard 重合度分数**

### 3. 环境底噪层（纯代码合成，零音频文件）

新增 `ambience.js`，复用单例 `getSharedAudioCtx()`，**没有第二个 AudioContext**：

| 档 | 合成方式 |
|---|---|
| 磁带沙沙底噪 | 白噪声 → 高通 2.2kHz → 5.2kHz 峰化，gain 0.028 |
| 深夜雨声 | 白噪声 → 高通 380Hz → 低通 1.6kHz + 0.07Hz LFO 起伏，gain 0.022 |
| 老式电风扇 | 白噪声 → 低通 420Hz → 190Hz 峰化 + 11.5Hz 三角波拍频（叶片声），gain 0.020 |

顶栏调频栏右侧有个像素小图标，点击循环 `关 → 磁带底噪 → 雨声 → 电风扇`。
**切换时 32 和弦演奏不中断**（已加断言）。

### 4. 物理卡带手感

- 长按 Walkman 的 `◀◀`：`setTempo(×2.6)` + 一条带通滤波（Q=7）的锯齿波啸叫，音高由 16Hz 方波 LFO 上下扫 → Walkman 倒带的「啾啾」声；原声同时压到 0.2
- 松手：停止啸叫、`setTempo` 恢复、master 音量回 0.78
- 节点 C 播完时，卡带本体加 `flipping` class 触发 A/B 面翻面微动效（1.15s）

> 实现取舍：没有把滤波器插进引擎的 master→compressor→destination 链路（引擎没暴露 compressor 节点，插进去难还原）。改成「压低原声 + 并联啸叫层」，听感等价且不破坏压缩链路。

### 5. 推理微演出

Worker 在算的时候：顶部播音室 SVG 的**麦克风红灯**（`#micLight`）微闪、**监听电平条**（`#studioLevel`）四条轻跳；吐字结束或中断即恢复。

---

## 三、Phase 2 做了什么（细节）

### 1. 真实时间感知

`getTimeSlot()` 按 `new Date().getHours()` 分四档：

| 档 | 时段 | 语气 |
|---|---|---|
| `day` | 06:00–18:00 | 白天调侃摸鱼 |
| `evening` | 18:00–22:00 | 下班路上的松弛 |
| `night` | 22:00–00:30 | 电台本色，安静 |
| `late` | 00:30–06:00 | 更轻更慢，不催人 |

时段文案放在 `persona-config.js` 的 `timeSlots` 里（由 `src/sync_persona.py` 从 `src/persona-texts.json` 灌入）：

```js
timeSlots: {
  day: { label, hostOpening, cohostOpening, hostFallbacks[], cohostFallbacks[] },
  evening: {...}, night: {...}, late: {...}
}
```

**兜底话术现在优先用时段池**，没有才退回通用池。

### 2. 听众轻量记忆档案（纯 localStorage）

新增 `memory.js`，key `fm1982.treehole.memory`，**不上传、不出本机**：

```js
{
  visits: 3, lastVisit: 1757..., tapesFinished: 12,
  dims: { 爱人: 5, 理想: 3, 朋友: 2 },
  guessed: { 海阔天空: 2, 水手: 1 },
  lastTopic: '小时候的收音机',
  birthYear: 1985
}
```

- **二次回访接话**：回头客打开页面，阿猫开场自动带一句：
  > 「又来啦。上次你说到「小时候的收音机」，后来怎么样了？」
  > 「3天没来了吧。老样子，还是爱听点爱人的。」
- **ageHook 激活**：单次会话聊满 3 轮、且还没记年代时，阿猫顺口问一句「对了老伙计，你是哪一年出生的呀？80 几年的？」
  - 听众回答后自动解析并存档：认得 `1985` / `85年` / `八五年` / `80后` / `90后`
  - 存下 `birthYear` 后就能算出年龄段（`pre_memory_0_6` / `school_7_14` / `youth_15_22` / `adulthood_23_plus`）
  - **已经记了年代就不再问**（不会反复追问）

### 3. 顺手修的一个隐患

`cdn.tailwindcss.com` 原本是**阻塞式脚本** —— CDN 一慢，**下面所有脚本一起卡住**，整页像坏了。已改成 `defer`：页面先活起来，样式随后补上。

---

## 四、这轮新加的文件与测试

| 文件 | 作用 |
|---|---|
| `ambience.js` | 环境底噪（纯代码合成） |
| `memory.js` | 听众记忆档案（localStorage） |
| `src/sync_persona.py` | 把 `persona-texts.json` 灌进 `persona-config.js`（含时段文案） |
| `src/test-phase1.js` | Phase 1 验收，9 项 |
| `src/test-phase2.js` | Phase 2 验收，14 项 |

跑法：

```bash
cd src
node cdp-test.js "http://127.0.0.1:8899/index.html?debug=1" 60000 test-phase1.js
node cdp-test.js "http://127.0.0.1:8899/index.html" 90000 test-phase2.js
```

---

## 五、Phase 3 还没做 —— 需要你确认两件事

「漂流磁带 URL 传情」和「深夜磁带纪念卡 Canvas」都还没实现，因为有几个设计点我不敢替你拍板：

### 1. 分享链接的落点

- **方案 A**：用 URL Hash（`#tape=034&note=xxx`）—— 不经过任何后端，纯静态，符合红线。但 **note 里的悄悄话会直接暴露在链接里**，点开就能看到原文
- **方案 B**：note 不放进链接，只放 `#tape=034`，把悄悄话存在**本地 localStorage**，由**送出方**把这张卡（Canvas 图片）发给对方，对方收到的是图片
- **方案 C**：两者都做：链接带 note（明文）+ 同时生成纪念卡图片

**请确认：悄悄话是要「对方打开链接就能看到」，还是「只做成图片传递」？** 这决定了 Hash 里放不放 note。

### 2. 纪念卡的画面规格

我准备画的是：竖版像素卡带，磁带编号 + 当晚 bubble（或听众自己写的一句）+ 日期 + 电台网址。
需要你定：

- **尺寸**：建议 `720 × 1080`（手机分享友好），还是要更接近老唱片的 `640 × 960`？
- **风格**：像素卡带（复古游戏风）/ 35mm 暗房风（胶片边框 + 颗粒噪点）？还是两种都出？
- **背景**：纯深色底（#0d1117 一类），还是用当晚气泡里的意象做个简单图形？

### 3. 一个我建议加的收尾

现在 58 盘磁带的「送出人」信息完全没有 —— 漂流磁带是「某个人给你点了一盘带子」，但听众不知道是谁。
要不要在曲库里给每盘磁带配一个**虚构的「点带人」**（比如「楼上那个听《鬼迷心窍》听到哭的老伙计」）？
这会让漂流磁带有人情味，代价是曲库数据要加一列。

---

## 六、给你留的文案口子

这轮所有文案都集中在两个地方，改文案不用碰代码：

| 文件 | 内容 |
|---|---|
| `src/persona-texts.json` | 台词池 + 四个时段文案（`sync_persona.py` 灌进 `persona-config.js`） |
| `src/bubble_overrides.json` | 58 条磁带气泡（`merge_answers.py` 套进 `songs.json`，`sync_songs.py` 灌进 `index.html`） |

跑一次 `sync_persona.py` + `merge_answers.py` + `sync_songs.py` 就全部生效。

**如果 Phase 3 要开工，等你对上面两个问题的答复。**
