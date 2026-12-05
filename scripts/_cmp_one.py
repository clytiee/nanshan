import sqlite3, json, os

db = sqlite3.connect('.workbuddy/governance/catalog.sqlite3')
db.row_factory = sqlite3.Row
r = db.execute("select * from poems where id='86a3f70d80'").fetchone()
print('row', r['pool'], r['shard'], r['line_no'])
print('DB  :', repr((r['body'] or '')[:150]))
lines = open(os.path.join('extension/data', r['shard'].replace('/', os.sep)), encoding='utf-8').read().split('\n')
d = json.loads(lines[r['line_no'] - 1])
print('FILE:', repr(''.join(d.get('lines') or [])[:150]))
print('id  :', d.get('id'))

# 全文统计：索引行数与文件总行数、以及 line_no 越界
cnt = db.execute('select count(*) c from poems').fetchone()['c']
print('index rows', cnt)
