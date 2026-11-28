# 给 Gemini 的需求（第二轮 / 返工）：台词池的口径修正

> 项目：`FM 19.82 · 树洞电台`（https://27701197zack-jpg.github.io/shudong-radio/）
> 本轮只改 `src/persona-texts.json` 里的**台词池**（不是 58 条气泡 —— 气泡已全部通过校验，一句都不用动）。
> 改动量很小：**8 句**。

---

## 一、背景

上一轮的 58 条气泡已经全部通过硬约束校验（零剧透、与钩子零重叠、字数合格），**这部分不用再动**。

但台词池里有 8 句在**人物关系和场景口径**上出了偏差。这是一台**深夜电台**——听众是通过收音机在听，不是在刷网页；台上是阿猫（主播）和阿喵（助播）两个人，不是主播和网友。

---

## 二、要改的 8 句

### 1. 「屏幕那头」—— 场景错了（1 句）

```json
"nodeB": { "cohost": [
  "…这话扎心了啊，屏幕那头的老伙计，你中招了没有？"     ← 要改
]}
```

这是电台，不是网页。听众是在收音机那头的深夜里。**不要出现「屏幕」「网页」「直播」「弹幕」「刷屏」「网友」「关注」「点赞」这类词。**

改成电波那头的说法，例如「电波那头的」「收音机那头的」「今晚听着的」。

### 2. 阿喵在公屏里用第三人称说「阿猫」（3 句）

```json
"nodeA": { "cohost": [ "阿猫你可真会挑，这盘带子一转，屋里空气都变温柔了。" ] }   ← 要改
"nodeB": { "cohost": [ "老伙计，阿猫都把话递这儿了，你心里最先蹦出谁来？" ] }        ← 要改
"nodeD": { "helper": [ "我给老伙计倒杯热茶，你和阿猫接着往下聊，我在旁边听着。" ] }  ← 要改
```

阿喵是**在播音室里的人**，她面对听众说话，不会转身指着另一个同事说「阿猫都把话递这儿了」。

**改成阿喵的视角**：她可以直接接阿猫的话、可以直接对听众说，但**不要用第三人称转述阿猫**。

### 3. 阿喵不该称听众为「老伙计」（4 句）

```json
"cohostFallbacks": [ "我也搬个小板凳坐旁边听着，老伙计你接着往下讲。" ]   ← 要改
"nodeB/cohost":     [ "老伙计，阿猫都把话递这儿了，你心里最先蹦出谁来？" ]  ← 要改
"nodeB/cohost":     [ "这话扎心了啊，屏幕那头的老伙计，你中招了没有？" ]   ← 要改
"nodeC/cohost":     [ "这盘听得真过瘾，老伙计，耳朵还没听够吧？" ]        ← 要改
"nodeD/helper":     [ "就是就是，老伙计说得太实在了，我也跟着点头。" ]    ← 要改
```

**「老伙计」是阿猫对听众的称呼**，是主播独有的亲昵。阿喵是助播，她应该用「你」，或者更轻的说法（老哥/你/诶）。

> 反例参照：阿猫的兜底话术里有一句「没关系，不用非得整理好逻辑，**老伙计**之间想到啥就聊啥。」—— 这句是对的，因为是阿猫在说。

### 4. 「真酷」过于网络感（1 句）

```json
"cohostFallbacksByDimension": { "理想": [ "别说，二十岁那会儿敢想敢冲的劲头，现在回头看真酷。" ] }  ← 要改
```

「真酷」是网络口语。这个电台的调子是**平实、克制**，换成像「带劲」「痛快」「不认输」这种更实在的说法。

---

## 三、请顺带自查的三个口径

改这 8 句时，请顺带扫一遍其余 55 句，确认没有：

| 口径 | 不要出现 |
|---|---|
| 网页/直播场景 | 屏幕、网页、网站、直播、弹幕、点赞、关注、评论、网友、刷屏、主页、开麦 |
| 网络热词 | yyds、绝了、破防、扎心、话唠、打卡、上线、下线、互动、粉丝、主播、直播间 |
| 第三人称 | 阿喵说「阿猫……」；任何一句里出现「阿猫」「阿喵」的名字（除非是阿猫在介绍自己） |

另外两个角色约定，别弄混：

- **阿猫**：主播。对听众自称，用「老伙计」称呼听众。说话克制、平实、有温度。
- **阿喵**：助播。在播音室里，和阿猫并排。对听众用「你」。轻、俏皮、不抢戏、但**不油**。

---

## 四、输出格式

**只改 `src/persona-texts.json`**，其余字段原样保留。改完后：

```bash
cd /Users/zackpi/PI/work/publish
python3 src/sync_persona.py      # 把 JSON 灌进 persona-config.js
```

改完请顺便确认一下：

```bash
python3 - <<'PY'
import json,re
t=json.load(open('src/persona-texts.json',encoding='utf-8'))
pools={'hostFallbacks':t['hostFallbacks'],'cohostFallbacks':t['cohostFallbacks']}
for k,v in t['cohostFallbacksByDimension'].items(): pools['cohost/'+k]=v
for n in ['nodeA','nodeB','nodeC','nodeD']:
    for k,a in t[n].items(): pools[n+'/'+k]=a
BAN=re.compile(r'屏幕|网页|网站|直播|弹幕|点赞|关注|评论|网友|刷屏|主页|开麦|yyds|绝了|破防|扎心|话唠|打卡|上线|下线|互动|粉丝|主播|直播间|真酷')
bad=[(n,l) for n,a in pools.items() for l in a if BAN.search(l)]
print('残留:',len(bad))
for n,l in bad: print('  ',n,l)
co=[(n,l) for n,a in pools.items() if not n.startswith('host') for l in a if '老伙计' in l]
print('阿喵称听众老伙计:',len(co))
for n,l in co: print('  ',n,l)
th=[l for n,a in pools.items() if not n.startswith('host') for l in a if '阿猫' in l or '阿喵' in l]
print('第三人称:',len(th))
for l in th: print('  ',l)
PY
```

三个数字都应该是 0。

---

## 五、验收

```bash
cd /Users/zackpi/PI/work/publish
python3 src/sync_persona.py
node src/cdp-test.js "http://127.0.0.1:8899/index.html" 240000 src/test-ai-module.js
```

现有 48 项断言不能挂。**气泡那 58 条一个字都不用改** —— 别顺手重写，跑偏了反而要重来一轮。
