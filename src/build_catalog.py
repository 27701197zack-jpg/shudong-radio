#!/usr/bin/env python3
"""从 src/songs.json + src/song_dimensions.json 生成 src/catalog.json（单一数据源）。

catalog.json 是给「向量选歌器」用的统一曲库，每首歌带：
  no / title / artist / year / dims[] / valence / energy / slots[] / ambience / sender
另外把 clue / bubble / keywords / hooks / file 一并带上，方便前端直接用。

情绪坐标（valence / energy）目前是**按维度规则推导**的：
  · 维度首段给出基调（爱人偏暖、理想偏燃、自我偏冷、多维居中……）
  · 次段做微调（婚姻偏酸楚、童年偏松弛、生计偏疲惫）
  · 同维度的歌按顺序轮转微扰，避免整个维度挤在同一个象限
等 Gemini 交付逐首调好的坐标后，直接改本文件的规则表或改成读外部 JSON 即可。

用法：python3 src/build_catalog.py
"""
import json
import os
import re
import hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# ── 维度 → 情绪坐标基准 ──
# valence: -1(很酸楚) .. +1(很暖/很燃)；energy: 0(瘫着) .. 1(爆)
BASE_BY_HEAD = {
    '爱人': (0.52, 0.46),
    '理想': (0.46, 0.68),
    '亲人': (0.42, 0.44),
    '朋友': (0.44, 0.56),
    '自我': (0.02, 0.40),
    '多维': (0.18, 0.50),
}
# 次段微调
ADJ_BY_TAIL = {
    '婚姻': (-0.34, -0.02),   # 偏酸楚
    '自我': (-0.10, +0.06),
    '童年': (+0.06, -0.14),   # 偏松弛
    '生计': (-0.06, +0.02),   # 偏疲惫
    '事业': (-0.02, +0.10),   # 偏燃
    '家国': (+0.06, +0.14),
    '世界': (+0.04, +0.10),
    '理想': (-0.02, +0.10),
    '亲人': (+0.04, -0.02),
    '朋友': (+0.04, +0.02),
    '多维': (0.00, 0.00),
    '爱人': (+0.02, 0.00),
}

# 同维度多首歌时用来轮转打散象限的微扰表
JITTER = [
    (0.00, 0.00),
    (-0.34, -0.10),
    (0.26, 0.18),
    (-0.18, 0.22),
    (0.30, -0.12),
    (-0.26, 0.12),
    (0.14, 0.26),
    (-0.10, -0.20),
]


def slots_for(valence, energy, index):
    """时段适配：低能量偏深夜，高能量偏白天/傍晚。"""
    out = []
    if energy < 0.35:
        out += ['night', 'late']
    elif energy < 0.55:
        out += ['evening', 'night', 'late']
    else:
        out += ['day', 'evening']
    if valence >= 0.35 and energy >= 0.45:
        out.append('day')
    if valence < 0:
        out.append('late')
    # 去重且保持顺序
    seen = set()
    ordered = []
    for s in ['day', 'evening', 'night', 'late']:
        if s in out and s not in seen:
            seen.add(s)
            ordered.append(s)
    return ordered or ['night']


def ambience_for(valence, energy):
    if valence < -0.1:
        return 'rain'
    if energy < 0.45 and valence >= 0:
        return 'fan'
    return 'tape'


# 点带人（固定寄带人）：刻意避开歌名与艺人，长度 6~20 字
SENDER_POOL = [
    '楼上那位老伙计', '借过你磁带的同桌', '隔壁班的插班生', '同样没睡的路人',
    '音像店门口的熟面孔', '八十年代的来信人', '夜班公交上的陌生人', '旧校服口袋里的人',
    '录音棚里的小学妹', '凌晨三点的便利店店员', '搬家前的房东阿姨', '南方来的货车司机',
    '台球厅角落的青年', '老式照相馆的摄影师', '考完试的复读生', '刚下船的水手',
    '纺织厂的老师傅', '婚宴上喝多了的表哥', '搬进新家的邻居', '冬夜便利店的收银员',
    '总在末班车上打盹的护士', '留下磁带就走的学长', '在电话亭里发呆的司机', '旧收音机的收藏家',
    '开夜班出租的司机', '把磁带寄错地址的人', '楼下修自行车的师傅', '婚礼上跑错桌的伴娘',
    '带着旧吉他的琴行店员', '刚下夜诊的医生', '在天台抽烟的保安', '第一次寄信的初中生',
    '收废品的老大爷', '在末班地铁画画的人', '刚退伍的战友', '带着女儿来买磁带的爸爸',
    '把磁带藏在书里的同桌', '在厂里加班的组长', '刚下飞机的项目经理', '楼下的那个沉默邻居',
    '把磁带藏在花盆下的女孩', '开夜宵摊的老板娘', '在图书馆打盹的考研生', '搬家公司的师傅',
    '刚洗完车的年轻人', '楼顶收衣服的老太太', '在便利店吃关东煮的护士', '给孙子上课前的爷爷',
    '把磁带留在失物招领处的女孩', '在天桥上卖唱的歌手', '刚装修完的新邻居', '总在车站等人的人',
    '戴着耳机跑步的年轻人', '把磁带藏在床底下的男孩', '开小卖部的老板娘', '刚下夜校的中学生',
]


def build(songs, dims_map, base_by_head=None, adj_by_tail=None):
    """按给定参数生成 catalog（纯函数，方便做参数搜索）"""
    base_by_head = base_by_head or BASE_BY_HEAD
    adj_by_tail = adj_by_tail or ADJ_BY_TAIL
    items = sorted(songs.items())
    catalog = []
    dim_counter = {}
    sender_i = 0
    for idx, (fname, meta) in enumerate(items):
        no = '%03d' % (idx + 1)
        m = re.match(r'^\d+_(.+?)_32和弦', fname)
        title = m.group(1) if m else fname.split('_')[-1]
        ans = meta.get('answer', '')
        am = re.search(r'《(.+?)》\s*(.*)$', ans)
        artist = (am.group(2).strip('（）() ') if am else '')
        d = dims_map.get(fname, {})
        dim_str = d.get('dimension', '')
        year = d.get('year', 0)
        dims = [x for x in dim_str.split('·') if x]
        head = dims[0] if dims else '多维'
        v, e = base_by_head.get(head, (0.2, 0.5))
        for tail in dims[1:]:
            dv, de = adj_by_tail.get(tail, (0.0, 0.0))
            v += dv
            e += de
        k = dim_counter.get(dim_str, 0)
        dim_counter[dim_str] = k + 1
        jv, je = JITTER[k % len(JITTER)]
        v = round(max(-1.0, min(1.0, v + jv)), 2)
        e = round(max(0.0, min(1.0, e + je)), 2)
        for _ in range(len(SENDER_POOL)):
            cand = SENDER_POOL[sender_i % len(SENDER_POOL)]
            sender_i += 1
            if cand.lower() not in title.lower() and cand.lower() not in artist.lower():
                break
        catalog.append({
            'no': no, 'file': fname, 'title': title, 'artist': artist, 'year': year,
            'dims': dims, 'dimension': dim_str, 'valence': v, 'energy': e,
            'slots': slots_for(v, e, idx), 'ambience': ambience_for(v, e),
            'sender': cand, 'clue': meta.get('clue', ''), 'bubble': meta.get('bubble', ''),
            'keywords': meta.get('keywords', []), 'hooks': meta.get('hooks', []), 'answer': ans,
        })
    return catalog


def quadrants(catalog):
    q = [0, 0, 0, 0]
    for s in catalog:
        v, e = s['valence'], s['energy']
        if e < 0.5 and v < 0: q[0] += 1
        elif e < 0.5 and v >= 0: q[1] += 1
        elif e >= 0.5 and v >= 0: q[2] += 1
        else: q[3] += 1
    return q


def tune(songs, dims_map):
    """搜索基准坐标：让四个象限尽量均衡（最大占比最小），且不超过 45%"""
    best = None
    for energy_scale in [x / 100.0 for x in range(55, 100, 5)]:
        for valence_scale in [x / 100.0 for x in range(70, 121, 5)]:
            base = {k: (round(v * valence_scale, 3), round(e * energy_scale, 3))
                    for k, (v, e) in BASE_BY_HEAD.items()}
            cat = build(songs, dims_map, base, ADJ_BY_TAIL)
            q = quadrants(cat)
            mx = max(q) / len(cat)
            # 目标：最大象限占比最小；并列时看最小象限更大（更均衡）
            score = (round(mx, 6), -round(min(q) / len(cat), 6))
            if best is None or score < best[0]:
                best = (score, base, q)
    return best


def main():
    songs = json.load(open(os.path.join(HERE, 'songs.json'), encoding='utf-8'))
    dims_map = json.load(open(os.path.join(HERE, 'song_dimensions.json'), encoding='utf-8'))

    # 先自动配平象限，再生成
    best = tune(songs, dims_map)
    print('自动配平：最大象限占比 %.1f%%  分布=%s' % (best[0][0] * 100, best[2]))
    global BASE_BY_HEAD
    BASE_BY_HEAD = best[1]
    print('  基准坐标 ' + json.dumps(BASE_BY_HEAD, ensure_ascii=False))

    # 按文件名排序 → 与 index.html 里 SONG_SCORES 的顺序一致（编号即位置）
    items = sorted(songs.items())

    catalog = []
    dim_counter = {}
    sender_i = 0

    for idx, (fname, meta) in enumerate(items):
        no = '%03d' % (idx + 1)
        m = re.match(r'^\d+_(.+?)_32和弦', fname)
        title = m.group(1) if m else fname.split('_')[-1]
        ans = meta.get('answer', '')
        am = re.search(r'《(.+?)》\s*(.*)$', ans)
        artist = (am.group(2).strip('（）() ') if am else '')

        d = dims_map.get(fname, {})
        dim_str = d.get('dimension', '')
        year = d.get('year', 0)
        dims = [x for x in dim_str.split('·') if x]

        head = dims[0] if dims else '多维'
        v, e = BASE_BY_HEAD.get(head, (0.2, 0.5))
        for tail in dims[1:]:
            dv, de = ADJ_BY_TAIL.get(tail, (0.0, 0.0))
            v += dv
            e += de

        # 同维度轮转打散
        k = dim_counter.get(dim_str, 0)
        dim_counter[dim_str] = k + 1
        jv, je = JITTER[k % len(JITTER)]
        v = round(max(-1.0, min(1.0, v + jv)), 2)
        e = round(max(0.0, min(1.0, e + je)), 2)

        # sender：轮转取用，且必须不含歌名/艺人
        for _ in range(len(SENDER_POOL)):
            cand = SENDER_POOL[sender_i % len(SENDER_POOL)]
            sender_i += 1
            if cand.lower() not in title.lower() and cand.lower() not in artist.lower():
                break

        catalog.append({
            'no': no,
            'file': fname,
            'title': title,
            'artist': artist,
            'year': year,
            'dims': dims,
            'dimension': dim_str,
            'valence': v,
            'energy': e,
            'slots': slots_for(v, e, idx),
            'ambience': ambience_for(v, e),
            'sender': cand,
            'clue': meta.get('clue', ''),
            'bubble': meta.get('bubble', ''),
            'keywords': meta.get('keywords', []),
            'hooks': meta.get('hooks', []),
            'answer': ans,
        })

    out = os.path.join(HERE, 'catalog.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(catalog, f, ensure_ascii=False, indent=2)

    # 统计
    q = {'低能量+偏酸楚': 0, '低能量+偏温暖': 0, '高能量+偏激昂': 0, '高能量+偏宣泄': 0}
    for s in catalog:
        if s['energy'] < 0.5 and s['valence'] < 0:
            q['低能量+偏酸楚'] += 1
        elif s['energy'] < 0.5 and s['valence'] >= 0:
            q['低能量+偏温暖'] += 1
        elif s['energy'] >= 0.5 and s['valence'] >= 0:
            q['高能量+偏激昂'] += 1
        else:
            q['高能量+偏宣泄'] += 1
    print('已生成 %s（%d 首）' % (out, len(catalog)))
    for k, v in q.items():
        print('  %-14s %2d 首 (%.1f%%)' % (k, v, v * 100.0 / len(catalog)))


if __name__ == '__main__':
    main()
