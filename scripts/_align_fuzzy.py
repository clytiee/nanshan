import json, glob, re, collections, difflib

PAT = re.compile(r'[0-9A-F]{8}')
PH = '\uFFFD'

ref = collections.defaultdict(list)
for fp in glob.glob('extension/data/songci/*.ndjson') + glob.glob('extension/data/ciji/*.ndjson'):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            if PAT.search(line):
                continue
            ref[len(line)].append(line)

targets = set()
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            if PAT.search(line):
                targets.add(line)

votes = collections.defaultdict(collections.Counter)
unresolved = []

for line in sorted(targets):
    codes = PAT.findall(line)
    norm = PAT.sub(PH, line)
    base = len(norm)
    best = None  # (bad, cand)
    for L in (base, base - 1, base + 1):
        for cand in ref.get(L, []):
            bad = 0
            for a, b in zip(norm, cand):
                if a != PH and a != b:
                    bad += 1
                    if bad > 2:
                        break
            bad += abs(len(norm) - len(cand))
            if bad > 2:
                continue
            if best is None or bad < best[0]:
                best = (bad, cand)
    if not best:
        unresolved.append((line, 'no-cand'))
        continue
    cand = best[1]
    # 逐位对齐（长度相同直接用索引；长度差 1 用 difflib）
    if len(cand) == base:
        mapped = {i: cand[i] for i, ch in enumerate(norm) if ch == PH}
    else:
        sm = difflib.SequenceMatcher(None, norm, cand)
        mapped = {}
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag in ('equal', 'replace'):
                for k in range(min(i2 - i1, j2 - j1)):
                    if norm[i1 + k] == PH:
                        mapped[i1 + k] = cand[j1 + k]
    ci = 0
    for m in PAT.finditer(line):
        idx = m.start() - 7 * ci  # 每个已替换的 8 位码少 7 个字符
        ch = mapped.get(idx)
        if ch:
            votes[codes[ci]][ch] += 1
        else:
            unresolved.append((line, 'no-map'))
        ci += 1

for code in sorted(votes):
    print(code, votes[code].most_common(3))
print('未定片段', len(unresolved))
for u in unresolved:
    print('  ', u)
