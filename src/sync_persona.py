#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 src/persona-texts.json 的台词池同步进 persona-config.js。

persona-config.js 是运行时唯一配置源，但内容由 Gemini 产出（persona-texts.json）。
这个脚本负责把 JSON 灌进 JS，保持两边一致。

用法:
    python3 sync_persona.py [--check]
"""
import argparse
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
TEXTS = ROOT / "src" / "persona-texts.json"
CONFIG = ROOT / "persona-config.js"


def js_list(items, indent="      "):
    out = []
    for it in items:
        out.append(f'{indent}  {json.dumps(it, ensure_ascii=False)},')
    return "\n".join(out)


def js_obj(d, indent="      "):
    out = []
    for k, v in d.items():
        out.append(f"{indent}'{k}': [")
        for it in v:
            out.append(f"{indent}  {json.dumps(it, ensure_ascii=False)},")
        out.append(f"{indent}],")
    return "\n".join(out)


def build(texts):
    cfg = CONFIG.read_text(encoding="utf-8")

    # host.fallbacks
    cfg = re.sub(
        r"(host: \{.*?fallbacks: \[)(.*?)(\n      \])",
        lambda m: m.group(1) + "\n" + js_list(texts["hostFallbacks"]) + m.group(3),
        cfg,
        count=1,
        flags=re.S,
    )
    # cohost.fallbacks
    cfg = re.sub(
        r"(cohost: \{.*?fallbacks: \[)(.*?)(\n      \])",
        lambda m: m.group(1) + "\n" + js_list(texts["cohostFallbacks"]) + m.group(3),
        cfg,
        count=1,
        flags=re.S,
    )
    # cohost.fallbacksByDimension（新增字段，插在 cohost.fallbacks 之后）
    dim_block = "\n      fallbacksByDimension: {\n" + js_obj(texts["cohostFallbacksByDimension"], "        ") + "\n      },"
    cfg = re.sub(
        r"(\n      fallbacks: \[\n(?:.*?\n)*?      \],)(\n    \};)",
        lambda m: m.group(1) + dim_block + m.group(2),
        cfg,
        count=1,
    )
    # host.fewShot / cohost.fewShot
    def fs_block(pairs):
        out = []
        for pair in pairs:
            out.append("        [")
            for msg in pair:
                out.append(
                    "          { role: '%s', content: %s },"
                    % (msg["role"], json.dumps(msg["content"], ensure_ascii=False))
                )
            out.append("        ],")
        return "\n".join(out)

    cfg = re.sub(
        r"(host: \{.*?fewShot: \[)(.*?)(\n      \],)",
        lambda m: m.group(1) + "\n" + fs_block(texts["hostFewShot"]) + m.group(3),
        cfg,
        count=1,
        flags=re.S,
    )
    cfg = re.sub(
        r"(cohost: \{.*?fewShot: \[)(.*?)(\n      \],)",
        lambda m: m.group(1) + "\n" + fs_block(texts["cohostFewShot"]) + m.group(3),
        cfg,
        count=1,
        flags=re.S,
    )
    # DAILY_TOPICS：加 hookLines
    topics = []
    for t in texts["dailyTopics"]:
        topics.append(
            "    { id: %s, title: %s, angle: %s, openQuestion: %s,\n"
            "      hookLines: [%s] }"
            % (
                json.dumps(t["id"], ensure_ascii=False),
                json.dumps(t["title"], ensure_ascii=False),
                json.dumps(t["angle"], ensure_ascii=False),
                json.dumps(t["openQuestion"], ensure_ascii=False),
                ", ".join(json.dumps(h, ensure_ascii=False) for h in t.get("hookLines", [])),
            )
        )
    cfg = re.sub(
        r"(root\.DailyTopics = \[)(.*?)(\n  \];)",
        lambda m: m.group(1) + "\n" + ",\n".join(topics) + m.group(3),
        cfg,
        count=1,
        flags=re.S,
    )
    # 节点台词池，挂到 PersonaConfig.nodes
    nodes = {
        "nodeA": {"cohost": texts["nodeA"]["cohost"]},
        "nodeB": {"cohost": texts["nodeB"]["cohost"]},
        "nodeC": {"cohost": texts["nodeC"]["cohost"], "host": texts["nodeC"]["host"]},
        "nodeD": {"helper": texts["nodeD"]["helper"]},
    }
    node_js = (
        ",\n\n    // 各触发节点的固定台词池（Gemini 产出，见 src/persona-texts.json）\n"
        "    nodes: {\n"
        "      nodeA: { cohost: [%s] },\n"
        "      nodeB: { cohost: [%s] },\n"
        "      nodeC: { cohost: [%s], host: [%s] },\n"
        "      nodeD: { helper: [%s] }\n"
        "    }"
        % (
            ", ".join(json.dumps(x, ensure_ascii=False) for x in nodes["nodeA"]["cohost"]),
            ", ".join(json.dumps(x, ensure_ascii=False) for x in nodes["nodeB"]["cohost"]),
            ", ".join(json.dumps(x, ensure_ascii=False) for x in nodes["nodeC"]["cohost"]),
            ", ".join(json.dumps(x, ensure_ascii=False) for x in nodes["nodeC"]["host"]),
            ", ".join(json.dumps(x, ensure_ascii=False) for x in nodes["nodeD"]["helper"]),
        )
    )
    # 时段文案
    ts_lines = []
    for key, v in texts.get("timeSlots", {}).items():
        ts_lines.append("      %s: {" % json.dumps(key, ensure_ascii=False))
        ts_lines.append("        label: %s," % json.dumps(v.get("label", ""), ensure_ascii=False))
        ts_lines.append("        hostOpening: %s," % json.dumps(v.get("hostOpening", ""), ensure_ascii=False))
        ts_lines.append("        cohostOpening: %s," % json.dumps(v.get("cohostOpening", ""), ensure_ascii=False))
        ts_lines.append("        hostFallbacks: [%s]," % ", ".join(json.dumps(x, ensure_ascii=False) for x in v.get("hostFallbacks", [])))
        ts_lines.append("        cohostFallbacks: [%s]" % ", ".join(json.dumps(x, ensure_ascii=False) for x in v.get("cohostFallbacks", [])))
        ts_lines.append("      },")
    ts_block = ",\n\n    // 四个时段：白天 / 傍晚 / 深夜 / 凌晨失眠（语气随时间变）\n    timeSlots: {\n" + "\n".join(ts_lines) + "\n    }"
    if "timeSlots:" not in cfg:
        m = re.search(r"\n  \};\n", cfg)
        cfg = cfg[: m.start()] + ts_block + cfg[m.start():]

    # 两级情绪危机红线（distress / highRisk）
    cr = texts.get("crisisResponses", {})
    if cr:
        crisis_block = (
            "\n  /**\n"
            "   * 安全红线：情绪危机绝不进模型（本地模型和云端 API 都不走），强制走人工话术\n"
            "   * 两级：highRisk（明确自伤/轻生）最高优先级直接截断；distress（重度沮丧）次级\n"
            "   */\n"
            "  root.CRISIS_KEYWORDS_HIGH = %s;\n"
            "  root.CRISIS_KEYWORDS_DISTRESS = %s;\n"
            "  root.CRISIS_RESPONSES = {\n"
            "    distress: %s,\n"
            "    highRisk: %s\n"
            "  };\n"
            % (
                "/自杀|想死|轻生|不想活|活不下去|结束生命|了结自己|自残|割腕|跳楼|吞药|解脱|告别|最后一次|消失/",
                # ⚠️ 别把「好累」「想哭」这种普通抱怨算进来 ——
                #    否则一句「今天加班好累」就会收到热线话术，比不回复还糟。
                #    只收真正「重度沮丧/绝望」的表达。
                "/撑不住|扛不住|受不了|熬不下去|崩溃了|绝望|活着没意义|人生没意义|生活没意思|活着没意思|想放弃一切|抑郁|心里堵得慌|压力太大快撑|生无可恋/",
                json.dumps(cr.get("distress", {}).get("reply", ""), ensure_ascii=False),
                json.dumps(cr.get("highRisk", {}).get("reply", ""), ensure_ascii=False),
            )
        )
        # 幂等替换：不管现在是「旧的单级块」还是「已经生成过的两级块」，
        # 都整段换掉（否则重复跑 sync 会插出两份危机块）
        m = re.search(r"  /\*\*\n   \* 安全红线：.*?\n  \};\n", cfg, flags=re.S)
        if m:
            cfg = cfg[: m.start()] + crisis_block.lstrip("\n") + cfg[m.end():]
        else:
            m2 = re.search(r"\n\}\)\(window\);", cfg)
            if not m2:
                raise SystemExit("[!] 找不到 persona-config.js 的结尾锚点（危机块）")
            cfg = cfg[: m2.start()] + crisis_block + cfg[m2.start():]

    # 插在 PersonaConfig 对象结尾（第 87 行那个 "  };"）
    if "nodes: {" not in cfg:
        m = re.search(r"\n  \};\n", cfg)
        if not m:
            raise SystemExit("[!] 找不到 PersonaConfig 的结尾锚点")
        cfg = cfg[: m.start()] + node_js + cfg[m.start():]
    return cfg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    texts = json.loads(TEXTS.read_text(encoding="utf-8"))
    new = build(texts)
    old = CONFIG.read_text(encoding="utf-8")

    if new == old:
        print("✔ persona-config.js 已是最新的")
        return
    print(f"· 有差异：{len(old)} → {len(new)} 字符")
    if args.check:
        print("(--check) 未写入")
        return
    CONFIG.write_text(new, encoding="utf-8")
    print(f"✔ 已同步进 {CONFIG}")


if __name__ == "__main__":
    main()
