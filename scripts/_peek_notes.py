import json, glob, sys, re
sys.path.insert(0, 'scripts')
exec(open('scripts/fix-wangyoucheng-notes.py', encoding='utf-8').read().split('status = {}')[0])

for fp in glob.glob('extension/data/**/*.ndjson', recursive=True):
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        o = json.loads(l)
        if o.get('collection') == COLL and o.get('title') == '蓝田山石门精舍':
            notes, keep = process(o['lines'])
            print('NOTE:', ' | '.join(notes))
            print('KEEP:')
            print('\n'.join(keep))
            raise SystemExit
