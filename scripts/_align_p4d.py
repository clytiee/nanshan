import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
PH = '\uFFFD'
BAD = set('ьъ〓□')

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

# 目标行
targets = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for x in o.get('lines') or []:
            if has_code(x):
                targets.append((o.get('collection'), o.get('title'), x))

target_norm = set()
for _, _, x in targets:
    target_norm.add(split_codes(x)[0])

# 全库参考行（无码），仅保留与目标等长的
ref_by_len = collections.defaultdict(list)
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for x in o.get('lines') or []:
            if not has_code(x):
                ref_by_len[len(x)].append(x)

votes = collections.defaultdict(collections.Counter)
support = collections.Counter()
missed = []
for coll, title, x in targets:
    norm, codemap = split_codes(x)
    cands = set()
    for c in ref_by_len.get(len(norm), []):
        if all(a == b for a, b in zip(norm, c) if a != PH):
            cands.add(c)
    if not cands:
        missed.append((coll, title, x))
        continue
    support[len(cands)] += 1
    for i, ch in enumerate(norm):
        if ch == PH:
            for c in cands:
                votes[codemap[i]][c[i]] += 1

res, amb = {}, []
for code, cnt in sorted(votes.items()):
    top = cnt.most_common()
    if len(top) > 1 and top[0][1] == top[1][1]:
        amb.append((code, top[:3]))
        continue
    if top[0][0] in BAD:
        amb.append((code, top[:3]))
        continue
    res[code] = top[0][0]

print('目标行', len(targets), '命中行', len(targets) - len(missed), '未定行', len(missed))
print('候选数分布', dict(sorted(support.items())[:10]))
print('解出码', len(res), '待定', len(amb))
for a in amb:
    print(' !', a)
for m in missed:
    print('  miss', m)
json.dump(res, open('scripts/_p4map4.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
