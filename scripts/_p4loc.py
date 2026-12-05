import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
loc = collections.Counter()
ex = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for line in o.get('lines') or []:
            for m in P4.findall(line):
                if re.search('[A-F]', m):
                    loc[(m, o.get('collection'))] += 1
                    if len(ex) < 10:
                        ex.append((m, o.get('collection'), o.get('title'), line))
for e in ex:
    print(e)
print('---按集子---')
c = collections.Counter()
for (m, coll), n in loc.items():
    c[coll] += n
print(c.most_common(15))
