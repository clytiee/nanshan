import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
PH = '\uFFFD'
CIRC_BAD = set('ьъ')

def has_code(s):
    return any(re.search('[A-F]', m) for m in P4.findall(s))

def split_codes(line):
    chars, codemap = [], {}
    i = 0
    while i < len(line):
        m = P4.match(line, i)
        if m and re.search('[A-F]', m.group(0)):
            codemap[len(chars)] = m.group(0)
            chars.append(PH)
            i = m.end()
        else:
            chars.append(line[i])
            i += 1
    return ''.join(chars), codemap

# 参考：同题同作者的词
ref_by_key = collections.defaultdict(list)
for fp in glob.glob('extension/data/songci/*.ndjson') + glob.glob('extension/data/ciji/*.ndjson'):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        k = (o.get('title'), o.get('author'))
        ref_by_key[k].append([x for x in (o.get('lines') or []) if not has_code(x)])

votes = collections.defaultdict(collections.Counter)
hit_items, miss_items = 0, 0
missed_lines = []

for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        lines = o.get('lines') or []
        if not any(has_code(x) for x in lines):
            continue
        refs = ref_by_key.get((o.get('title'), o.get('author')))
        if not refs:
            miss_items += 1
            for x in lines:
                if has_code(x):
                    missed_lines.append((o.get('collection'), o.get('title'), x))
            continue
        hit_items += 1
        for x in lines:
            if not has_code(x):
                continue
            norm, codemap = split_codes(x)
            cands = set()
            for r in refs:
                for c in r:
                    if len(c) == len(norm) and all(a == b for a, b in zip(norm, c) if a != PH):
                        cands.add(c)
            if not cands:
                missed_lines.append((o.get('collection'), o.get('title'), x))
                continue
            for i, ch in enumerate(norm):
                if ch == PH:
                    for c in cands:
                        votes[codemap[i]][c[i]] += 1

res = {}
amb = []
for code, cnt in sorted(votes.items()):
    top = cnt.most_common()
    if len(top) > 1 and top[0][1] == top[1][1]:
        amb.append((code, top[:3]))
    if top[0][0] in CIRC_BAD:
        amb.append((code, top[:3]))
        continue
    res[code] = top[0][0]

print('同题命中条目', hit_items, '无同题参考条目', miss_items)
print('解出码', len(res), '冲突', len(amb))
for a in amb:
    print(' !', a)
print('未定行', len(missed_lines))
for m in missed_lines[:40]:
    print('  ', m)
json.dump(res, open('scripts/_p4map2.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
