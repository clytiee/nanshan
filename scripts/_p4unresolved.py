import json, glob, re, collections

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')
M = json.load(open('scripts/_p4map3.json', encoding='utf-8'))
M4 = json.load(open('scripts/_p4map4.json', encoding='utf-8'))

def has_code(s):
    return any(re.search('[A-F]', m) for m in P4.findall(s))

un = collections.defaultdict(list)
for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        for x in o.get('lines') or []:
            if not has_code(x):
                continue
            for m in P4.findall(x):
                if re.search('[A-F]', m) and m not in M:
                    un[m].append((o.get('collection'), o.get('title'), o.get('author'), x))

print('未解出码', len(un))
for code in sorted(un):
    coll, title, author, x = un[code][0]
    alt = M4.get(code)
    print(f'{code}\t{len(un[code])}\t{author}\t{title}\t{x}\t全库候选:{alt}')
