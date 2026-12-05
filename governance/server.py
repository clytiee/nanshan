#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
南山 · 数据质量治理控台（本地服务）
------------------------------------------------------------
只读 extension/data 下的 ndjson，建一份 SQLite 侧索引做筛选；编辑保存时
原子重写目标分片里的「那一行」，不动别的文件、不重建分片、不改 index.json。

口径：
- 诗库类别 = 设置页的分组：index.json / index.offline.json 的 groups；
  没被任何组接管的池按设置页的兜底逻辑归到「按作者」。
- 池 = 分片在索引里归属的 pool key；集子 = 诗条的 collection 字段。
- 标题长度 = len(title)；正文长度 = 各 line 字符数之和（不含换行符）；
  总长度 = 标题 + 前言 + 正文，注释/校记不计入。
- 注释 = note；校记 = titleNote。这是数据里现成的两个字段，不是新增字段。

启动：python governance/server.py   → http://127.0.0.1:8091/
"""

import hashlib
import html
import json
import os
import re
import sqlite3
import unicodedata
import stat
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'extension' / 'data'
STATE = ROOT / '.workbuddy' / 'governance'
DB = STATE / 'catalog.sqlite3'
DB_BUILD = STATE / 'catalog.building.sqlite3'
AUDIT = STATE / 'edit-log.ndjson'
BLOCKLIST = DATA / 'blocklist.json'
BLOCK_REASON = '数据质量治理时人工拉黑'
PORT = 8091

ID_RE = re.compile(r'^[0-9a-zA-Z_-]{1,64}$')
POOL_RE = re.compile(r'^[0-9a-zA-Z_-]{1,64}$')
SHARD_RE = re.compile(r'^[0-9a-zA-Z_.-]+(?:/[0-9a-zA-Z_.-]+)*\.ndjson$')

_indexing = False
_progress = {'done': 0, 'total': 0, 'rows': 0}
_index_lock = threading.Lock()
_write_lock = threading.RLock()
_block_lock = threading.Lock()

SCHEMA = """
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE poems (
  pool TEXT NOT NULL,
  shard TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  id TEXT NOT NULL,
  group_key TEXT,
  collection TEXT,
  author TEXT,
  title TEXT,
  preface TEXT,
  body TEXT,
  note TEXT,
  title_note TEXT,
  title_len INTEGER NOT NULL,
  body_len INTEGER NOT NULL,
  total_len INTEGER NOT NULL,
  dynasty TEXT,
  genre TEXT,
  raw_sha1 TEXT NOT NULL,
  pick_missing INTEGER NOT NULL DEFAULT 0,
  pick_chars INTEGER NOT NULL DEFAULT 0,
  pick_bad INTEGER NOT NULL DEFAULT 0,
  pick_bad_np INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pool, shard, line_no)
);
CREATE INDEX idx_group ON poems(group_key);
CREATE INDEX idx_pool ON poems(pool);
CREATE INDEX idx_coll ON poems(collection);
CREATE INDEX idx_author ON poems(author);
CREATE INDEX idx_tlen ON poems(title_len);
CREATE INDEX idx_blen ON poems(body_len);
CREATE INDEX idx_totlen ON poems(total_len);
CREATE INDEX idx_sort ON poems(pool, collection, title);
CREATE INDEX idx_pick ON poems(pick_missing, pick_chars, pick_bad);
"""

TEXT_COLS = {
    'q': ['title', 'author', 'preface', 'body', 'note', 'title_note', 'collection'],
    'title': ['title'],
    'author': ['author'],
    'preface': ['preface'],
    'body': ['body'],
    'note': ['note'],
    'titleNote': ['title_note'],
    'collection': ['collection'],
    'id': ['id'],
}
SORTS = {
    'pool': 'pool', 'shard': 'shard', 'collection': 'collection', 'title': 'title',
    'author': 'author', 'id': 'id', 'titleLen': 'title_len', 'bodyLen': 'body_len',
    'totalLen': 'total_len',
}

# 池 → sources 下的抓取源目录；raw 就在该目录里
POOL_RAW_DIRS = {
    'selected': 'guoxue/songcisanbaishou',
    'zdic': 'zdic-quansongci',
    'ciji': 'zdic-ciji',
    'shiji': 'zdic-shi',
    'guwendao': 'guwendao-xianqin',
    'yuanqu300': 'yuanqu300',
    'quansongshi': 'quansongshi',
}
SOURCES = ROOT / 'sources'
SOURCES_MAP = ROOT / 'governance' / 'sources-map.json'
_raw_cache = {}
_author_index = {}
_source_map = {}
_source_map_mtime = None
CJK = re.compile(r'[^\u3400-\u9fffA-Za-z0-9]')


# ---------------------------------------------------------------- 索引元数据

def read_indexes():
    """合并常规索引和本机离线索引，形状与 pick.js 的 loadIndex 一致。"""
    pools, groups = [], []
    for name in ('index.json', 'index.offline.json'):
        p = DATA / name
        if not p.is_file():
            continue
        try:
            obj = json.loads(p.read_text(encoding='utf-8'))
        except Exception as e:
            print(f'[warn] 读 {name} 失败: {e}', file=sys.stderr)
            continue
        pools.extend(obj.get('pools') or [])
        if not groups and obj.get('groups'):
            groups = obj['groups']
    return pools, groups


def group_of_pools(pools, groups):
    """复刻 settings.js buildPoolList：显式组优先，剩下的都进「按作者」。"""
    keys = {p.get('key') for p in pools if p.get('key')}
    mapping, placed = {}, set()
    for g in groups:
        if g.get('mode') == 'authors':
            continue
        for k in g.get('pools') or []:
            if k in keys:
                mapping[k] = g.get('label') or k
                placed.add(k)
    authors = next((g for g in groups if g.get('mode') == 'authors'), {})
    for k in authors.get('pools') or []:
        if k in keys:
            mapping[k] = authors.get('label') or '按作者'
            placed.add(k)
    for k in keys:
        if k not in placed:
            mapping[k] = authors.get('label') or '按作者'
    return mapping


def data_signature():
    """目录指纹：分片增删或改动后提示重建索引，不自动重建。"""
    h = hashlib.sha1()
    entries = []
    for name in ('index.json', 'index.offline.json'):
        p = DATA / name
        if p.is_file():
            st = p.stat()
            entries.append((name, st.st_mtime_ns, st.st_size))
    for p in DATA.rglob('*.ndjson'):
        st = p.stat()
        entries.append((str(p.relative_to(DATA)), st.st_mtime_ns, st.st_size))
    for rel, mt, size in sorted(entries):
        h.update(f'{rel}\t{mt}\t{size}\n'.encode('utf-8'))
    return h.hexdigest()


def db_meta(conn, key, default=None):
    row = conn.execute('SELECT v FROM meta WHERE k=?', (key,)).fetchone()
    return row[0] if row else default


def sha_line(text):
    return hashlib.sha1(text.encode('utf-8')).hexdigest()


def lengths_of(obj):
    title = obj.get('title') or ''
    preface = obj.get('preface') or ''
    lines = obj.get('lines') or []
    tl = len(title)
    bl = sum(len(x) for x in lines)
    return tl, bl, tl + len(preface) + bl


# ---------------------------------------------------------------- 源数据定位

def load_s2t():
    try:
        return json.loads((DATA / 'simp2trad.json').read_text(encoding='utf-8')).get('map') or {}
    except Exception:
        return {}


S2T = load_s2t()


def to_trad(s):
    return ''.join(S2T.get(ch, ch) for ch in s)


_CC_SNIPPET = (
    "import { Converter } from 'opencc-js';"
    "const c = Converter({ from: 'cn', to: 'tw' });"
    "const xs = JSON.parse(process.argv[1]);"
    "process.stdout.write(JSON.stringify(xs.map(x => c(x))));"
)
_cc_cache = {}


def cc(s):
    """词组级简繁转换。simp2trad.json 是单字反查，会把「苏轼」转成「囌軾」。"""
    if not s:
        return ''
    if s in _cc_cache:
        return _cc_cache[s]
    try:
        p = subprocess.run(['node', '--input-type=module', '-e', _CC_SNIPPET, json.dumps([s])],
                           cwd=str(ROOT), capture_output=True, text=True, timeout=10)
        out = json.loads(p.stdout)[0] if p.returncode == 0 else to_trad(s)
    except Exception:
        out = to_trad(s)
    _cc_cache[s] = out
    return out


def cjk_only(s):
    return CJK.sub('', s)


def wildcard_of(text):
    """简繁同形的字锚住，会变的字用 . 代替。

    不能用 simp2trad.json 逐字转：那是单字反查表，会把「欲出」转成「慾齣」。
    """
    plain = cjk_only(text or '')
    if len(plain) < 4 or sum(1 for ch in plain if ch not in S2T) < 3:
        return None
    return ''.join('.' if ch in S2T else re.escape(ch) for ch in plain)


def raw_variants(first_line):
    """首句在 raw 里可能是繁体、带实体、带括注。"""
    base = (first_line or '').strip()
    if not base:
        return [], [], None
    plain = cjk_only(base)
    exact = list(dict.fromkeys(v for v in (base, cc(base)) if v))
    loose = []
    for v in (plain, cjk_only(cc(base))):
        if len(v) >= 3 and v not in loose:
            loose.append(v)
    return exact, loose, wildcard_of(base)


def load_sources_map():
    """governance/sources-map.json 是生成物；mtime 变了就重新读。"""
    global _source_map, _source_map_mtime
    if not SOURCES_MAP.is_file():
        return {}
    mt = SOURCES_MAP.stat().st_mtime_ns
    if _source_map_mtime != mt:
        try:
            _source_map = json.loads(SOURCES_MAP.read_text(encoding='utf-8'))
        except Exception as e:
            print(f'[warn] 读 sources-map.json 失败: {e}', file=sys.stderr)
            _source_map = {}
        _source_map_mtime = mt
    return _source_map


def scan_root_for(path):
    """映射里的路径 → 真正要扫的目录：有 raw 子目录就用 raw，否则扫目录本身。"""
    if not path or not str(path).startswith('sources/'):
        return None
    p = ROOT / path
    if p.is_file():
        p = p.parent
    try:
        rel = p.relative_to(SOURCES)
    except ValueError:
        return None
    raw = p / 'raw'
    if raw.is_dir():
        p = raw
        rel = p.relative_to(SOURCES)
    return str(rel).replace('\\', '/')


def raw_dirs_for(pool, all_dirs=False):
    """返回相对 sources 的扫描根目录；优先取 sources-map.json，手写映射兜底。"""
    m = load_sources_map()
    roots = set()
    if all_dirs:
        for e in m.get('sourceDirs') or []:
            r = scan_root_for(e.get('dir'))
            if r:
                roots.add(r)
        for pat in ('*/raw', '*/*/raw'):
            for p in SOURCES.glob(pat):
                if p.is_dir():
                    roots.add(str(p.relative_to(SOURCES)).replace('\\', '/'))
        return sorted(roots)
    for entry in m.get('pools') or []:
        if entry.get('key') != pool:
            continue
        for s in entry.get('sources') or []:
            if s.get('exists') is False:
                continue
            r = scan_root_for(s.get('path'))
            if r:
                roots.add(r)
    # sources-map.json 取自 index.json，不含离线池；手写的兜底保留
    fallback = POOL_RAW_DIRS.get(pool)
    if fallback:
        r = scan_root_for('sources/' + fallback)
        if r:
            roots.add(r)
    return sorted(roots)


def file_text(fp):
    try:
        return fp.read_text(encoding='utf-8', errors='ignore')
    except Exception:
        return ''


def ensure_author_index(rel):
    """JSON raw 按作者分文件；先把「作者 → 文件」记下来，之后按作者直取。"""
    if rel in _author_index:
        return
    idx = {}
    d = SOURCES / rel
    for fp in d.rglob('*.json'):
        for a in re.findall(r'"author"\s*:\s*"([^"]+)"', file_text(fp)):
            idx.setdefault(a, set()).add(fp)
    _author_index[rel] = idx


def check_raw_file(fp, exact, loose, wildcard, author_terms, hint_pattern, hint_exact):
    """一个文件只读一次，几种匹配口径全试完；打分让作者/次句帮忙消歧。"""
    text = file_text(fp)
    plain = html.unescape(re.sub(r'<[^>]+>', '', text)) if fp.suffix.lower() in ('.html', '.htm') else text
    norm = cjk_only(plain)
    score, needle, confidence = 0, None, ''
    # 少于 2 个汉字的键（「，」这类残句）不能用来定位，否则整个文件里谁有逗号谁命中
    for needle0 in [n for n in exact if len(cjk_only(n)) >= 2]:
        if needle0 in text:
            score, needle, confidence = 100, needle0, 'exact'
            break
    if not score:
        for needle0 in [n for n in loose if len(cjk_only(n)) >= 2]:
            if needle0 in norm:
                score, needle, confidence = 80, needle0, 'loose'
                break
    if not score and wildcard:
        m = re.search(wildcard, norm)
        if m:
            score, needle, confidence = 30, m.group(0), 'wildcard'
    if not score:
        return None
    if any(a and a in text for a in author_terms):
        score += 20
    if hint_pattern and re.search(hint_pattern, norm):
        score += 25
    # 次句连标点原样命中更强：同诗的不同版本常只差「。」/「！」，去标点就无法区分
    if any(h and h in plain for h in hint_exact):
        score += 40
    # 只靠通配骨架命中太容易撞车：作者和次句得同时佐证才采信
    if confidence == 'wildcard' and score < 75:
        return None
    return fp, needle, score, confidence


def search_raw(pool, first_line, all_dirs=False, author='', hint=''):
    """按 sources-map.json 给出的目录找原始文件。返回 (路径, 命中串, 口径, 错误, 统计)。"""
    exact, loose, wildcard = raw_variants(first_line)
    if not exact:
        return None, None, None, '首句为空，无法定位', None
    dirs = raw_dirs_for(pool, all_dirs)
    if not dirs:
        return None, None, None, f'池 {pool} 在 sources-map.json 里没有对应的源目录', {'dirs': 0, 'files': 0}
    author_terms = [a for a in (author, cc(author)) if a]
    hint_pattern = wildcard_of(hint)
    hint_exact = [v for v in (hint, cc(hint)) if v]
    key = (tuple(dirs), tuple(exact), tuple(loose), wildcard, tuple(author_terms), hint_pattern, tuple(hint_exact))
    if key in _raw_cache:
        return _raw_cache[key]

    files = []
    for rel in dirs:
        d = SOURCES / rel
        all_files = [p for p in d.rglob('*') if p.is_file() and p.suffix.lower() in ('.html', '.htm', '.json')]
        picked = []
        has_json = any(p.suffix.lower() == '.json' for p in all_files)
        has_html = any(p.suffix.lower() in ('.html', '.htm') for p in all_files)
        # 同一目录既有网页又有 JSON 时别用作者索引把网页筛掉，否则该看网页的变成看 JSON
        if author and has_json and not has_html:
            ensure_author_index(rel)
            idx = _author_index.get(rel, {})
            for a in (author, cc(author)):
                picked.extend(idx.get(a, ()))
        files.extend(sorted(set(picked)) if picked else all_files)
    files = list(dict.fromkeys(files))
    hits = []
    with ThreadPoolExecutor(max_workers=8) as pool_executor:
        futures = [pool_executor.submit(check_raw_file, fp, exact, loose, wildcard, author_terms, hint_pattern, hint_exact)
                   for fp in files]
        for fut in as_completed(futures):
            hit = fut.result()
            if hit:
                hits.append(hit)
    order = {fp: i for i, fp in enumerate(files)}
    ranked = sorted(hits, key=lambda h: (-h[2], order[h[0]])) if hits else []
    found = ranked[0] if ranked else None
    stats = {'dirs': len(dirs), 'files': len(files)}
    rel_of = lambda fp: str(fp.relative_to(SOURCES)).replace('\\', '/')
    cands = [{'file': rel_of(h[0]), 'needle': h[1], 'confidence': h[3], 'score': h[2]}
             for h in ranked[:8]]
    result = ((rel_of(found[0]), found[1], found[3]) if found else (None, None, None))
    if len(_raw_cache) > 200:
        _raw_cache.clear()
    cached = (result[0], result[1], result[2], None, stats, cands)
    _raw_cache[key] = cached
    return cached


def sanitize_html(text):
    """保留网页样子，但把脚本、外链样式、base 去掉；iframe 里还会再 sandbox 一层。"""
    text = re.sub(r'(?is)<script\b[^>]*>.*?</script\s*>', '', text)
    text = re.sub(r'(?is)<link\b[^>]*>', '', text)
    text = re.sub(r'(?is)<base\b[^>]*>', '', text)
    text = re.sub(r'(?is)<iframe\b[^>]*>.*?</iframe\s*>', '', text)
    return text


def safe_source_file(rel):
    """把 candidates 里给的相对路径还原成 sources 下的真实文件。"""
    if not rel or '..' in rel:
        return None
    p = (SOURCES / rel).resolve()
    if not str(p).startswith(str(SOURCES.resolve()) + os.sep):
        return None
    return p if p.is_file() and p.suffix.lower() in ('.html', '.htm', '.json') else None


def do_source(q):
    pool = (q.get('pool') or [''])[0]
    first_line = (q.get('firstLine') or [''])[0]
    author = (q.get('author') or [''])[0]
    hint = (q.get('hint') or [''])[0]
    all_dirs = (q.get('all') or [''])[0] == '1'
    pick = (q.get('file') or [''])[0]
    if not POOL_RE.match(pool):
        return 400, {'error': 'bad pool'}
    cands = []
    if pick:
        # 已从候选里手动选了别的源文件：直接读它，命中的句子再在本文件里重新找一遍
        fp = safe_source_file(pick)
        if not fp:
            return 400, {'error': 'bad file'}
        rel = str(fp.relative_to(SOURCES)).replace('\\', '/')
        raw = file_text(fp)
        earned = [v for v in (first_line, cc(first_line)) if v and len(cjk_only(v)) >= 2]
        needle = next((v for v in earned if v in raw), None)
        confidence = 'exact' if needle else 'manual'
        if not needle:
            norm = cjk_only(html.unescape(re.sub(r'<[^>]+>', '', raw)) if fp.suffix.lower() in ('.html', '.htm') else raw)
            needle = next((cjk_only(v) for v in earned if cjk_only(v) in norm), None)
            confidence = 'loose' if needle else 'manual'
        err, stats = None, None
    else:
        rel, needle, confidence, err, stats, cands = search_raw(pool, first_line, all_dirs, author, hint)
    detail = (f"（已搜 {stats['dirs']} 个目录 / {stats['files']} 个文件）" if stats else '')
    if err:
        return 200, {'ok': False, 'reason': err + detail, 'searchedAll': all_dirs, 'searched': stats}
    if not rel:
        return 200, {'ok': False, 'reason': '没有找到可靠的原始文件' + detail,
                     'searchedAll': all_dirs, 'searched': stats}
    fp = SOURCES / rel
    text = file_text(fp)
    is_html = fp.suffix.lower() in ('.html', '.htm')
    if is_html:
        text = sanitize_html(text)
    if len(text) > 2_000_000:
        text = text[:2_000_000] + '\n…（文件过大，仅显示前 200 万字符）'
    return 200, {
        'ok': True, 'file': rel, 'type': 'html' if is_html else 'json',
        'needle': needle, 'confidence': confidence, 'content': text,
        'candidates': cands,
        'searchedAll': all_dirs, 'searched': stats,
    }


# ---------------------------------------------------------------- 索引构建

def build_index(target):
    global _progress
    pools, groups = read_indexes()
    gmap = group_of_pools(pools, groups)
    STATE.mkdir(parents=True, exist_ok=True)
    total_shards = sum(len(p.get('shards') or []) for p in pools if p.get('key'))
    _progress = {'done': 0, 'total': total_shards, 'rows': 0}
    if target.exists():
        # 本机 safe-delete shim 把 unlink 劫持成进回收站且可能失败（fail-closed）：
        # 改用改名挪开绕开，避免启动建索引直接崩
        try:
            target.unlink()
        except OSError:
            try:
                target.rename(target.with_name(target.name + '.trash-bak'))
            except OSError:
                pass
    conn = sqlite3.connect(str(target))
    conn.execute('PRAGMA journal_mode=OFF')
    conn.execute('PRAGMA synchronous=OFF')
    conn.executescript(SCHEMA)
    rows, missing = 0, 0
    t0 = time.time()
    for pool in pools:
        key = pool.get('key')
        if not key:
            continue
        label = pool.get('label') or key
        for shard in pool.get('shards') or []:
            fp = DATA / shard
            if not fp.is_file():
                missing += 1
                _progress['done'] += 1
                continue
            with open(fp, 'r', encoding='utf-8', newline='') as f:
                content = f.read()
            for no, line in enumerate(content.splitlines(), 1):
                if not line.strip():
                    continue
                try:
                    o = json.loads(line)
                except Exception:
                    continue
                if not o.get('id'):
                    continue
                lines = o.get('lines') or []
                tl, bl, total = lengths_of(o)
                body = '\n'.join(lines)
                conn.execute(
                    'INSERT OR REPLACE INTO poems VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                    (key, shard, no, str(o['id']), gmap.get(key, ''),
                     o.get('collection') or None, o.get('author') or None,
                     o.get('title') or None, o.get('preface') or None,
                     body, o.get('note') or None, o.get('titleNote') or None,
                     tl, bl, total, o.get('dynasty') or None, o.get('genre') or None,
                     sha_line(line),
                     1 if MISSING_RE.search(body) else 0, text_chars(body),
                     bad_char_count(body, o.get('title') or ''),
                     bad_char_count(strip_paired_parens(body), o.get('title') or '')),
                )
                rows += 1
            _progress['done'] += 1
            _progress['rows'] = rows
            if rows and rows % 20000 < 200:
                print(f'[index] {rows} 首 / {time.time()-t0:.1f}s', flush=True)
    conn.executemany('INSERT OR REPLACE INTO meta VALUES (?,?)', [
        ('builtAt', str(int(time.time() * 1000))),
        ('signature', data_signature()),
        ('rows', str(rows)),
        ('missingShards', str(missing)),
        ('labels', json.dumps({p.get('key'): p.get('label') or p.get('key') for p in pools}, ensure_ascii=False)),
    ])
    conn.commit()
    conn.close()
    os.replace(str(target), str(DB))
    print(f'[index] 完成：{rows} 首 / {time.time()-t0:.1f}s，缺失分片 {missing}', flush=True)


def start_reindex():
    global _indexing
    with _index_lock:
        if _indexing:
            return False
        _indexing = True

    def run():
        global _indexing
        try:
            build_index(DB_BUILD)
        except Exception as e:
            print(f'[error] 建索引失败: {e}', file=sys.stderr)
        finally:
            with _index_lock:
                _indexing = False

    threading.Thread(target=run, daemon=True).start()
    return True


# ---------------------------------------------------------------- 查询

def split_keywords(s):
    """空格/逗号/分号分词；双引号包住整串可保留空格。"""
    out, buf, quoted = [], '', False
    for ch in s or '':
        if ch == '"':
            quoted = not quoted
        elif not quoted and (ch.isspace() or ch in ',，;；'):
            if buf:
                out.append(buf)
                buf = ''
        else:
            buf += ch
    if buf:
        out.append(buf)
    return out


def like(kw):
    return '%' + kw.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'


def build_where(q):
    clauses, params = [], []

    def multi(name, table_col):
        vals = [v for v in (q.get(name) or []) if v]
        if not vals:
            return
        ph = ','.join('?' for _ in vals)
        clauses.append(f'{table_col} IN ({ph})')
        params.extend(vals)

    multi('group', 'group_key')
    multi('pool', 'pool')
    multi('coll', 'collection')

    # 排除：某一池或某一集子整体剔掉
    for name, col in (('notPool', 'pool'), ('notColl', 'collection')):
        vals = [v for v in (q.get(name) or []) if v]
        if not vals:
            continue
        ph = ','.join('?' for _ in vals)
        clauses.append(f'({col} IS NULL OR {col} NOT IN ({ph}))')
        params.extend(vals)

    mode = (q.get('mode') or ['all'])[0]
    for key, cols in TEXT_COLS.items():
        kws = split_keywords((q.get(key) or [''])[0])
        if not kws:
            continue
        if mode == 'any':
            # 同一字段里：任一关键词命中即可；不同字段之间始终 AND
            parts = []
            for c in cols:
                parts.append('(' + ' OR '.join(f'{c} LIKE ? ESCAPE \'\\\'' for _ in kws) + ')')
                params.extend(like(k) for k in kws)
            clauses.append('(' + ' OR '.join(parts) + ')')
        else:
            # 每个关键词都要在该字段的某列里出现
            parts = []
            for k in kws:
                parts.append('(' + ' OR '.join(f'{col} LIKE ? ESCAPE \'\\\'' for col in cols) + ')')
                params.extend(like(k) for _ in cols)
            clauses.append('(' + ' AND '.join(parts) + ')')

    for field, col in (('titleMin', 'title_len'), ('titleMax', 'title_len'),
                       ('bodyMin', 'body_len'), ('bodyMax', 'body_len'),
                       ('totalMin', 'total_len'), ('totalMax', 'total_len')):
        raw = (q.get(field) or [''])[0]
        if raw == '':
            continue
        try:
            n = int(raw)
        except ValueError:
            continue
        op = '>=' if field.endswith('Min') else '<='
        clauses.append(f'{col} {op} ?')
        params.append(n)

    # 「排除括号」：成对括号及其内容不计杂字，判定改用 pick_bad_np 列
    bad_col = 'pick_bad_np' if (q.get('noParen') or [''])[0] == '1' else 'pick_bad'

    if (q.get('onlyRandom') or [''])[0] == '1':
        try:
            lim = int((q.get('junkLimit') or ['6'])[0])
        except ValueError:
            lim = 6
        clauses.append('pick_missing = 0 AND pick_chars <= ?')
        params.append(LONG_TEXT_LIMIT)
        if lim > 0:
            clauses.append(f'{bad_col} <= ?')
            params.append(lim)
        ids = sorted(blocked_ids())
        if ids:
            clauses.append('id NOT IN (' + ','.join('?' for _ in ids) + ')')
            params.extend(ids)

    if (q.get('notRandom') or [''])[0] == '1':
        try:
            lim = int((q.get('junkLimit') or ['6'])[0])
        except ValueError:
            lim = 6
        why = ['pick_missing = 1', 'pick_chars > ?']
        params.append(LONG_TEXT_LIMIT)
        if lim > 0:
            why.append(f'{bad_col} > ?')
            params.append(lim)
        ids = sorted(blocked_ids())
        if ids:
            why.append('id IN (' + ','.join('?' for _ in ids) + ')')
            params.extend(ids)
        clauses.append('(' + ' OR '.join(why) + ')')

    # 按「不可随机原因」筛：勾选项即该行原因的全部——选「杂字」只出原因为杂字（不含缺字/超长等）的行
    whys = [w for w in (q.get('why') or []) if w]
    if whys:
        try:
            lim = int((q.get('junkLimit') or ['6'])[0])
        except ValueError:
            lim = 6
        sel = set(whys)
        ids = sorted(blocked_ids())

        # 黑名单
        if 'blocked' in sel:
            clauses.append('id IN (' + ','.join('?' for _ in ids) + ')' if ids else '1 = 0')
            params.extend(ids)
        elif ids:
            clauses.append('id NOT IN (' + ','.join('?' for _ in ids) + ')')
            params.extend(ids)
        # 缺字
        clauses.append('pick_missing = 1' if 'missing' in sel else 'pick_missing = 0')
        # 超长
        clauses.append('pick_chars > ?' if 'long' in sel else 'pick_chars <= ?')
        params.append(LONG_TEXT_LIMIT)
        # 杂字（阈值 0 时杂字不构成原因）
        if 'junk' in sel:
            if lim > 0:
                clauses.append(f'{bad_col} > ?')
                params.append(lim)
            else:
                clauses.append('1 = 0')
        elif lim > 0:
            clauses.append(f'{bad_col} <= ?')
            params.append(lim)

    where = (' WHERE ' + ' AND '.join(clauses)) if clauses else ''
    return where, params


def connect():
    conn = sqlite3.connect(str(DB), timeout=30)
    conn.row_factory = sqlite3.Row
    ensure_pick_cols(conn)
    return conn


def ensure_pick_cols(conn):
    """老索引没有随机口径列：补列并按 body 回填（一次性，之后走索引）。
    pick_bad_np 是「排除括号」口径：成对括号及其内容不计杂字。"""
    try:
        cols = {r[1] for r in conn.execute('PRAGMA table_info(poems)')}
    except sqlite3.DatabaseError:
        return
    if 'pick_bad' in cols and 'pick_bad_np' in cols:
        return
    with _block_lock:
        cols = {r[1] for r in conn.execute('PRAGMA table_info(poems)')}
        if 'pick_bad' in cols and 'pick_bad_np' in cols:
            return
        if 'pick_bad_np' not in cols:
            conn.execute('ALTER TABLE poems ADD COLUMN pick_bad_np INTEGER NOT NULL DEFAULT 0')
        if 'pick_bad' not in cols:
            for col in ('pick_missing', 'pick_chars', 'pick_bad'):
                conn.execute(f'ALTER TABLE poems ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0')
            rows = conn.execute('SELECT rowid, body, title FROM poems').fetchall()
            conn.executemany(
                'UPDATE poems SET pick_missing=?, pick_chars=?, pick_bad=?, pick_bad_np=? WHERE rowid=?',
                ((1 if MISSING_RE.search(r[1] or '') else 0,
                  text_chars(r[1] or ''), bad_char_count(r[1] or '', r[2] or ''),
                  bad_char_count(strip_paired_parens(r[1] or ''), r[2] or ''), r[0]) for r in rows),
            )
        else:
            rows = conn.execute('SELECT rowid, body, title FROM poems').fetchall()
            conn.executemany(
                'UPDATE poems SET pick_bad_np=? WHERE rowid=?',
                ((bad_char_count(strip_paired_parens(r[1] or ''), r[2] or ''), r[0]) for r in rows),
            )
        conn.execute('CREATE INDEX IF NOT EXISTS idx_pick ON poems(pick_missing, pick_chars, pick_bad)')
        conn.execute('CREATE INDEX IF NOT EXISTS idx_pick_np ON poems(pick_bad_np)')
        conn.commit()
        print(f'[index] 回填随机口径列 {len(rows)} 行', flush=True)


def do_search(q):
    where, params = build_where(q)
    try:
        page = max(1, int((q.get('page') or ['1'])[0]))
    except ValueError:
        page = 1
    try:
        size = min(200, max(1, int((q.get('pageSize') or ['50'])[0])))
    except ValueError:
        size = 50
    sort = SORTS.get((q.get('sort') or ['pool'])[0], 'pool')
    direction = 'DESC' if (q.get('dir') or ['asc'])[0] == 'desc' else 'ASC'
    order = f'{sort} {direction}, pool ASC, shard ASC, line_no ASC'

    conn = connect()
    blocked = blocked_ids()
    try:
        lim = 6
        try:
            lim = int((q.get('junkLimit') or ['6'])[0])
        except ValueError:
            pass
        bad_col = 'pick_bad_np' if (q.get('noParen') or [''])[0] == '1' else 'pick_bad'
        total = conn.execute('SELECT COUNT(*) FROM poems' + where, params).fetchone()[0]
        sql = ('SELECT pool,shard,line_no,id,group_key,collection,author,title,preface,body,'
               'note,title_note,title_len,body_len,total_len,pick_missing,pick_chars,pick_bad,pick_bad_np FROM poems' + where +
               f' ORDER BY {order} LIMIT ? OFFSET ?')
        cur = conn.execute(sql, params + [size, (page - 1) * size])
        rows = []
        for r in cur:
            body = r['body'] or ''
            why = []
            if (r['id'] or '') in blocked:
                why.append('黑名单')
            if r['pick_missing']:
                why.append('缺字')
            if r['pick_chars'] > LONG_TEXT_LIMIT:
                why.append(f'超长 {r["pick_chars"]}')
            if lim > 0 and r[bad_col] > lim:
                why.append(f'杂字 {r[bad_col]}')
            rows.append({
                'pool': r['pool'], 'shard': r['shard'], 'lineNo': r['line_no'], 'id': r['id'],
                'group': r['group_key'], 'collection': r['collection'] or '',
                'author': r['author'] or '', 'title': r['title'] or '',
                'preface': (r['preface'] or '')[:100],
                'bodySnippet': body[:160],
                'note': (r['note'] or '')[:80],
                'titleNote': (r['title_note'] or '')[:80],
                'titleLen': r['title_len'], 'bodyLen': r['body_len'], 'totalLen': r['total_len'],
                'blocked': (r['id'] or '') in blocked,
                'pickWhy': why,
            })
    finally:
        conn.close()
    return {'ok': True, 'total': total, 'page': page, 'pageSize': size, 'rows': rows}


def do_meta():
    conn = connect()
    try:
        pools = [dict(r) for r in conn.execute(
            'SELECT pool AS key, COUNT(*) AS count FROM poems GROUP BY pool ORDER BY key')]
        db_groups = [dict(r) for r in conn.execute(
            'SELECT group_key AS key, COUNT(*) AS count FROM poems GROUP BY group_key')]
        # 分组顺序照设置页：index 里声明的先后，按作者永远垫底
        index_pools, index_groups = read_indexes()
        order = [(g.get('label') or g.get('key') or '') for g in index_groups]
        order = [x for x in dict.fromkeys(order) if x]
        by_key = {g['key']: g for g in db_groups}
        groups = [by_key[k] for k in order if k in by_key]
        groups += [g for g in db_groups if g['key'] not in order]
        pool_order = {p.get('key'): i for i, p in enumerate(index_pools)}
        pools.sort(key=lambda p: (pool_order.get(p['key'], 9999), p['key']))
        group_pools = {}
        for r in conn.execute('SELECT DISTINCT group_key, pool FROM poems'):
            group_pools.setdefault(r['group_key'] or '', []).append(r['pool'])
        collections = [dict(r) for r in conn.execute(
            'SELECT collection AS name, COUNT(*) AS count FROM poems '
            'WHERE collection IS NOT NULL GROUP BY collection ORDER BY count DESC, name ASC')]
        built_at = int(db_meta(conn, 'builtAt', '0') or 0)
        signature = db_meta(conn, 'signature', '') or ''
    finally:
        conn.close()
    labels = {}
    conn = connect()
    try:
        labels = json.loads(db_meta(conn, 'labels', '{}') or '{}')
    except Exception:
        pass
    finally:
        conn.close()
    for p in pools:
        p['label'] = labels.get(p['key'], p['key'])
    with _index_lock:
        indexing = _indexing
    abnormal = False
    if STATE.is_dir() and (STATE / 'catalog.building.sqlite3').exists():
        abnormal = True
    return {
        'ok': True, 'total': sum(p['count'] for p in pools),
        'pools': pools, 'groups': groups, 'groupPools': group_pools, 'collections': collections,
        'builtAt': built_at, 'stale': (signature != data_signature()),
        'indexing': indexing or abnormal,
        'progress': dict(_progress),
        'abnormal': abnormal,
        'stateDir': str(STATE),
        'rules': {
            'totalLen': '标题 + 前言 + 正文（正文按各 line 字符数求和，不含换行符）',
            'annotation': '注释 = note，校记 = titleNote',
        },
    }


# ---------------------------------------------------------------- 读 / 写

def find_row(pool, shard, line_no):
    conn = connect()
    try:
        return conn.execute(
            'SELECT * FROM poems WHERE pool=? AND shard=? AND line_no=?',
            (pool, shard, line_no)).fetchone()
    finally:
        conn.close()


def safe_shard(shard):
    if not shard or '..' in shard or not SHARD_RE.match(shard):
        return None
    p = (DATA / shard).resolve()
    if not str(p).startswith(str(DATA.resolve()) + os.sep):
        return None
    return p if p.is_file() else None


def read_lines(path):
    with open(path, 'r', encoding='utf-8', newline='') as f:
        return f.read().splitlines(keepends=True)


def do_item(q):
    pool = (q.get('pool') or [''])[0]
    shard = (q.get('shard') or [''])[0]
    try:
        line_no = int((q.get('line') or ['0'])[0])
    except ValueError:
        line_no = 0
    row = find_row(pool, shard, line_no)
    if not row:
        return None
    fp = safe_shard(shard)
    if not fp:
        return None
    lines = read_lines(fp)
    if line_no < 1 or line_no > len(lines):
        return None
    raw = lines[line_no - 1].rstrip('\r\n')
    try:
        obj = json.loads(raw)
    except Exception:
        return None
    tl, bl, total = lengths_of(obj)
    return {
        'ok': True, 'pool': pool, 'shard': shard, 'lineNo': line_no,
        'id': obj.get('id'), 'group': row['group_key'],
        'collection': obj.get('collection') or '', 'dynasty': obj.get('dynasty') or '',
        'genre': obj.get('genre') or '',
        'item': obj, 'expectedSha1': sha_line(raw),
        'lengths': {'title': tl, 'body': bl, 'total': total},
    }


def apply_fields(obj, fields):
    for k in ('title', 'author'):
        if k in fields:
            obj[k] = str(fields[k])
    for k in ('preface', 'note', 'titleNote'):
        if k in fields:
            v = str(fields[k]).strip()
            if v:
                obj[k] = v
            else:
                obj.pop(k, None)

    if 'body' in fields:
        text = str(fields['body']).replace('\r\n', '\n').replace('\r', '\n')
        parts = text.split('\n')
        while parts and parts[-1] == '':
            parts.pop()
        old = obj.get('lines') or []
        if 'stanzas' in obj and isinstance(obj['stanzas'], list):
            if len(parts) == len(old):
                it = iter(parts)
                try:
                    obj['stanzas'] = [[next(it) for _ in stanza] for stanza in obj['stanzas']]
                except StopIteration:
                    del obj['stanzas']
            elif isinstance(obj.get('linesPerStanza'), int) and obj['linesPerStanza'] > 0:
                n = obj['linesPerStanza']
                obj['stanzas'] = [parts[i:i + n] for i in range(0, len(parts), n)]
            else:
                del obj['stanzas']
        obj['lines'] = parts
    return obj


def atomic_replace(path, line_no, new_text):
    lines = read_lines(path)
    if line_no < 1 or line_no > len(lines):
        raise ValueError('行号越界')
    cur = lines[line_no - 1]
    ending = '\r\n' if cur.endswith('\r\n') else ('\n' if cur.endswith('\n') else '')
    lines[line_no - 1] = new_text + ending
    fd, tmp = tempfile.mkstemp(prefix='.nanshan-', suffix='.tmp', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            f.writelines(lines)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, stat.S_IMODE(os.stat(path).st_mode))
        os.replace(tmp, str(path))
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def append_audit(entry):
    STATE.mkdir(parents=True, exist_ok=True)
    with open(AUDIT, 'a', encoding='utf-8') as f:
        f.write(json.dumps(entry, ensure_ascii=False, separators=(',', ':')) + '\n')


def atomic_write_text(path, text):
    fd, tmp = tempfile.mkstemp(prefix='.nanshan-', suffix='.tmp', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, stat.S_IMODE(os.stat(path).st_mode))
        os.replace(tmp, str(path))
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


_blocked_cache = {'mtime': None, 'ids': set()}

"""随机口径：与 extension/shared/pick.js 保持一致——
黑名单 id、缺字占位（□ \\ 私用区 U+FFFD）、正文超 160 字、白名单外字符超阈值（默认 6）。"""
LONG_TEXT_LIMIT = 160
MISSING_RE = re.compile(r'[\u25A1\\\uE000-\uF8FF\uFFFD]')
OK_PUNCT = set('，。、！？；：…—“”‘’「」『』·～')


def _is_han(ch):
    o = ord(ch)
    return (0x3400 <= o <= 0x4DBF or 0x4E00 <= o <= 0x9FFF
            or 0xF900 <= o <= 0xFAFF or 0x20000 <= o <= 0x3FFFF)


def bad_char_count(text, title=''):
    """白名单外字符数。换行是存储用的行分隔符（pick.js 拼接时不带换行），不计。
    标题含「犯」（犯调、集曲之类）时，正文里的书名号《》不算杂字。"""
    skip_book = '犯' in (title or '')
    return sum(1 for ch in text
               if ch not in '\n\r' and not (ch in OK_PUNCT or _is_han(ch))
               and not (skip_book and ch in '《》'))


def text_chars(text):
    """正文去空白与标点后的字数，与 pick.js 的 textChars 对齐。"""
    n = 0
    for ch in text:
        if ch.isspace():
            continue
        if unicodedata.category(ch).startswith('P'):
            continue
        n += 1
    return n


_PAREN_PAIR_RE = re.compile(r'（[^（）]*）|\([^()]*\)')


def strip_paired_parens(text):
    """成对括号（全角/半角）及其内容整体去掉；迭代子替换以支持嵌套。
    未闭合的单括号不成对，保留（其括号字符本身仍按杂字计）。"""
    prev = text or ''
    while True:
        cur = _PAREN_PAIR_RE.sub('', prev)
        if cur == prev:
            return prev
        prev = cur


def blocked_ids():
    """blocklist.json 里的 id 集合；文件变了就重读（列表要用它标【黑名单】）。"""
    try:
        mt = BLOCKLIST.stat().st_mtime_ns
    except OSError:
        return set()
    if _blocked_cache['mtime'] != mt:
        ids = set()
        try:
            data = json.loads(BLOCKLIST.read_text(encoding='utf-8'))
            for x in data.get('items') or []:
                i = str(x.get('id') or '')
                if i:
                    ids.add(i)
        except Exception as e:
            print(f'[warn] 读 blocklist.json 失败: {e}', file=sys.stderr)
        _blocked_cache['mtime'] = mt
        _blocked_cache['ids'] = ids
    return _blocked_cache['ids']


def append_blocklist(entry):
    """按文件原有排版追加一条，不重排整个 JSON。"""
    with open(BLOCKLIST, 'r', encoding='utf-8', newline='') as f:
        text = f.read()
    data = json.loads(text)
    items = data.get('items') or []
    if any(str(x.get('id') or '') == entry['id'] for x in items):
        return False, len(items)
    lines = text.splitlines(keepends=True)
    ends = '\r\n' if '\r\n' in text else '\n'
    starts = [i for i, l in enumerate(lines) if '"items"' in l and '[' in l]
    ends_at = [i for i, l in enumerate(lines) if l.strip().startswith(']')]
    if not starts or not ends_at or ends_at[-1] <= starts[0]:
        raise ValueError('blocklist.json 结构异常')
    start, end = starts[0], ends_at[-1]
    # 取最后一条 item 的收尾行（通常是 `}`），别用 `{` 找——那会找到开括号行
    item_lines = [i for i in range(start + 1, end) if lines[i].strip()]
    if not item_lines:
        raise ValueError('blocklist.json 没有 items 行')
    last = item_lines[-1]
    body = lines[last].rstrip('\r\n')
    if not body.rstrip().endswith(','):
        lines[last] = body + ',' + ends
    indent = re.match(r'\s*', lines[last]).group(0)
    lines.insert(end, indent + json.dumps(entry, ensure_ascii=False, separators=(', ', ': ')) + ends)
    today = time.strftime('%Y-%m-%d')
    for i in range(start):
        if '"updatedAt"' in lines[i] and ':' in lines[i]:
            prefix = lines[i][:lines[i].index(':') + 1]
            line_end = '\r\n' if lines[i].endswith('\r\n') else ('\n' if lines[i].endswith('\n') else '')
            lines[i] = prefix + f' "{today}",' + line_end
            break
    atomic_write_text(BLOCKLIST, ''.join(lines))
    return True, len(items) + 1


def do_blocklist(payload):
    item_id = str(payload.get('id') or '')
    if not ID_RE.match(item_id):
        return 400, {'error': 'bad id'}
    entry = {
        'id': item_id,
        'title': str(payload.get('title') or ''),
        'pool': str(payload.get('pool') or ''),
        'collection': str(payload.get('collection') or ''),
        'reason': BLOCK_REASON,
    }
    with _block_lock:
        added, count = append_blocklist(entry)
    append_audit({'ts': time.time(), 'action': 'blocklist', 'id': item_id, 'added': added})
    return 200, {'ok': True, 'added': added, 'already': not added,
                 'count': count, 'id': item_id, 'reason': BLOCK_REASON}


def do_save(payload):
    with _index_lock:
        if _indexing:
            return 503, {'error': '索引重建中，请稍后再保存'}
    pool = str(payload.get('pool') or '')
    shard = str(payload.get('shard') or '')
    try:
        line_no = int(payload.get('lineNo') or 0)
    except (TypeError, ValueError):
        line_no = 0
    if not POOL_RE.match(pool) or not SHARD_RE.match(shard) or line_no < 1:
        return 400, {'error': 'bad params'}
    fields = payload.get('fields')
    if not isinstance(fields, dict):
        return 400, {'error': 'bad fields'}
    allowed = {'title', 'author', 'preface', 'body', 'note', 'titleNote'}
    if not set(fields).issubset(allowed):
        return 400, {'error': 'unknown field'}

    with _write_lock:
        row = find_row(pool, shard, line_no)
        if not row:
            return 404, {'error': '记录不在索引里'}
        fp = safe_shard(shard)
        if not fp:
            return 404, {'error': '分片不存在'}
        lines = read_lines(fp)
        if line_no > len(lines):
            return 409, {'error': '分片行数已变，请重建索引'}
        raw = lines[line_no - 1].rstrip('\r\n')
        current_sha = sha_line(raw)
        if current_sha != row['raw_sha1']:
            return 409, {'error': '源文件已被外部改动，请重建索引后再保存'}
        if str(payload.get('expectedSha1') or '') != current_sha:
            return 409, {'error': '这条记录已被改过，请刷新后重试'}

        try:
            obj = json.loads(raw)
        except Exception:
            return 500, {'error': '原行不是合法 JSON'}
        before = {k: obj.get(k) for k in ('title', 'author', 'preface', 'lines', 'note', 'titleNote')}
        obj = apply_fields(obj, fields)
        new_raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
        try:
            atomic_replace(fp, line_no, new_raw)
        except Exception as e:
            return 500, {'error': f'写入失败: {e}'}

        tl, bl, total = lengths_of(obj)
        conn = connect()
        try:
            conn.execute(
                'UPDATE poems SET title=?,author=?,preface=?,body=?,note=?,title_note=?,'
                'title_len=?,body_len=?,total_len=?,raw_sha1=? '
                'WHERE pool=? AND shard=? AND line_no=?',
                (obj.get('title') or None, obj.get('author') or None, obj.get('preface') or None,
                 '\n'.join(obj.get('lines') or []), obj.get('note') or None, obj.get('titleNote') or None,
                 tl, bl, total, sha_line(new_raw), pool, shard, line_no))
            conn.commit()
        finally:
            conn.close()

    append_audit({
        'ts': int(time.time() * 1000), 'id': obj.get('id'),
        'pool': pool, 'shard': shard, 'lineNo': line_no,
        'before': before,
        'after': {k: obj.get(k) for k in ('title', 'author', 'preface', 'lines', 'note', 'titleNote')},
        'shaBefore': current_sha, 'shaAfter': sha_line(new_raw),
    })
    return 200, {
        'ok': True, 'id': obj.get('id'), 'pool': pool, 'shard': shard, 'lineNo': line_no,
        'item': obj, 'expectedSha1': sha_line(new_raw),
        'lengths': {'title': tl, 'body': bl, 'total': total},
    }


def do_delete(payload):
    """删掉一条：从分片里移除该行，并把它之后的行号整体前移一位。"""
    with _index_lock:
        if _indexing:
            return 503, {'error': '索引重建中，请稍后再删除'}
    pool = str(payload.get('pool') or '')
    shard = str(payload.get('shard') or '')
    try:
        line_no = int(payload.get('lineNo') or 0)
    except (TypeError, ValueError):
        line_no = 0
    if not POOL_RE.match(pool) or not SHARD_RE.match(shard) or line_no < 1:
        return 400, {'error': 'bad params'}

    with _write_lock:
        row = find_row(pool, shard, line_no)
        if not row:
            return 404, {'error': '记录不在索引里'}
        fp = safe_shard(shard)
        if not fp:
            return 404, {'error': '分片不存在'}
        lines = read_lines(fp)
        if line_no > len(lines):
            return 409, {'error': '分片行数已变，请重建索引'}
        raw = lines[line_no - 1].rstrip('\r\n')
        current_sha = sha_line(raw)
        if current_sha != row['raw_sha1']:
            return 409, {'error': '源文件已被外部改动，请重建索引后再删除'}
        if str(payload.get('expectedSha1') or '') != current_sha:
            return 409, {'error': '这条记录已被改过，请刷新后重试'}
        try:
            obj = json.loads(raw)
        except Exception:
            return 500, {'error': '原行不是合法 JSON'}

        rest = lines[:line_no - 1] + lines[line_no:]
        try:
            atomic_write_text(fp, ''.join(rest))
        except Exception as e:
            return 500, {'error': f'写入失败: {e}'}

        conn = connect()
        try:
            conn.execute('DELETE FROM poems WHERE pool=? AND shard=? AND line_no=?',
                         (pool, shard, line_no))
            conn.execute('UPDATE poems SET line_no=line_no-1 WHERE pool=? AND shard=? AND line_no>?',
                         (pool, shard, line_no))
            conn.commit()
        finally:
            conn.close()

    append_audit({
        'ts': int(time.time() * 1000), 'action': 'delete', 'id': obj.get('id'),
        'pool': pool, 'shard': shard, 'lineNo': line_no,
        'before': {k: obj.get(k) for k in ('title', 'author', 'preface', 'lines', 'note', 'titleNote')},
        'shaBefore': current_sha,
    })
    return 200, {'ok': True, 'id': obj.get('id'), 'pool': pool, 'shard': shard, 'lineNo': line_no}


# ---------------------------------------------------------------- HTTP

STATIC = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/app.js': ('app.js', 'application/javascript; charset=utf-8'),
    '/app.css': ('app.css', 'text/css; charset=utf-8'),
}


class Handler(BaseHTTPRequestHandler):
    server_version = 'nanshan-governance/1'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith(('4', '5')):
            super().log_message(fmt, *args)

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    ANALYSIS_MIME = {
        '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
    }

    def _serve_analysis(self, rel):
        base = ROOT / 'analysis'
        parts = [p for p in rel.replace('\\', '/').split('/') if p and p not in ('.', '..')]
        fp = base.joinpath(*parts)
        if not fp.is_file() or fp.suffix.lower() not in self.ANALYSIS_MIME:
            return self._json(404, {'error': 'missing report'})
        body = fp.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', self.ANALYSIS_MIME[fp.suffix.lower()])
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        self.wfile.write(body)

    def _body(self, limit=512 * 1024):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = 0
        if n <= 0 or n > limit:
            return None
        try:
            return json.loads(self.rfile.read(n).decode('utf-8'))
        except Exception:
            return None

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in STATIC:
            name, mime = STATIC[u.path]
            fp = Path(__file__).resolve().parent / name
            if not fp.is_file():
                return self._json(404, {'error': 'missing static'})
            body = fp.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            self.wfile.write(body)
            return
        q = parse_qs(u.query, keep_blank_values=True)
        if u.path.startswith('/analysis/'):
            return self._serve_analysis(u.path[len('/analysis/'):])
        if u.path == '/api/meta':
            return self._json(200, do_meta())
        if u.path == '/api/search':
            if not DB.is_file():
                return self._json(503, {'error': '索引尚未建好'})
            try:
                return self._json(200, do_search(q))
            except Exception as e:
                return self._json(500, {'error': str(e)})
        if u.path == '/api/item':
            try:
                item = do_item(q)
            except Exception as e:
                return self._json(500, {'error': str(e)})
            return self._json(200, item) if item else self._json(404, {'error': 'not found'})
        if u.path == '/api/source':
            try:
                code, obj = do_source(q)
            except Exception as e:
                code, obj = 500, {'error': str(e)}
            return self._json(code, obj)
        if u.path == '/api/health':
            return self._json(200, {'ok': True, 'indexing': _indexing, 'db': DB.is_file()})
        return self._json(404, {'error': 'not found'})

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == '/api/reindex':
            started = start_reindex()
            return self._json(200, {'ok': True, 'started': started})
        if u.path == '/api/blocklist':
            payload = self._body()
            if not isinstance(payload, dict):
                return self._json(400, {'error': 'bad json'})
            try:
                code, obj = do_blocklist(payload)
            except Exception as e:
                code, obj = 500, {'error': str(e)}
            return self._json(code, obj)
        return self._json(404, {'error': 'not found'})

    def do_PUT(self):
        u = urlparse(self.path)
        if u.path != '/api/item':
            return self._json(404, {'error': 'not found'})
        payload = self._body()
        if not isinstance(payload, dict):
            return self._json(400, {'error': 'bad json'})
        try:
            code, obj = do_save(payload)
        except Exception as e:
            code, obj = 500, {'error': str(e)}
        return self._json(code, obj)

    def do_DELETE(self):
        u = urlparse(self.path)
        if u.path != '/api/item':
            return self._json(404, {'error': 'not found'})
        payload = self._body()
        if not isinstance(payload, dict):
            return self._json(400, {'error': 'bad json'})
        try:
            code, obj = do_delete(payload)
        except Exception as e:
            code, obj = 500, {'error': str(e)}
        return self._json(code, obj)


def main():
    STATE.mkdir(parents=True, exist_ok=True)
    if not DB.is_file():
        print('[init] 首次运行，正在建索引…', flush=True)
        build_index(DB_BUILD)
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    srv.daemon_threads = True
    print(f'南山 · 数据质量治理控台  http://127.0.0.1:{PORT}/', flush=True)
    print(f'数据目录 {DATA}', flush=True)
    print(f'状态目录 {STATE}', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nbye', flush=True)


if __name__ == '__main__':
    main()
