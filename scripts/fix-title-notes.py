import json, glob, re, sys, collections

APPLY = '--apply' in sys.argv

# 题注/校记：以《书名》开头的异文说明，如
# 《文苑英华》作《寒食汜水山中作》，《国秀集》作《途中口号》。
# 《文苑英华》作“水”。
# 《河岳英灵集》、《文苑英华》、《唐文粹》俱作《入山寄城中故人》，
BOOK = r'《[^》]{1,14}》'
NOTE_RE = re.compile(r'^' + BOOK + r'(?:[、，]?' + BOOK + r')*\s*(?:俱|并|亦|又|皆)?\s*(?:作|一作|并作)')

def split_notes(lines):
    notes, keep = [], []
    for ln in lines:
        if NOTE_RE.match(ln.strip()):
            notes.append(ln.strip())
        else:
            keep.append(ln)
    return notes, keep

def fix_records(records, stats):
    for o in records:
        lines = o.get('lines') or []
        if not lines:
            continue
        notes, keep = split_notes(lines)
        if not notes or not keep:
            continue
        stats[o.get('collection') or o.get('book')] += 1
        if APPLY:
            old = (o.get('titleNote') or '').strip()
            o['titleNote'] = (old + ''.join(notes)) if old else ''.join(notes)
            o['lines'] = keep
            if 'stanzas' in o:
                st = []
                for g in o['stanzas']:
                    g2 = [x for x in g if x not in notes]
                    if g2:
                        st.append(g2)
                o['stanzas'] = st

stats = collections.Counter()
# 源数据
sp = 'sources/zdic-shi/poems.ndjson'
recs = [json.loads(l) for l in open(sp, encoding='utf-8') if l.strip()]
fix_records(recs, stats)
if APPLY:
    with open(sp, 'w', encoding='utf-8', newline='\n') as f:
        for o in recs:
            f.write(json.dumps(o, ensure_ascii=False) + '\n')

# 扩展数据
for fp in sorted(glob.glob('extension/data/**/*.ndjson', recursive=True)):
    recs = [json.loads(l) for l in open(fp, encoding='utf-8') if l.strip()]
    before = sum(stats.values())
    fix_records(recs, stats)
    if APPLY and sum(stats.values()) > before:
        with open(fp, 'w', encoding='utf-8', newline='\n') as f:
            for o in recs:
                f.write(json.dumps(o, ensure_ascii=False) + '\n')

print(('APPLY' if APPLY else 'DRY'), dict(stats), '合计', sum(stats.values()))
