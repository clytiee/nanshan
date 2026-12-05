import json, glob, re

P = re.compile('^一作[“「].+[”」]。$')
n = 0
items = set()
ex = []
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        if o.get('collection') != '王右丞集笺注':
            continue
        for x in o.get('lines') or []:
            if P.match(x.strip()):
                n += 1
                items.add(o['id'])
                if len(ex) < 6:
                    ex.append((o['title'], x))
print(n, len(items))
for e in ex:
    print(e)
