# -*- coding: utf-8 -*-
"""把全宋诗里超长标题（实为诗序）缩短：原标题整条移到 preface，标题取首句。

用法：
  python scripts/shorten-long-titles.py            # 预览
  python scripts/shorten-long-titles.py --apply    # 写回 ndjson
  python scripts/shorten-long-titles.py --limit 20 # 改阈值
"""
import argparse
import glob
import json
import re
import sys

FILES = 'extension/data/offline/quansongshi/*.ndjson'

SPLIT = re.compile(r'[，。；：！？]')
TITLE_MAX = 12


def short_title(title, limit=TITLE_MAX):
    """固定截 12 字加省略号；若前 12 字内有句读，则在句读处收尾（不留省略号）。"""
    text = title.strip()
    head = text[:limit]
    for m in SPLIT.finditer(head):
        if m.start() >= 6:
            return text[:m.start()].strip()
    return head.rstrip('，。、；：') + '…'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--limit', type=int, default=30)
    ap.add_argument('--show', type=int, default=12)
    args = ap.parse_args()

    changed = 0
    samples = []
    for fp in sorted(glob.glob(FILES)):
        out = []
        dirty = False
        with open(fp, encoding='utf-8') as f:
            for line in f:
                if not line.strip():
                    continue
                o = json.loads(line)
                title = (o.get('title') or '').strip()
                if len(title) > args.limit:
                    new = short_title(title)
                    if new and new != title:
                        o['preface'] = title if not (o.get('preface') or '').strip() \
                            else title + '\n' + o['preface'].strip()
                        o['title'] = new
                        changed += 1
                        dirty = True
                        if len(samples) < args.show:
                            samples.append((o.get('id'), len(title), new, title[:60]))
                out.append(json.dumps(o, ensure_ascii=False, separators=(',', ':')))
        if args.apply and dirty:
            with open(fp, 'w', encoding='utf-8', newline='\n') as f:
                f.write('\n'.join(out) + '\n')

    print(f'{"已写回" if args.apply else "预览"}：{changed} 条标题超过 {args.limit} 字')
    for sid, old_len, new, head in samples:
        print(f'  {sid}  {old_len}字 → {new}  | 原题：{head}…')


if __name__ == '__main__':
    sys.exit(main())
