import json, glob, re, collections, difflib

# 汉典生僻字占位：每 8 位十六进制 = 两个私用区码位，各对应一个字
PAT = re.compile(r'(?:[0-9A-F]{4}){2}')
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
    codes = [c for m in PAT.findall(line) for c in (m[:4], m[4:])]
    norm = PAT.sub(PH * 2, line)  # 每个占位码换成两个单字占位
    base = len(norm)
    best = None
    for L in (base, base - 1, base + 1):
        for cand in ref.get(L, []):
            bad = 0
            for a, b in zip(norm, cand):
                if a != PH and a != b:
                    bad += 1
                    if bad > 1:
                        break
            bad += abs(len(cand) - base)
            if bad > 1:
                continue
            if best is None or bad < best[0]:
                best = (bad, cand)
    if not best:
        unresolved.append((line, 'no-cand'))
        continue
    cand = best[1]
    if len(cand) == base:
        chars = list(cand)
    else:
        chars = list(norm)
        sm = difflib.SequenceMatcher(None, norm, cand)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag in ('equal', 'replace'):
                for k in range(min(i2 - i1, j2 - j1)):
                    chars[i1 + k] = cand[j1 + k]
    for gi, m in enumerate(PAT.finditer(line)):
        nm = PAT.sub(PH * 2, line)
        # 该组两个码位在 norm 中的位置：前面每组少 6 个字符
        start = m.start() - 6 * gi
        for k in range(2):
            ch = chars[start + k]
            if ch != PH:
                votes[codes[gi * 2 + k]][ch] += 1
            else:
                unresolved.append((line, 'no-map'))

print('=== 映射 ===')
for code in sorted(votes):
    print(code, votes[code].most_common(3), '→', votes[code].most_common(1)[0][0])
print('未定', len(unresolved))
for u in unresolved:
    print('  ', u)
