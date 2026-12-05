import sqlite3, json, glob, os

db = sqlite3.connect('.workbuddy/governance/catalog.sqlite3')
db.row_factory = sqlite3.Row
rows = db.execute("select * from poems where id in ('41c9957b9e','f2e0f397d8','332cec9f9b')").fetchall()
for r in rows:
    print('DB', r['pool'], r['shard'], r['line_no'], r['id'])
    print('  body:', (r['body'] or '').replace('\n', ' ')[:80])
    print('  note:', (r['note'] or '')[:60], '| titleNote:', (r['title_note'] or '')[:40])
    fp = os.path.join('extension/data', r['shard'].replace('/', os.sep))
    line = open(fp, encoding='utf-8').read().split('\n')[r['line_no'] - 1]
    d = json.loads(line)
    print('  file body:', ''.join(d.get('lines') or []).replace('\n', ' ')[:80])
    print('  file note:', (d.get('note') or '')[:60], '| file titleNote:', (d.get('titleNote') or '')[:40])
    print('  same body?', ''.join(d.get('lines') or []) == (r['body'] or ''))
