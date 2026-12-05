import sqlite3, json, os

db = sqlite3.connect('.workbuddy/governance/catalog.sqlite3')
db.row_factory = sqlite3.Row
cache = {}
diff_body = diff_note = 0
n = 0
samples = []
for r in db.execute('select pool,shard,line_no,id,body,note,title_note from poems'):
    n += 1
    shard = r['shard']
    if shard not in cache:
        fp = os.path.join('extension/data', shard.replace('/', os.sep))
        try:
            cache[shard] = open(fp, encoding='utf-8').read().split('\n')
        except FileNotFoundError:
            cache[shard] = None
    lines = cache[shard]
    if lines is None:
        continue
    try:
        d = json.loads(lines[r['line_no'] - 1])
    except Exception:
        continue
    fb = ''.join(d.get('lines') or [])
    db_body = (r['body'] or '')
    if fb.replace('\n', '') != db_body.replace('\n', ''):
        diff_body += 1
        if len(samples) < 5:
            samples.append(('body', r['id'], db_body[:40], fb[:40]))
    if (d.get('note') or '')[:80] != (r['note'] or '')[:80]:
        diff_note += 1
print('总行', n, '正文不一致', diff_body, '注释前80字不一致', diff_note)
for s in samples:
    print(s)
