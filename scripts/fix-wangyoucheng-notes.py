import json, glob, re, sys

APPLY = '--apply' in sys.argv
COLL = '王右丞集笺注'
YZ = re.compile('^一作[“「].+[”」]。$')

def is_note(x):
    s = x.strip()
    if YZ.match(s):
        return True
    if re.match('^(又作|或作|一本作|诸本作|刘本|顾本|宋本|旧本)', s) and ('作' in s):
        return True
    # 单字/两字的校记指头，如「缘，」「问，」
    if re.match('^[^，。？！]{1,2}，$', s):
        return True
    # 《文苑英华》本分…、另为一首。之类的版本说明
    if re.match('^《[^》]+》本', s) or re.match('^(另为一首|另作一首)', s):
        return True
    return False

def process(lines):
    keep, notes = [], []
    i = 0
    while i < len(lines):
        x = lines[i]
        if is_note(x):
            notes.append(x.strip())
            # 前一行为校记所指字词（短、非完整诗句），一并移走
            if keep and len(keep[-1].strip()) <= 4 and not re.search('[。？！]$', keep[-1].strip()):
                notes.append(keep.pop().strip())
        else:
            keep.append(x)
        i += 1
    return notes, keep

status = {}
for fp in ['sources/zdic-shi/poems.ndjson'] + sorted(glob.glob('extension/data/**/*.ndjson', recursive=True)):
    recs = [json.loads(l) for l in open(fp, encoding='utf-8') if l.strip()]
    changed = 0
    for o in recs:
        if o.get('collection') != COLL:
            continue
        lines = o.get('lines') or []
        notes, keep = process(lines)
        if not notes or not keep:
            continue
        changed += 1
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
    if changed and APPLY:
        with open(fp, 'w', encoding='utf-8', newline='\n') as f:
            for o in recs:
                f.write(json.dumps(o, ensure_ascii=False) + '\n')
    if changed:
        print(('APPLY' if APPLY else 'DRY'), fp, changed)
