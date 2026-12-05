# 一次性：按修正后的 bad_char_count（换行不计、标题含「犯」时《》不计）重算 pick_* 三列
import sys, time
sys.path.insert(0, 'governance')
import server

c = server.connect()
t = time.time()
rows = c.execute('SELECT rowid, body, title FROM poems').fetchall()
c.executemany(
    'UPDATE poems SET pick_missing=?, pick_chars=?, pick_bad=? WHERE rowid=?',
    ((1 if server.MISSING_RE.search(r[1] or '') else 0,
      server.text_chars(r[1] or ''), server.bad_char_count(r[1] or '', r[2] or ''), r[0]) for r in rows),
)
c.commit()
print('重算', len(rows), '行', round(time.time() - t, 1), 's')
