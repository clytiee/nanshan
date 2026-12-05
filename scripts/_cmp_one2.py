import sqlite3, json, os

db = sqlite3.connect('.workbuddy/governance/catalog.sqlite3')
db.row_factory = sqlite3.Row
r = db.execute("select * from poems where id='86a3f70d80'").fetchone()
fp = os.path.join('extension/data', r['shard'].replace('/', os.sep))
raw = open(fp, encoding='utf-8').read().split('\n')
print('file lines total', len(raw))
d = json.loads(raw[r['line_no'] - 1])
print('FILE lines:', d.get('lines'))
print('DB body   :', repr(r['body']))
print('DB stanza?', [k for k in r.keys()])
