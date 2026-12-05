import json, glob, re, sys

PAT = re.compile(r'[0-9A-F]{8}')
rows = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for i, line in enumerate(o.get('lines') or []):
            for m in PAT.findall(line):
                rows.append((fp, o['id'], o.get('title'), i, m, line))
print('片段数', len(rows), '条目数', len({r[1] for r in rows}))
for r in rows:
    print(r[0].split('\\')[-1], r[1], r[2], '|', r[5], '|', r[4])
