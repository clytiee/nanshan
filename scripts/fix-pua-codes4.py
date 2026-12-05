import json, glob, re, sys

APPLY = '--apply' in sys.argv

M = json.load(open('scripts/_p4map3.json', encoding='utf-8'))

# 人工核对（搜韵/诗词网站/汉典古籍比对）
MANUAL = {
    'B23B': '裯', 'BE21': '俶', 'DB4D': '緺', 'E44C': '磻', 'E754': '幢',
    'B675': '幢', 'B62D': '罗', 'F065': '鬟', 'F156': '臞', 'E973': '鞢',
    'EC72': '騕', 'B622': '圞', 'C86F': '嵂', 'DA49': '澄', 'B024': '苹',
    'B75E': '坰', 'B72D': '㞘', 'B541': '秦', 'B625': '涩', 'B667': '矂',
    'D5B1': '毡', 'F368': '筯', 'F778': '嗅', 'B112': '叶', 'B56B': '𦝰',
    'AA59': '虀', 'B54E': '松', 'C95B': '晬', 'E059': '筼', 'E363': '斁',
    'F7E9': '鏖', 'B024': '苹', 'AA62': '譍', 'AA69': '释', 'B676': '㔩',
}
M.update(MANUAL)

# 丢掉非汉字结果（个别误判成假名/符号）
def is_cjk(ch):
    o = ord(ch)
    return (0x3400 <= o <= 0x9FFF) or (0x20000 <= o <= 0x2FFFF) or ch in '·'

M = {k: v for k, v in M.items() if len(v) == 1 and is_cjk(v)}

P4 = re.compile(r'(?<![0-9A-F])[0-9A-F]{4}(?![0-9A-F])')

def sub(text):
    def f(m):
        t = m.group(0)
        if re.search('[A-F]', t) and t in M:
            return M[t]
        return t
    return P4.sub(f, text)

files = sorted(glob.glob('extension/data/**/*.ndjson', recursive=True)) + sorted(
    glob.glob('sources/**/poems.ndjson', recursive=True))
total = 0
for fp in files:
    lines = open(fp, encoding='utf-8').read().split('\n')
    changed = 0
    out = []
    for l in lines:
        if l.strip() and P4.search(l):
            n = sub(l)
            if n != l:
                l = n
                changed += 1
        out.append(l)
    if changed:
        if APPLY:
            open(fp, 'w', encoding='utf-8', newline='\n').write('\n'.join(out))
        total += changed
        print(('APPLY' if APPLY else 'DRY'), fp, changed)
print('共改行', total, '映射码数', len(M))

# 残留统计
left = {}
for fp in files:
    for l in open(fp, encoding='utf-8'):
        if not l.strip():
            continue
        for m in P4.findall(l):
            if re.search('[A-F]', m) and m not in M:
                left[m] = left.get(m, 0) + 1
json.dump(left, open('scripts/_p4left.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('残留码', len(left), sum(left.values()))
