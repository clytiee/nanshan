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

ref_by_key = collections.defaultdict(list)   # (title, author)
ref_by_author = collections.defaultdict(list)  # author
ref_by_len = collections.defaultdict(list)   # len

for fp in glob.glob('extension/data/songci/*.ndjson') + glob.glob('extension/data/ciji/*.ndjson'):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        clean = [x for x in (o.get('lines') or []) if not has_code(x)]
        if not clean:
            continue
        ref_by_key[(o.get('title'), o.get('author'))].append(clean)
        ref_by_author[o.get('author')].append(clean)
        for x in clean:
            ref_by_len[len(x)].append(x)

votes = collections.defaultdict(collections.Counter)
level_stat = collections.Counter()
missed = []

for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        lines = o.get('lines') or []
        if not any(has_code(x) for x in lines):
            continue
        for x in lines:
            if not has_code(x):
                continue
            norm, codemap = split_codes(x)
            cands = []
            lv = 0
            for coll, lvl in ((ref_by_key.get((o.get('title'), o.get('author'))) or [], 1),
                              (ref_by_author.get(o.get('author')) or [], 2)):
                for r in coll:
                    for c in r:
                        if len(c) == len(norm) and all(a == b for a, b in zip(norm, c) if a != PH):
                            cands.append(c)
                if cands:
                    lv = lvl
                    break
            if not cands:
                for c in ref_by_len.get(len(norm), []):
                    if all(a == b for a, b in zip(norm, c) if a != PH):
                        cands.append(c)
                lv = 3
            cands = set(cands)
            if not cands:
                missed.append((o.get('collection'), o.get('title'), x))
                continue
            level_stat[lv] += 1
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

print('分层命中', dict(level_stat), '未定行', len(missed))
print('解出码', len(res), '待定', len(amb))
for a in amb:
    print(' !', a)
for m in missed[:20]:
    print('  miss', m)
json.dump(res, open('scripts/_p4map3.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
