#!/usr/bin/env python3
"""
南山 · 轻量定位服务
------------------------------------------------------------
只干三件事：
  1. /locate  记住「某首诗的 id 落在哪个池的哪个分片里」——分享链接深链直取
  2. /poem    直接把那一首读出来回给前端，浏览器一个 ndjson 都不用下
  3. /hit     统计池的访问热度——随机取诗时可以优先从热门池里挑

查找用的是字节级子串匹配（'"id":"xxx"'），不解 JSON，一个分片扫到底也就几毫秒；
映射没命中时服务端自己扫全库，同一时刻只允许一个扫描在跑，避免把 1.6G 的小机器打满。
数据量很小，全部放内存，定时原子落盘，重启自动恢复。
只监听 127.0.0.1，由 nginx 反代 /_api/ 过来；不对外暴露端口。
"""

import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

HOST = '127.0.0.1'
PORT = 8090
DATA_DIR = '/var/lib/nanshan'
MAP_FILE = os.path.join(DATA_DIR, 'locate.json')
STATS_FILE = os.path.join(DATA_DIR, 'pools.json')
# 跨设备同步的设置：一个同步码对应一个文件
SET_DIR = os.path.join(DATA_DIR, 'settings')
SET_LIMIT = 128 * 1024      # 单个设置体积上限（含自定义背景图时可能不小，但别无限大）
SET_MAX_KEYS = 5000         # 同步码数量上限，防止被刷爆磁盘
KEY_RE = re.compile(r'^[0-9a-zA-Z_-]{16,64}$')
# 历史 / 收藏：增量推送 + 全量拉取，存 <key>.json
LIB_DIR = os.path.join(DATA_DIR, 'library')
LIB_LIMIT = 512 * 1024
LIB_TYPES = ('history', 'favorites')
LIB_MAX_ITEMS = 20000

# 分片文件所在目录（nginx 的静态根，只读）
DATA_ROOT = '/var/www/nanshan/data'
INDEX_FILE = os.path.join(DATA_ROOT, 'index.json')

ID_RE = re.compile(r'^[0-9a-zA-Z_-]{1,64}$')
POOL_RE = re.compile(r'^[0-9a-zA-Z_-]{1,64}$')
SHARD_RE = re.compile(r'^[0-9a-zA-Z_.-]+(?:/[0-9a-zA-Z_.-]+)*\.ndjson$')

# 全扫失败后的负缓存：同一个 id 5 分钟内不重复扫
NEG_TTL = 300

_lock = threading.Lock()
locate = {}        # id -> [poolKey, shard, ts]
pool_hits = {}     # poolKey -> 累计次数
dirty = False

shard_pool = {}    # shard -> poolKey（从 index.json 来）
all_shards = []    # 全部分片，按目录顺序
neg = {}           # id -> 上次扫不到的时间
scan_lock = threading.Lock()


def load():
    global locate, pool_hits
    os.makedirs(DATA_DIR, exist_ok=True)
    if os.path.exists(MAP_FILE):
        try:
            with open(MAP_FILE, 'r', encoding='utf-8') as f:
                locate = json.load(f)
        except Exception:
            locate = {}
    if os.path.exists(STATS_FILE):
        try:
            with open(STATS_FILE, 'r', encoding='utf-8') as f:
                pool_hits = json.load(f)
        except Exception:
            pool_hits = {}


def load_index():
    """从站点自带的 index.json 里取「分片 → 池」，顺便列出全部已注册分片"""
    global all_shards
    try:
        with open(INDEX_FILE, 'r', encoding='utf-8') as f:
            index = json.load(f)
    except Exception:
        return
    seen = []
    for pool in index.get('pools') or []:
        key = pool.get('key')
        if not key:
            continue
        for shard in pool.get('shards') or []:
            shard_pool[shard] = key
            seen.append(shard)
    all_shards = seen


def save():
    """原子写：先写临时文件再 rename，避免写一半断电留下坏 JSON"""
    global dirty
    with _lock:
        if not dirty:
            return
        dirty = False
        snap = dict(locate)
        stats = dict(pool_hits)
    tmp = MAP_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(snap, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, MAP_FILE)
    tmp = STATS_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(stats, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, STATS_FILE)


def flusher():
    while True:
        time.sleep(30)
        try:
            save()
        except Exception:
            pass


def shard_path(shard):
    """分片名校验 + 防止 ../ 穿越；不合法或文件不存在返回 None"""
    if not shard or '..' in shard or not SHARD_RE.match(shard):
        return None
    p = os.path.realpath(os.path.join(DATA_ROOT, shard))
    if not p.startswith(DATA_ROOT + os.sep):
        return None
    return p if os.path.isfile(p) else None


def find_in_shard(shard, pid):
    """
    在一个分片里找这一首。
    不解 JSON：每行都是 {"id":"xxx",...}，直接按字节找 '"id":"xxx"' 再单独解析命中的那一行。
    """
    path = shard_path(shard)
    if not path:
        return None
    needle = ('"id":"%s"' % pid).encode()
    try:
        with open(path, 'rb') as f:
            for line in f:
                if needle in line:
                    return json.loads(line.decode('utf-8'))
    except Exception:
        return None
    return None


def scan_all(pid):
    """全库扫描，命中就补上映射；同时只有一个扫描在跑"""
    if not scan_lock.acquire(blocking=False):
        return None
    try:
        now = time.time()
        last = neg.get(pid)
        if last and now - last < NEG_TTL:
            return None
        global dirty
        for shard in all_shards:
            item = find_in_shard(shard, pid)
            if item:
                pool = shard_pool.get(shard) or shard.split('/')[0]
                with _lock:
                    locate[pid] = [pool, shard, int(now)]
                    pool_hits[pool] = pool_hits.get(pool, 0) + 1
                    dirty = True
                neg.pop(pid, None)
                return item, pool, shard
        neg[pid] = now
        return None
    finally:
        scan_lock.release()


def set_path(key):
    """同步码 → 文件路径。key 已由正则限制成安全字符集，这里再兜一次底"""
    if not KEY_RE.match(key or ''):
        return None
    return os.path.join(SET_DIR, key + '.json')


def read_set(key):
    p = set_path(key)
    if not p or not os.path.isfile(p):
        return None
    try:
        with open(p, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


def write_set(key, obj):
    p = set_path(key)
    if not p:
        return False
    os.makedirs(SET_DIR, exist_ok=True)
    if not os.path.isfile(p):
        try:
            if len(os.listdir(SET_DIR)) >= SET_MAX_KEYS:
                return False
        except Exception:
            return False
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, p)
    return True


def lib_path(key):
    if not KEY_RE.match(key or ''):
        return None
    return os.path.join(LIB_DIR, key + '.json')


def read_lib(key):
    p = lib_path(key)
    if not p or not os.path.isfile(p):
        return {'history': [], 'favorites': [], 'updatedAt': 0}
    try:
        with open(p, 'r', encoding='utf-8') as f:
            obj = json.load(f)
        return {
            'history': obj.get('history') or [],
            'favorites': obj.get('favorites') or [],
            'updatedAt': obj.get('updatedAt') or 0,
        }
    except Exception:
        return {'history': [], 'favorites': [], 'updatedAt': 0}


def write_lib(key, obj):
    p = lib_path(key)
    if not p:
        return False
    os.makedirs(LIB_DIR, exist_ok=True)
    tmp = p + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, p)
    return True


def merge_items(old, new):
    """按 id 去重、同 id 取较新的 ts，结果按 ts 从新到旧"""
    by_id = {}
    for it in old:
        if isinstance(it, dict) and it.get('id'):
            by_id[it['id']] = it
    for it in new:
        if not isinstance(it, dict) or not it.get('id'):
            continue
        cur = by_id.get(it['id'])
        if not cur or (it.get('ts') or 0) >= (cur.get('ts') or 0):
            by_id[it['id']] = it
    return sorted(by_id.values(), key=lambda x: -(x.get('ts') or 0))


class Handler(BaseHTTPRequestHandler):
    server_version = 'nanshan/2'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        # 只记错误，正常请求不刷日志（nginx 那边已有 access log）
        if args and str(args[0]).startswith(('4', '5')):
            super().log_message(fmt, *args)

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == '/locate':
            q = parse_qs(u.query)
            pid = (q.get('id') or [''])[0]
            if not ID_RE.match(pid):
                return self._json(400, {'error': 'bad id'})
            with _lock:
                hit = locate.get(pid)
            if not hit:
                return self._json(404, {'error': 'unknown'})
            return self._json(200, {'poolKey': hit[0], 'shard': hit[1]})

        if u.path == '/poem':
            q = parse_qs(u.query)
            pid = (q.get('id') or [''])[0]
            if not ID_RE.match(pid):
                return self._json(400, {'error': 'bad id'})
            # 1) 有映射就直读那一片
            with _lock:
                hit = locate.get(pid)
            if hit:
                item = find_in_shard(hit[1], pid)
                if item:
                    return self._json(200, {'ok': True, 'poolKey': hit[0], 'shard': hit[1], 'item': item})
                # 映射过期（分片重新生成过）就落到全扫
            # 2) 没映射：自己扫，扫到顺手补映射
            found = scan_all(pid)
            if found:
                item, pool, shard = found
                return self._json(200, {'ok': True, 'poolKey': pool, 'shard': shard, 'item': item})
            return self._json(404, {'error': 'unknown'})

        if u.path == '/hot':
            q = parse_qs(u.query)
            n = int((q.get('n') or ['8'])[0])
            with _lock:
                top = sorted(pool_hits.items(), key=lambda kv: -kv[1])[:max(1, min(n, 50))]
            return self._json(200, {'pools': [k for k, _ in top]})

        if u.path == '/settings':
            q = parse_qs(u.query)
            key = (q.get('key') or [''])[0]
            if not KEY_RE.match(key):
                return self._json(400, {'error': 'bad key'})
            data = read_set(key)
            if data is None:
                return self._json(404, {'error': 'unknown'})
            return self._json(200, {'ok': True, 'updatedAt': data.get('updatedAt', 0), 'settings': data.get('settings', {})})

        if u.path == '/library':
            q = parse_qs(u.query)
            key = (q.get('key') or [''])[0]
            if not KEY_RE.match(key):
                return self._json(400, {'error': 'bad key'})
            lib = read_lib(key)
            return self._json(200, {
                'ok': True,
                'updatedAt': lib['updatedAt'],
                'history': lib['history'],
                'favorites': lib['favorites'],
            })

        if u.path == '/health':
            with _lock:
                return self._json(200, {
                    'ok': True,
                    'ids': len(locate),
                    'shards': len(all_shards),
                    'scanning': scan_lock.locked(),
                })
        return self._json(404, {'error': 'not found'})

    def _library_op(self, u):
        """增量维护历史 / 收藏：add 合并、del 删一条、clear 清空"""
        q = parse_qs(u.query)
        key = (q.get('key') or [''])[0]
        if not KEY_RE.match(key):
            return self._json(400, {'error': 'bad key'})
        try:
            length = int(self.headers.get('Content-Length') or 0)
            if length <= 0 or length > LIB_LIMIT:
                return self._json(413, {'error': 'too large'})
            data = json.loads(self.rfile.read(length).decode('utf-8'))
        except Exception:
            return self._json(400, {'error': 'bad json'})

        typ = data.get('type')
        op = data.get('op')
        if typ not in LIB_TYPES or op not in ('add', 'del', 'clear'):
            return self._json(400, {'error': 'bad params'})

        lib = read_lib(key)
        cur = lib[typ] or []

        if op == 'add':
            items = data.get('items')
            if not isinstance(items, list) or len(items) > LIB_MAX_ITEMS:
                return self._json(400, {'error': 'bad items'})
            merged = merge_items(cur, items)
            if len(merged) > LIB_MAX_ITEMS:
                merged = merged[:LIB_MAX_ITEMS]
            lib[typ] = merged
        elif op == 'del':
            ids = data.get('ids')
            if ids is None:
                ids = [data.get('id')] if data.get('id') else []
            if not isinstance(ids, list) or not ids or len(ids) > LIB_MAX_ITEMS:
                return self._json(400, {'error': 'bad id'})
            drop = set(str(x) for x in ids if x)
            lib[typ] = [it for it in cur if it.get('id') not in drop]
        else:
            lib[typ] = []

        lib['updatedAt'] = int(time.time() * 1000)
        if not write_lib(key, lib):
            return self._json(507, {'error': 'storage full'})
        return self._json(200, {'ok': True, 'count': len(lib[typ]), 'updatedAt': lib['updatedAt']})

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == '/library':
            return self._library_op(u)
        if u.path != '/hit':
            return self._json(404, {'error': 'not found'})
        try:
            # 浏览器的 sendBeacon 可能带 text/plain，两种都收
            length = int(self.headers.get('Content-Length') or 0)
            if length <= 0 or length > 4096:
                return self._json(400, {'error': 'bad length'})
            raw = self.rfile.read(length)
            data = json.loads(raw.decode('utf-8'))
        except Exception:
            return self._json(400, {'error': 'bad json'})

        pid = str(data.get('id') or '')
        pool = str(data.get('poolKey') or '')
        shard = str(data.get('shard') or '')
        if not (ID_RE.match(pid) and POOL_RE.match(pool) and SHARD_RE.match(shard)):
            return self._json(400, {'error': 'bad params'})

        global dirty
        with _lock:
            old = locate.get(pid)
            if not old or old[1] != shard:
                locate[pid] = [pool, shard, int(time.time())]
                dirty = True
            # 同一首诗反复上报只算一次
            if not old:
                pool_hits[pool] = pool_hits.get(pool, 0) + 1
                dirty = True
        return self._json(200, {'ok': True})

    def do_PUT(self):
        u = urlparse(self.path)
        if u.path != '/settings':
            return self._json(404, {'error': 'not found'})
        q = parse_qs(u.query)
        key = (q.get('key') or [''])[0]
        if not KEY_RE.match(key):
            return self._json(400, {'error': 'bad key'})
        try:
            length = int(self.headers.get('Content-Length') or 0)
            if length <= 0 or length > SET_LIMIT:
                return self._json(413, {'error': 'too large'})
            raw = self.rfile.read(length)
            data = json.loads(raw.decode('utf-8'))
        except Exception:
            return self._json(400, {'error': 'bad json'})
        settings = data.get('settings')
        if not isinstance(settings, dict):
            return self._json(400, {'error': 'bad settings'})
        obj = {'updatedAt': int(data.get('updatedAt') or time.time() * 1000), 'settings': settings}
        if not write_set(key, obj):
            return self._json(507, {'error': 'storage full'})
        return self._json(200, {'ok': True, 'updatedAt': obj['updatedAt']})


def main():
    load()
    load_index()
    os.makedirs(SET_DIR, exist_ok=True)
    os.makedirs(LIB_DIR, exist_ok=True)
    threading.Thread(target=flusher, daemon=True).start()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    srv.serve_forever()


if __name__ == '__main__':
    main()
