import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
MAP = json.load(open('scripts/_p4map.json', encoding='utf-8'))

def dec(s):
    def f(m):
        t = m.group(0)
        if re.search('[A-F]', t) and t in MAP:
            return MAP[t]
        return t
    return P4.sub(f, s)

n = 0
for fp in sorted(glob.glob('extension/data/**/*.ndjson', recursive=True)):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for x in o.get('lines') or []:
            if any(c in x for c in MAP):
                if n < 40:
                    print(o.get('collection'), '|', dec(x))
                n += 1
print('涉及行数', n)
