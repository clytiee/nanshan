import json, glob, re, collections

PAT = re.compile(r'[0-9A-F]{8}')

# 参考语料：扩展里已归一化的全宋词（同一首词通常在这里是正常字）
ref_lines = []
for fp in glob.glob('extension/data/songci/*.ndjson') + glob.glob('extension/data/ciji/*.ndjson'):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            if PAT.search(line):
                continue
            ref_lines.append(line)

targets = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            if PAT.search(line):
                targets.append(line)

votes = collections.defaultdict(collections.Counter)
for line in targets:
    parts = PAT.split(line)
    codes = PAT.findall(line)
    rx = re.compile('^' + '(.)'.join(re.escape(p) for p in parts) + '$')
    for cand in ref_lines:
        m = rx.match(cand)
        if not m:
            continue
        got = m.groups()
        if len(got) != len(codes):
            continue
        for code, ch in zip(codes, got):
            votes[code][ch] += 1

for code in sorted(votes):
    print(code, votes[code].most_common(3))
