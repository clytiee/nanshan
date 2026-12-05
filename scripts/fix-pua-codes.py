import json, glob, re, collections, sys

APPLY = '--apply' in sys.argv

MAP = {
 'B279': '风', 'B549': '靀', 'B54A': '䨚', 'B552': '筜', 'B560': '䰐',
 'B65F': '䰒', 'B660': '䰄', 'B97E': '迍', 'BC70': '畇', 'BC7C': '砆',
 'C23F': '饤', 'D06C': '碔', 'D353': '僛', 'D463': '樗', 'D466': '摵',
 'D726': '蒲', 'DD70': '饾', 'E059': '筼', 'E578': '邅', 'E661': '馡',
 'EA2A': '鬅', 'ED4B': '齁', 'ED68': '瀼', 'F065': '鬖', 'F07A': '秋',
 'F229': '鬙',
}
PAT = re.compile(r'(?:[0-9A-F]{4}){2}')

def sub(text):
    def f(m):
        s = m.group(0)
        a, b = s[:4], s[4:]
        if a in MAP and b in MAP:
            return MAP[a] + MAP[b]
        return s
    return PAT.sub(f, text)

files = sorted(glob.glob('extension/data/**/*.ndjson', recursive=True)) + [
    'sources/zdic-ciji/poems.ndjson',
    'sources/zdic-quansongci/poems.ndjson',
]
total = 0
leftover = collections.Counter()
for fp in files:
    lines = open(fp, encoding='utf-8').read().split('\n')
    changed = 0
    out = []
    for l in lines:
        if l.strip() and PAT.search(l):
            n = sub(l)
            if n != l:
                changed += 1
                l = n
            for m in PAT.findall(l):
                leftover[m] += 1
        out.append(l)
    if changed:
        if APPLY:
            open(fp, 'w', encoding='utf-8', newline='\n').write('\n'.join(out))
        total += changed
        print(f'{"APPLY" if APPLY else "DRY"} {fp}: {changed}')
print('共改', total)
print('残留未知码', dict(leftover))
