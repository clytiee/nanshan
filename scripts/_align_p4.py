import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
PH = '\uFFFD'

def has_code(s):
    return any(re.search('[A-F]', m) for m in P4.findall(s))

ref = collections.defaultdict(list)
for fp in glob.glob('extension/data/songci/*.ndjson') + glob.glob('extension/data/ciji/*.ndjson'):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            if not has_code(line):
                ref[len(line)].append(line)

votes = collections.defaultdict(collections.Counter)
hits = 0
miss = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            ms = [m for m in P4.findall(line) if re.search('[A-F]', m)]
            if not ms:
                continue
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
            norm = ''.join(chars)
            cands = []
            for cand in ref.get(len(norm), []):
                if all(a == b for a, b in zip(norm, cand) if a != PH):
                    cands.append(cand)
            if not cands:
                miss.append((o.get('collection'), o.get('title'), line))
                continue
            hits += 1
            for i, ch in enumerate(norm):
                if ch == PH:
                    code = codemap[i]
                    for c in cands:
                        votes[code][c[i]] += 1

print('命中', hits, '未命中', len(miss))
res = {}
for code in sorted(votes):
    top = votes[code].most_common(3)
    res[code] = top[0][0]
    print(code, top)
print('未命中样例:')
for m in miss[:15]:
    print(m)
json.dump(res, open('scripts/_p4map.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
