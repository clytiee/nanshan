#!/usr/bin/env node
/**
 * 收录检查台（动态）：抓完新集子刷新页面即可审核，黑名单即时落盘。
 * 启动：node scripts/qa-server.mjs [--port=8093]
 * 页面：http://127.0.0.1:8093/
 *
 * 数据每次请求现读 extension/data（index.json + 分片），新建池/集子无需重新生成页面；
 * 「来源页」读 governance/source-pages.json，抓取脚本会自动登记；
 * 黑名单写入 governance/blacklist.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const INDEX = path.join(DATA, 'index.json');
const BL = path.join(DATA, 'blocklist.json'); // 扩展 pick.js 随机时直接跳过这里的 id
const PAGES = path.join(ROOT, 'governance', 'source-pages.json');
const REVIEWED = path.join(ROOT, 'governance', 'qa-reviewed.json');
const { readNotes } = await import('./lib/collection-notes.mjs');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').split('=')[1] || 8093);

const OK_PUNCT = new Set('，。、！？；：…—“”‘’「」『』·～');
const HAN = /^\p{Script=Han}$/u;
const MISS_G = /[\u25A1\\\uE000-\uF8FF\uFFFD]/g;
const BR_G = /[（(][^）)]*[）)]/g;

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const readJSON = (p, d) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; }
};
const statOf = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

let idxCache = { mtime: -1, data: null };
function index() {
  const m = statOf(INDEX);
  if (idxCache.mtime !== m) idxCache = { mtime: m, data: readJSON(INDEX, { pools: [], groups: [] }) };
  return idxCache.data;
}
function groupLabel(key) {
  const g = (index().groups || []).find((x) => (x.pools || []).includes(key));
  return g ? { key: g.key, label: g.label } : { key: '', label: '未分类' };
}

const shardCache = new Map();
function shard(rel) {
  const p = path.join(DATA, rel);
  const m = statOf(p);
  const c = shardCache.get(rel);
  if (c && c.mtime === m) return c.items;
  const items = [];
  if (m) {
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { items.push(JSON.parse(line)); } catch {}
    }
  }
  shardCache.set(rel, { mtime: m, items });
  return items;
}
function poolItems(key) {
  const meta = (index().pools || []).find((p) => p.key === key);
  if (!meta) return { meta: null, items: [] };
  const items = [];
  for (const s of meta.shards || []) items.push(...shard(s));
  return { meta, items };
}

const sourcePages = () => readJSON(PAGES, {});

/** 已审台账：{ entries: [{ pool, collection, at }] } */
function reviewed() {
  const d = readJSON(REVIEWED, { entries: [] });
  if (!Array.isArray(d.entries)) d.entries = [];
  return d;
}
function saveReviewed(d) {
  const tmp = REVIEWED + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, REVIEWED);
}
function markReviewed(pool, collection) {
  const d = reviewed();
  if (!pool || !collection) return { ok: false, error: 'missing pool/collection' };
  if (!d.entries.some((x) => x.pool === pool && x.collection === collection)) {
    d.entries.push({ pool, collection, at: today() });
    saveReviewed(d);
  }
  return { ok: true, total: d.entries.length };
}

function rawText(it) {
  return Array.isArray(it.stanzas) && it.stanzas.length ? it.stanzas.flat().join('') : (it.lines || []).join('');
}
function badCount(text) {
  let n = 0;
  const uniq = new Set();
  for (const ch of text) if (!OK_PUNCT.has(ch) && !HAN.test(ch)) { n++; uniq.add(ch); }
  return { n, chars: [...uniq].join('') };
}
/** 文本级异常（与构建脚本 screenBook 的判定同口径），用于在明细上打标 */
function textFlags(it) {
  const lines = it.lines || [];
  const text = lines.join('');
  const f = {};
  f.rows = lines.length;
  if (lines.length > 26) f.long = 1;
  if (lines.some((l) => l.length > 60)) f.longline = 1;
  if (text.length < 18) f.short = 1;
  const seen = new Map();
  f.repeat = lines.some((l, i) => {
    if (l.length < 4) return false;
    if (!seen.has(l)) { seen.set(l, i); return false; }
    return i - seen.get(l) >= 3;
  }) ? 1 : 0;
  if (/[\u{20000}-\u{2FFFF}]/u.test(it.title || '')) f.ext = 1;
  return f;
}

function decorate(it, limit) {
  const text = rawText(it);
  const bad = badCount(text);
  const fl = textFlags(it);
  return {
    id: it.id, title: it.title || '', titleNote: it.titleNote || '', author: it.author || '',
    dynasty: it.dynasty || '', genre: it.genre || '', collection: it.collection || '',
    rhythmic: it.rhythmic || '', note: it.note || '', preface: it.preface || '',
    comment: it.comment || it.annotation || it.notes || '', collation: it.collation || '',
    lines: it.lines || [], bad: bad.n, badChars: bad.chars,
    flags: fl,
    miss: (text.match(MISS_G) || []).length,
    br: (text.match(BR_G) || []).length,
    over: limit > 0 && bad.n > limit,
  };
}
const norm = (s) => (s || '').toLowerCase().replace(/[^0-9a-z\u3400-\u9fff]+/g, '');
const fuzzy = (hay, q) => {
  if (!q) return true;
  if (hay.includes(q)) return true;
  let i = 0;
  for (const ch of hay) { if (ch === q[i]) i++; if (i === q.length) return true; }
  return false;
};

function blacklist() {
  const d = readJSON(BL, { version: 1, items: [] });
  if (!Array.isArray(d.items)) d.items = [];
  return d;
}
function saveBlacklist(d) {
  d.updatedAt = today();
  // 保持既有排版：外层缩进，每条记录压成一行（不按字段展开）
  const keys = Object.keys(d).filter((k) => k !== 'items');
  const head = keys.map((k) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(d[k])).join(',\n');
  const lines = (d.items || []).map(
    (it) => '    {' + Object.keys(it).map((k) => JSON.stringify(k) + ': ' + JSON.stringify(it[k])).join(', ') + '}'
  );
  const text = '{\n' + head + ',\n  "items": [\n' + lines.join(',\n') + '\n  ]\n}\n';
  const tmp = BL + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, BL);
}
function addBlacklist(rec) {
  const d = blacklist();
  if (!rec || !rec.id) return { ok: false, error: 'missing id' };
  if (d.items.some((x) => x.id === rec.id)) return { ok: true, dup: true, total: d.items.length };
  d.items.push({
    id: rec.id, title: rec.title || '', pool: rec.pool || '', collection: rec.collection || '',
    reason: rec.reason || '抓取后审核人工拉黑', at: today(),
  });
  saveBlacklist(d);
  return { ok: true, total: d.items.length };
}
function removeBlacklist(id) {
  const d = blacklist();
  const before = d.items.length;
  d.items = d.items.filter((x) => x.id !== id);
  saveBlacklist(d);
  return { ok: true, removed: before - d.items.length, total: d.items.length };
}

const json = (res, code, obj) => {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(obj));
};

function apiPools() {
  const pages = sourcePages();
  const notes = readNotes();
  const ids = blacklist().items.map((x) => x.id);
  const rv = reviewed();
  const rvSet = new Set(rv.entries.map((x) => x.pool + '|' + x.collection));
  const pools = (index().pools || []).map((p) => {
    const g = groupLabel(p.key);
    const dirMtime = statOf(path.join(DATA, p.key));
    const colls = Object.entries(p.collections || {}).map(([name, count]) => ({
      name, count,
      page: pages[p.key]?.[name]?.page || '',
      site: pages[p.key]?.[name]?.site || '',
      raw: pages[p.key]?.[name]?.raw || '',
      note: pages[p.key]?.[name]?.note || '',
      fetchedAt: pages[p.key]?.[name]?.fetchedAt || '',
      reviewed: rvSet.has(p.key + '|' + name),
      notes: (notes[p.key + '|' + name] || []).flatMap((x) => x.notes || []),
    }));
    // 已登记来源的池才逐条扫规则，避免全库（十几万首）每次翻卡都扫
    const registered = colls.some((c) => c.page || c.raw);
    if (registered && ids.length >= 0) {
      const blSet = new Set(ids);
      const stats = {};
      const { items } = poolItems(p.key);
      for (const it of items) {
        const k = it.collection || '';
        const st = stats[k] || (stats[k] = { over: 0, miss: 0, br: 0, black: 0 });
        const text = rawText(it);
        if (badCount(text).n > 6) st.over++;
        if (MISS_G.test(text)) { st.miss++; MISS_G.lastIndex = 0; }
        if (BR_G.test(text)) { st.br++; BR_G.lastIndex = 0; }
        if (blSet.has(it.id)) st.black++;
      }
      for (const c of colls) c.stats = stats[c.name] || { over: 0, miss: 0, br: 0, black: 0 };
    }
    return {
      key: p.key, label: p.label, count: p.count, group: g,
      shards: (p.shards || []).length, collections: colls,
      dataMtime: dirMtime ? new Date(dirMtime).toISOString().slice(0, 16).replace('T', ' ') : '',
      registered,
      unreviewed: colls.some((c) => (c.page || c.raw) && !c.reviewed),
    };
  });
  const sorted = [...pools.filter((p) => p.unreviewed), ...pools.filter((p) => !p.unreviewed)];
  return { pools: sorted, blacklist: ids.length, blacklistIds: ids, reviewed: rv.entries.length };
}

function apiItems(qs) {
  const key = qs.get('pool') || '';
  const coll = qs.get('collection') || '';
  const query = norm(qs.get('q') || '');
  const limit = Math.max(0, Number(qs.get('limit') || 6) || 0);
  const badMode = qs.get('badMode') || 'all';
  const missMode = qs.get('miss') || 'all';
  const brMode = qs.get('br') || 'all';
  const blMode = qs.get('bl') || 'all';
  const flagMode = qs.get('flag') || 'all';
  const offset = Math.max(0, Number(qs.get('offset') || 0));
  const pageSize = Math.min(500, Math.max(20, Number(qs.get('pageSize') || 100)));

  const bl = new Set(blacklist().items.map((x) => x.id));
  const poolKeys = key ? [key] : (index().pools || []).map((p) => p.key);
  const all = [];
  for (const k of poolKeys) {
    const meta = (index().pools || []).find((p) => p.key === k);
    const { items } = poolItems(k);
    for (const it of items) {
      if (coll && it.collection !== coll) continue;
      const d = decorate(it, limit);
      d.pool = k;
      d.poolLabel = meta ? meta.label : k;
      d.black = bl.has(it.id);
      all.push(d);
    }
  }
  const filtered = all.filter((r) => {
    if (badMode === 'over' && !(r.bad > limit)) return false;
    if (badMode === 'ok' && limit > 0 && r.bad > limit) return false;
    if (missMode === 'yes' && !r.miss) return false;
    if (missMode === 'no' && r.miss) return false;
    if (brMode === 'yes' && !r.br) return false;
    if (brMode === 'no' && r.br) return false;
    if (blMode === 'yes' && !r.black) return false;
    if (blMode === 'no' && r.black) return false;
    if (flagMode !== 'all' && !(r.flags && r.flags[flagMode])) return false;
    if (query && !fuzzy(norm(r.title + r.titleNote + r.author + r.collection + r.note + r.lines.join('')), query)) return false;
    return true;
  });
  const stats = {
    total: all.length,
    over: all.filter((r) => r.bad > limit).length,
    miss: all.filter((r) => r.miss).length,
    br: all.filter((r) => r.br).length,
    black: all.filter((r) => r.black).length,
  };
  return { total: filtered.length, stats, offset, pageSize, items: filtered.slice(offset, offset + pageSize) };
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(PAGE());
    }
    if (req.method === 'GET' && u.pathname === '/api/pools') return json(res, 200, apiPools());
    if (req.method === 'GET' && u.pathname === '/api/items') return json(res, 200, apiItems(u.searchParams));
    if (req.method === 'GET' && u.pathname === '/api/blacklist') return json(res, 200, blacklist());
    if (req.method === 'POST' && u.pathname === '/api/blacklist') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        let obj = {};
        try { obj = JSON.parse(body || '{}'); } catch {}
        return json(res, 200, addBlacklist(obj));
      });
      return;
    }
    if (req.method === 'DELETE' && u.pathname === '/api/blacklist') {
      return json(res, 200, removeBlacklist(u.searchParams.get('id') || ''));
    }
    if (req.method === 'GET' && u.pathname === '/api/reviewed') return json(res, 200, reviewed());
    if (req.method === 'POST' && u.pathname === '/api/reviewed') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        let obj = {};
        try { obj = JSON.parse(body || '{}'); } catch {}
        return json(res, 200, markReviewed(obj.pool, obj.collection));
      });
      return;
    }
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`收录检查台  http://127.0.0.1:${PORT}/`);
  console.log(`数据 ${DATA}`);
  console.log(`黑名单 ${BL}`);
});

function PAGE() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>收录检查台 · 南山</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root{--ink:#1b1a17;--sub:#6f6a60;--line:#e3ded3;--bg:#f7f5f0;--card:#fffdf8;--accent:#8a5a2b}
  html[data-theme="dark"]{--ink:#e8e2d6;--sub:#a89e8e;--line:#2e2a23;--bg:#151310;--card:#1e1b16;--accent:#c99a63}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 "PingFang SC","Microsoft YaHei",system-ui,sans-serif}
  header{padding:18px 24px 12px;background:var(--card);border-bottom:1px solid var(--line);display:flex;align-items:baseline;gap:14px}
  h1{margin:0;font-size:19px;font-weight:600;letter-spacing:.5px}
  .sub{color:var(--sub);font-size:12.5px}
  header button{margin-left:10px;font:inherit;font-size:12px;padding:4px 10px;border:1px solid var(--line);background:#fff;border-radius:5px;cursor:pointer}
  .cards{display:flex;gap:12px;padding:14px 24px 2px;flex-wrap:wrap;max-width:none;margin:0 auto}
  .card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 14px;min-width:0;max-width:none;flex:1 1 100%}
  .card h3{margin:0 0 4px;font-size:13px;color:var(--accent);font-weight:600}
  .cardmeta{font-size:12.5px;color:var(--sub);margin:0 0 6px}
  .cardmeta b{color:var(--ink);font-weight:500}
  .kv{display:grid;grid-template-columns:auto 1fr;gap:1px 10px;font-size:12.5px}
  .kv dt{color:var(--sub);white-space:nowrap}
  .kv dd{margin:0;word-break:break-all}
  .kv a{color:#3c5a8a;text-decoration:none;border-bottom:1px dotted #9bb0cd}
  .nums{display:flex;gap:12px;margin-top:6px;font-size:12px;color:var(--sub);flex-wrap:wrap}
  .nums b{color:var(--ink)}
  .collitem{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) 44px 42px 32px 62px minmax(0,1fr);gap:6px;align-items:center;font-size:12.5px;padding:3px 0;min-width:0;overflow:hidden}
  .collhead{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) 44px 42px 32px 62px minmax(0,1fr);gap:6px;font-size:11px;color:#a49d90;padding:0 0 3px;border-bottom:1px dashed var(--line)}
  .collhead span:nth-child(n+2){text-align:center}
  .collhead span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .collitem + .collitem{border-top:1px dashed var(--line)}
  .collitem .cname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .collitem .cname a{color:#3c5a8a;text-decoration:none;border-bottom:1px dotted #9bb0cd}
  .collitem .cfreq{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11px}
  .collitem .cnum{color:var(--sub);white-space:nowrap;text-align:right}
  .collitem .cdate{color:#b3ab9c;font-size:11px;white-space:nowrap;text-align:center}
  .collitem .mk{justify-self:start}
  .collitem .op{min-width:0}
  .collitem .cnote{color:#b3402f;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .collitem .cfreq.muted .warn{color:#a49d90}
  .collitem .cnote.muted{color:#a49d90}
  .cardbody{display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap}
  .ctable{flex:1 1 360px;min-width:0}
  .cpanel{flex:0 1 560px;min-width:260px;max-height:300px;overflow:auto;border-left:1px dashed var(--line);padding-left:12px;font-size:11.5px;line-height:1.55;color:#57524a}
  @media (max-width: 1080px){
    .cpanel{flex:1 1 100%;border-left:none;border-top:1px dashed var(--line);padding-left:0;padding-top:8px;max-height:220px}
  }
  .cpanel h4{margin:0 0 4px;font-size:12px;color:#4a453c;font-weight:600}
  .cpanel ol{margin:0;padding-left:16px}
  .cpanel li{margin:0 0 3px;word-break:break-word}
  .cpanel li.rev{color:#a49d90}
  .cpanel .ph{color:#b3ab9c}
  .collitem.sel{background:#fbf6ec}
  .collitem .warn{font-style:normal;color:#b3402f;font-size:11px;margin-left:6px;white-space:nowrap}
  .blinfo{margin-left:auto;font-size:12.5px;color:var(--sub)}
  .blinfo b{color:var(--ink)}
  .filters{position:sticky;top:0;z-index:5;background:rgba(247,245,240,.97);border-bottom:1px solid var(--line);
    padding:10px 24px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;backdrop-filter:blur(4px)}
  .filters label{font-size:12.5px;color:var(--sub);display:flex;align-items:center;gap:5px}
  select,input{font:inherit;font-size:12.5px;padding:3px 6px;border:1px solid var(--line);border-radius:5px;background:#fff;color:var(--ink)}
  input[type=text]{width:190px} input[type=number]{width:54px}
  .grow{margin-left:auto;display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--sub)}
  .grow button{font:inherit;font-size:12px;padding:3px 10px;border:1px solid var(--line);background:#fff;border-radius:5px;cursor:pointer}
  table{border-collapse:collapse;width:100%;background:var(--card);font-size:13px}
  thead th{background:#f0ece2;border-bottom:1px solid var(--line);text-align:left;padding:6px 8px;font-size:12px;font-weight:600;color:#4a453c;white-space:nowrap}
  tbody td{border-bottom:1px solid #eeebe3;padding:4px 8px;vertical-align:top}
  tbody tr:hover{background:#fbf8f1}
  td.idx{color:#a49d90;font-size:11.5px;width:42px}
  td.title{font-weight:600}
  td.title small{font-weight:400;color:var(--sub);font-size:11px;margin-left:4px}
  td.body{font-size:12.5px;line-height:1.4;min-width:260px;cursor:pointer}
  td.body .bwrap{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  td.body.open .bwrap{-webkit-line-clamp:unset;overflow:visible}
  .ell{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  td.title .ell{max-width:10em} td.author .ell{max-width:3em} td.coll .ell{max-width:8em}
  td.dyn,td.gen{white-space:nowrap;color:#57524a}
  td.dyn .ell{max-width:3em} td.gen .ell{max-width:2.5em}
  td.author small{white-space:nowrap;font-size:10.5px;color:#a49d90;display:block}
  td.aux{font-size:12px;line-height:1.4;color:#57524a;word-break:break-word}
  td.aux .clip2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-width:170px}
  td.aux.empty{width:1%;padding:0;border-left:1px solid #f4f1ea}
  td.flags{width:150px;font-size:11px;line-height:1.4;white-space:nowrap}
  .tag{display:inline-block;border-radius:3px;padding:0 5px;margin:0 3px 3px 0}
  .t-miss{background:#f6ded9;color:#8f2f20}.t-br{background:#f6ebcd;color:#8a6414}
  .t-long{background:#e6e1f2;color:#54457a}.t-rep{background:#f7e2e8;color:#8c3d57}.t-short{background:#e9e6dd;color:#6b6254}
  .t-bad{background:#e7e2f0;color:#5c4d7d}.t-ok{background:#e3ecdf;color:#47613f}
  .bl{background:none;border:1px solid #d9b3aa;color:#a33c28;border-radius:4px;padding:2px 8px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
  .bl.on{border-color:#c9c2b4;color:#8d8678}
  .collitem > .badge{justify-self:center;text-align:center}
  .badge{font-size:10.5px;padding:0 5px;border-radius:3px;vertical-align:middle}
  .badge.new{background:#f6ded9;color:#8f2f20}
  .badge.ok{background:#e3ecdf;color:#47613f}
  .mk{font:inherit;font-size:11.5px;padding:2px 8px;border:1px solid var(--line);background:#fff;border-radius:4px;cursor:pointer;white-space:nowrap}
  tr.isbl td{background:#fdf6f4}
  mark{background:#ffd9a8;padding:0 1px;border-radius:2px}
  .pager{display:flex;gap:8px;align-items:center;justify-content:center;padding:14px;font-size:12.5px;color:var(--sub)}
  .pager button{font:inherit;font-size:12px;padding:3px 10px;border:1px solid var(--line);background:#fff;border-radius:5px;cursor:pointer}
  .pager button:disabled{opacity:.45;cursor:default}
  .toast{position:fixed;right:20px;bottom:20px;background:#2f2c26;color:#f7f5f0;padding:8px 14px;border-radius:6px;font-size:12.5px;opacity:0;transition:opacity .25s;pointer-events:none}
  .toast.on{opacity:.94}
  code{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:#efece4;padding:0 4px;border-radius:3px}
  html[data-theme="dark"] select,
  html[data-theme="dark"] input,
  html[data-theme="dark"] .grow button,
  html[data-theme="dark"] .mk{background:var(--card);color:var(--ink);border-color:var(--line)}
  html[data-theme="dark"] .filters{background:rgba(21,19,16,.97)}
  html[data-theme="dark"] thead th{background:#262219;color:#c9c0b0}
  html[data-theme="dark"] tbody td{border-bottom-color:#2b2620}
  html[data-theme="dark"] tbody tr:hover{background:#25211a}
  html[data-theme="dark"] tr.isbl td{background:#2c211d}
  html[data-theme="dark"] .cpanel{color:#b3aa9a}
  html[data-theme="dark"] .t-miss{background:#4a2620;color:#f0b3a6}
  html[data-theme="dark"] .t-br{background:#4a3a1c;color:#e6cd8f}
  html[data-theme="dark"] .t-long{background:#342c44;color:#c3b6dd}
  html[data-theme="dark"] .t-rep{background:#412631;color:#e5aec1}
  html[data-theme="dark"] .t-short{background:#33302a;color:#bdb6a6}
  html[data-theme="dark"] .t-bad{background:#3a3148;color:#c4b8de}
  html[data-theme="dark"] .t-ok{background:#26331f;color:#a9c69a}
  html[data-theme="dark"] .bl{border-color:#6d3b32;color:#e0a294}
  html[data-theme="dark"] code{background:#2b261e;color:#b3aa9a}
</style></head>
<body>
<header>
  <h1>收录检查台</h1>
  <span class="sub">抓完新集子刷新即可审；拉黑即时写入 <code>extension/data/blocklist.json</code>，扩展随机时跳过</span>
  <span class="blinfo">已拉黑 <b id="blTotal">0</b> 条</span>
  <label style="font-size:12px">集子显示 <select id="fCollView"><option value="todo">仅未审</option><option value="all">全部</option></select></label>
  <button id="theme">深色</button>
  <button id="refresh">刷新数据</button>
</header>
<div class="cards" id="cards"></div>
<div class="filters">
  <label>池 <select id="fPool"></select></label>
  <label>集子 <select id="fColl"></select></label>
  <label>模糊 <input type="text" id="fQ" placeholder="标题 / 作者 / 正文 / 小序"></label>
  <label>白名单外
    <select id="fBadMode"><option value="all">全部</option><option value="over">仅超阈值</option><option value="ok">仅合规</option></select>
    &gt; <input type="number" id="fLimit" value="6" min="0" max="99"></label>
  <label>缺字 <select id="fMiss"><option value="all">全部</option><option value="yes">仅含</option><option value="no">仅无</option></select></label>
  <label>括号 <select id="fBr"><option value="all">全部</option><option value="yes">仅含</option><option value="no">仅无</option></select></label>
  <label>黑名单 <select id="fBl"><option value="all">全部</option><option value="yes">仅已拉黑</option><option value="no">仅未拉黑</option></select></label>
  <label>异常 <select id="fFlag"><option value="all">全部</option><option value="long">行数多（&gt;26）</option><option value="repeat">隔行重句</option><option value="longline">超长句</option><option value="short">正文过短</option><option value="ext">生僻字词牌</option></select></label>
  <span class="grow">命中 <b id="total">0</b> 条 <button id="reset">重置</button></span>
</div>
<table><thead><tr>
  <th>#</th><th>标题</th><th>作者</th><th>朝代</th><th>体裁</th><th>集子</th><th>词题/小序</th><th>前言</th><th>注释</th><th>校记</th><th>正文</th><th>规则</th><th>操作</th>
</tr></thead><tbody id="rows"></tbody></table>
<div class="pager">
  <button id="prev">上一页</button>
  <span id="pageInfo">—</span>
  <button id="next">下一页</button>
  <label style="font-size:12px">每页
    <select id="pageSize"><option>50</option><option selected>100</option><option>200</option></select>
  </label>
</div>
<div class="toast" id="toast"></div>
<footer style="padding:6px 24px 30px;color:var(--sub);font-size:12px">
  规则口径同扩展：白名单仅汉字与 ，。、！？；：…—“”‘’「」『』·～；缺字 □ / 反斜杠 / 私用区 / U+FFFD；括号为全角或半角包裹内容。
</footer>
<script>
var POOLS = [], POOL = null, COLL = '', OFFSET = 0, PAGE_SIZE = 100, MATCHED = 0, BLC = 0;
var SHOW_ALL = localStorage.getItem('qaShowAllColl') === '1';
var $ = function (id) { return document.getElementById(id); };
var esc = function (s) { return (s || '').replace(/[&<>"]/g, function (c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]); }); };
var toast = function (m) { var t = $('toast'); t.textContent = m; t.classList.add('on'); setTimeout(function () { t.classList.remove('on'); }, 1600); };

function params() {
  var p = new URLSearchParams();
  p.set('pool', POOL ? POOL.key : '');
  p.set('collection', COLL);
  p.set('q', $('fQ').value.trim());
  p.set('badMode', $('fBadMode').value);
  p.set('limit', $('fLimit').value);
  p.set('miss', $('fMiss').value);
  p.set('br', $('fBr').value);
  p.set('bl', $('fBl').value);
  p.set('flag', $('fFlag').value);
  p.set('offset', OFFSET);
  p.set('pageSize', PAGE_SIZE);
  return p;
}

async function loadPools() {
  var r = await fetch('/api/pools').then(function (x) { return x.json(); });
  POOLS = r.pools;
  BLC = r.blacklist || 0;
  var bt = $('blTotal'); if (bt) bt.textContent = BLC;
  var prev = POOL ? POOL.key : '';
  var reg = POOLS.filter(function (p) { return p.registered; });
  var list = reg.length ? reg : POOLS;
  POOL = (prev && POOLS.find(function (p) { return p.key === prev; })) || list[0] || POOLS[0] || null;
  $('fPool').innerHTML = POOLS.map(function (p) {
    return '<option value="' + esc(p.key) + '"' + (POOL && p.key === POOL.key ? ' selected' : '') + '>' +
      (p.unreviewed ? '● ' : '') + esc(p.group.label) + ' / ' + esc(p.label) +
      (p.registered ? (p.unreviewed ? '（待审）' : '') : '（未登记来源）') + '</option>';
  }).join('');
  refreshColl();
  renderCards();
}

function refreshColl() {
  var ps = POOLS.filter(function (p) { return !POOL || p.key === POOL.key; });
  var names = [];
  ps.forEach(function (p) { p.collections.forEach(function (c) { if (names.indexOf(c.name) < 0) names.push(c.name); }); });
  $('fColl').innerHTML = '<option value="">全部</option>' + names.map(function (n) {
    return '<option value="' + esc(n) + '"' + (n === COLL ? ' selected' : '') + '>' + esc(n) + '</option>';
  }).join('');
}

function renderCards() {
  var shown = POOLS.filter(function (p) { return !POOL || p.key === POOL.key; });
  $('cards').innerHTML = shown.map(function (p) {
    var list = SHOW_ALL ? p.collections : p.collections.filter(function (c) { return !c.reviewed; });
    var rows = list.map(function (c) {
      var name = c.page ? '<a href="' + esc(c.page) + '" target="_blank">' + esc(c.name) + '</a>' : esc(c.name);
      var state = (c.page || c.raw) ? (c.reviewed ? '<span class="badge ok">已审</span>' : '<span class="badge new">待审</span>') : '<span class="badge">无来源</span>';
      var date = c.fetchedAt ? String(c.fetchedAt).slice(5, 10) : '';
      var mk = '<span class="op">' + (((c.page || c.raw) && !c.reviewed)
        ? '<button class="mk" data-pool="' + esc(p.key) + '" data-coll="' + esc(c.name) + '">标记已审</button>'
        : '') + '</span>';
      var tip = [c.site, c.raw, c.note].filter(Boolean).join(' · ');
      var st = c.stats || null;
      var warn = '';
      if (st) {
        if (st.over) warn += '<i class="warn">白名单外 ' + st.over + '</i>';
        if (st.miss) warn += '<i class="warn">缺字 ' + st.miss + '</i>';
        if (st.br) warn += '<i class="warn">括号 ' + st.br + '</i>';
        if (st.black) warn += '<i class="warn">拉黑 ' + st.black + '</i>';
      }      var notes = c.notes || [];
      var noteText = notes.join('；');
      var noteCell = notes.length
        ? '<span class="cnote' + (c.reviewed ? ' muted' : '') + '">' + esc(noteText) + '</span>'
        : '<span class="cnote"></span>';
      return '<div class="collitem" data-pool="' + esc(p.key) + '" data-coll="' + esc(c.name) + '" title="' + esc(tip) + '">' +
        '<span class="cname">' + name + '</span><span class="cfreq' + (c.reviewed ? ' muted' : '') + '">' + warn + '</span>' +
        '<span class="cnum">' + c.count + ' 首</span>' + state +
        '<span class="cdate">' + esc(date) + '</span>' + mk + noteCell + '</div>';
    }).join('');
    return '<div class="card"><h3>' + esc(p.group.label) + ' / ' + esc(p.label) +
      ' <span style="font-weight:400;color:var(--sub)">(' + esc(p.key) + ')</span></h3>' +
      '<div class="cardmeta">' + p.count + ' 首 · ' + (p.collections || []).length + ' 个集子 · ' + p.shards + ' 片</div>' +
      '<div class="cardbody"><div class="ctable">' +
      '<div class="collhead"><span>集子</span><span>规则触发</span><span>首数</span><span>状态</span><span>抓取</span><span>操作</span><span>审核提示</span></div>' +
      rows +
      '<div class="nums" id="nums-' + esc(p.key) + '"></div></div>' +
      '<div class="cpanel" id="cpanel-' + esc(p.key) + '"><div class="ph">点某条集子的提示，这里显示全部提示</div></div></div></div>';
  }).join('');
}

/** 点击集子 → 右侧面板显示该集子全部审核提示 */
function showNotes(poolKey, coll, row) {
  var p = POOLS.find(function (x) { return x.key === poolKey; });
  var c = p && (p.collections || []).find(function (x) { return x.name === coll; });
  var panel = document.getElementById('cpanel-' + poolKey);
  if (!panel) return;
  var notes = (c && c.notes) || [];
  var rev = !!(c && c.reviewed);
  panel.innerHTML = '<h4>' + esc(coll) + '</h4>' + (notes.length
    ? '<ol>' + notes.map(function (n) { return '<li' + (rev ? ' class="rev"' : '') + '>' + esc(n) + '</li>'; }).join('') + '</ol>'
    : '<div class="ph">该集子暂无提示</div>');
  var wrap = panel.parentElement;
  if (wrap) {
    wrap.querySelectorAll('.collitem.sel').forEach(function (x) { x.classList.remove('sel'); });
    if (row) row.classList.add('sel');
  }
}

function highlight(text) {  var h = esc(text);
  h = h.replace(/([（(][^）)]*[）)])/g, '<mark>$1</mark>');
  h = h.replace(/[□\\\\\\uE000-\\uF8FF\\uFFFD]/g, function (m) { return '<mark>' + m + '</mark>'; });
  return h;
}
function aux(v) {
  var t = (v || '').trim();
  return t ? '<td class="aux"><div class="clip2">' + esc(t) + '</div></td>' : '<td class="aux empty"></td>';
}

async function loadItems() {
  var r = await fetch('/api/items?' + params().toString()).then(function (x) { return x.json(); });
  MATCHED = r.total;
  $('total').textContent = r.total;
  if (r.stats && POOL) {
    var n = document.getElementById('nums-' + POOL.key);
    if (n) n.innerHTML = '<span>白名单外 &gt;' + $('fLimit').value + '：<b>' + r.stats.over + '</b></span>' +
      '<span>含缺字：<b>' + r.stats.miss + '</b></span><span>含括号：<b>' + r.stats.br + '</b></span>' +
      '<span>已拉黑：<b>' + r.stats.black + '</b></span>';
  }
  $('rows').innerHTML = r.items.map(function (x, i) {
    var flags = [];
    var fl = x.flags || {};
    if (fl.long) flags.push('<span class="tag t-long" title="正文 ' + fl.rows + ' 行，可能两首粘连">行多 ' + fl.rows + '</span>');
    if (fl.repeat) flags.push('<span class="tag t-rep" title="同一首内隔行出现相同句子，疑异文粘连">重句</span>');
    if (fl.longline) flags.push('<span class="tag t-long" title="含超过 60 字的长句">长句</span>');
    if (fl.short) flags.push('<span class="tag t-short" title="正文不足 18 字">过短</span>');
    if (fl.ext) flags.push('<span class="tag t-bad" title="词牌含扩展区生僻字">生僻</span>');
    if (x.miss) flags.push('<span class="tag t-miss">缺字 ' + x.miss + '</span>');
    if (x.br) flags.push('<span class="tag t-br">括号 ' + x.br + '</span>');
    if (x.bad) flags.push('<span class="tag ' + (x.over ? 't-bad' : 't-ok') + '" title="' + esc(x.badChars) + '">白名单外 ' + x.bad + '</span>');
    var body = x.lines.map(function (l) { return '<span>' + highlight(l) + '</span>'; }).join('');
    return '<tr' + (x.black ? ' class="isbl"' : '') + '><td class="idx">' + (r.offset + i + 1) + '</td>' +
      '<td class="title"><span class="ell" title="' + esc(x.title) + '">' + esc(x.title) + '</span>' +
        (x.rhythmic && x.rhythmic !== x.title ? '<small>词牌 ' + esc(x.rhythmic) + '</small>' : '') + '</td>' +
      '<td class="author"><span class="ell" title="' + esc(x.author) + '">' + esc(x.author) + '</span></td>' +
      '<td class="dyn"><span class="ell">' + esc(x.dynasty || '') + '</span></td>' +
      '<td class="gen"><span class="ell">' + esc(x.genre || '') + '</span></td>' +
      '<td class="coll"><span class="ell" title="' + esc(x.collection) + '">' + esc(x.collection) + '</span></td>' +
      aux([x.titleNote, x.note].filter(Boolean).join(' · ')) + aux(x.preface) + aux(x.comment) + aux(x.collation) +
      '<td class="body" title="点击展开/收起"><div class="bwrap">' + body + '</div></td>' +
      '<td class="flags">' + flags.join('') + '</td>' +
      '<td><button class="bl' + (x.black ? ' on' : '') + '" data-id="' + esc(x.id) + '" data-pool="' + esc(x.pool) +
        '" data-coll="' + esc(x.collection) + '" data-title="' + esc(x.title + (x.titleNote ? '·' + x.titleNote : '')) +
        '" data-author="' + esc(x.author) + '">' + (x.black ? '移出' : '拉黑') + '</button></td></tr>';
  }).join('');
  var from = MATCHED ? r.offset + 1 : 0;
  var to = Math.min(r.offset + r.items.length, MATCHED);
  $('pageInfo').textContent = from + '–' + to + ' / ' + MATCHED;
  $('prev').disabled = r.offset <= 0;
  $('next').disabled = r.offset + r.items.length >= MATCHED;
}

function reload(resetOffset) { if (resetOffset) OFFSET = 0; loadItems(); }

$('fPool').addEventListener('change', function () {
  POOL = POOLS.find(function (p) { return p.key === $('fPool').value; }) || POOL;
  COLL = '';
  refreshColl();
  renderCards();
  reload(true);
});
$('fColl').addEventListener('change', function () { COLL = $('fColl').value; reload(true); });
$('fCollView').value = SHOW_ALL ? 'all' : 'todo';
$('fCollView').addEventListener('change', function () {
  SHOW_ALL = $('fCollView').value === 'all';
  localStorage.setItem('qaShowAllColl', SHOW_ALL ? '1' : '0');
  renderCards();
});
['fBadMode','fLimit','fMiss','fBr','fBl','fFlag','pageSize'].forEach(function (id) {
  $(id).addEventListener('change', function () { PAGE_SIZE = Number($('pageSize').value) || 100; reload(true); });
});
$('fQ').addEventListener('input', function () {
  clearTimeout(window.__t);
  window.__t = setTimeout(function () { reload(true); }, 200);
});
$('prev').addEventListener('click', function () { OFFSET = Math.max(0, OFFSET - PAGE_SIZE); loadItems(); });
$('next').addEventListener('click', function () { OFFSET = OFFSET + PAGE_SIZE; loadItems(); });
$('reset').addEventListener('click', function () {
  $('fQ').value = ''; $('fBadMode').value = 'all'; $('fLimit').value = 6;
  $('fMiss').value = 'all'; $('fBr').value = 'all'; $('fBl').value = 'all'; $('fFlag').value = 'all';
  COLL = ''; refreshColl(); reload(true); toast('筛选已重置');
});
$('refresh').addEventListener('click', async function () {
  await loadPools(); reload(true); toast('已重新读取 index.json');
});

$('cards').addEventListener('click', async function (e) {
  var row = e.target.closest('.collitem');
  if (row && !e.target.closest('button.mk')) {
    // 点集子行：明细自动筛到该集子，同时在右侧显示全部提示
    if (e.target.tagName !== 'A') {
      if (row.dataset.pool !== (POOL && POOL.key)) {
        POOL = POOLS.find(function (p) { return p.key === row.dataset.pool; }) || POOL;
        $('fPool').value = POOL.key;
        refreshColl();
      }
      COLL = row.dataset.coll;
      $('fColl').value = COLL;
      reload(true);
    }
    showNotes(row.dataset.pool, row.dataset.coll, row);
    return;
  }
  var btn = e.target.closest('button.mk');
  if (!btn) return;
  try {
    var res = await fetch('/api/reviewed', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pool: btn.dataset.pool, collection: btn.dataset.coll }),
    }).then(function (x) { return x.json(); });
    if (!res.ok) throw new Error(res.error || '失败');
    toast('已标记「' + btn.dataset.coll + '」为已审');
    await loadPools();
    reload(true);
  } catch (err) { toast('标记失败：' + err.message); }
});

$('rows').addEventListener('click', async function (e) {
  var cell = e.target.closest('td.body');
  if (cell) { cell.classList.toggle('open'); return; }
  var btn = e.target.closest('button.bl');
  if (!btn) return;
  var on = btn.classList.contains('on');
  var id = btn.dataset.id;
  try {
    var res;
    if (on) {
      res = await fetch('/api/blacklist?id=' + encodeURIComponent(id), { method: 'DELETE' }).then(function (x) { return x.json(); });
    } else {
      res = await fetch('/api/blacklist', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, pool: btn.dataset.pool, collection: btn.dataset.coll, title: btn.dataset.title, author: btn.dataset.author }),
      }).then(function (x) { return x.json(); });
    }
    if (!res.ok) throw new Error(res.error || '失败');
    toast((on ? '已移出黑名单' : '已加入 blocklist.json') + '，共 ' + res.total + ' 条');
    btn.classList.toggle('on', !on);
    btn.textContent = on ? '拉黑' : '移出';
    btn.closest('tr').classList.toggle('isbl', !on);
    BLC = res.total;
  } catch (err) { toast('操作失败：' + err.message); }
});

/* 主题：本地记忆，默认跟随系统 */
var THEME_KEY = 'qaTheme';
function applyTheme(t) {
  document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
  $('theme').textContent = t === 'dark' ? '浅色' : '深色';
}
(function initTheme() {
  var t = null;
  try { t = localStorage.getItem(THEME_KEY); } catch (e) {}
  if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(t);
  $('theme').addEventListener('click', function () {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  });
})();

(async function () {
  await loadPools();
  PAGE_SIZE = Number($('pageSize').value) || 100;
  loadItems();
})();
</script>
</body></html>`;
}
