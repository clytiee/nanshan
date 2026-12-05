import json, glob, re

for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if '半残妆粉不' in l:
            o = json.loads(l)
            print(fp, o.get('collection'), o.get('title'), o.get('author'))
            for x in o['lines']:
                if '半残妆粉不' in x:
                    print('  ', repr(x), len(x))
