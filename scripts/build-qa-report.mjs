#!/usr/bin/env node
/**
 * 新抓取内容的审核页：类别 / 池 / 集子 / 来源页 / 首数 + 明细
 * 明细内嵌数据，支持模糊筛选与三条规则（括号、缺字、白名单）对照。
 * 用法：
 *   node scripts/build-qa-report.mjs                 # 默认审 songmingjiaci
 *   node scripts/build-qa-report.mjs --pools=a,b     # 指定池
 *   node scripts/build-qa-report.mjs --out=analysis/xxx.html
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  })
);

/** 来源页登记表：池 → 集子 → 页面/原始文件。新增抓取源时在这里补一行即可 */
const REGISTRY = {
  songmingjiaci: {
    collections: {
      东坡词: {
        page: 'https://www.shidianguji.com/book/SDZJ0286/chapter/1k0r23nj23p55?version=17',
        site: '识典古籍',
        raw: 'sources/shidianguji/raw/SDZJ0286-dongpoci.html',
        note: '整本一卷，71 个词牌、259 处「又」',
      },
    },
  },
};

const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const poolKeys = args.pools ? String(args.pools).split(',').map((s) => s.trim()).filter(Boolean) : Object.keys(REGISTRY);

function groupOf(poolKey) {
  for (const g of index.groups || []) {
    if ((g.pools || []).includes(poolKey)) return { key: g.key, label: g.label };
  }
  return { key: '', label: '未分类' };
}

const pools = [];
const records = [];
for (const key of poolKeys) {
  const meta = (index.pools || []).find((p) => p.key === key);
  if (!meta) {
    console.warn('跳过未知池：' + key);
    continue;
  }
  const g = groupOf(key);
  const reg = REGISTRY[key]?.collections || {};
  const colls = Object.keys(meta.collections || {});
  const info = {
    key,
    label: meta.label,
    enabled: meta.enabled !== false,
    count: meta.count,
    group: g,
    shards: meta.shards || [],
    collections: colls.map((name) => ({
      name,
      count: meta.collections[name],
      page: reg[name]?.page || '',
      site: reg[name]?.site || '',
      raw: reg[name]?.raw || '',
      note: reg[name]?.note || '',
    })),
  };
  pools.push(info);

  for (const shard of info.shards) {
    const file = path.join(DATA, shard);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const it = JSON.parse(line);
      const c = info.collections.find((x) => x.name === it.collection);
      records.push({
        id: it.id,
        pool: key,
        poolLabel: info.label,
        group: g.label,
        collection: it.collection || '',
        title: it.title || '',
        titleNote: it.titleNote || '',
        author: it.author || '',
        dynasty: it.dynasty || '',
        genre: it.genre || '',
        rhythmic: it.rhythmic || '',
        note: it.note || '',
        preface: it.preface || '',
        comment: it.comment || it.annotation || it.notes || '',
        collation: it.collation || it.collate || '',
        lines: it.lines || [],
        page: c?.page || '',
        shard,
      });
    }
  }
}

/** 已落盘的黑名单（治理台写入的），用于页面初始标记 */
const BL_PATH = path.join(ROOT, 'extension', 'data', 'blocklist.json');
let blacklist = [];
if (fs.existsSync(BL_PATH)) {
  const bl = JSON.parse(fs.readFileSync(BL_PATH, 'utf8'));
  blacklist = (bl.items || []).map((x) => x.id).filter(Boolean);
}

const payload = {
  generatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
  pools,
  records,
  blacklist,
};
const outPath = path.resolve(ROOT, args.out || 'analysis/quality-check.v1.html');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, render(payload), 'utf8');
console.log(`池 ${pools.length}（${pools.map((p) => p.label + ' ' + p.count).join('、')}），明细 ${records.length} 条`);
console.log('输出：' + path.relative(ROOT, outPath));

function render(p) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>抓取质量审核 · ${p.pools.map((x) => x.label).join(' / ')}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root{
    --ink:#1b1a17; --sub:#6f6a60; --line:#e3ded3; --bg:#f7f5f0; --card:#fffdf8;
    --accent:#8a5a2b; --bad:#b3402f; --warn:#a9781b; --ok:#4a6b45;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font:14px/1.65 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;}
  header{padding:26px 28px 18px;background:var(--card);border-bottom:1px solid var(--line)}
  h1{margin:0 0 4px;font-size:20px;font-weight:600;letter-spacing:.5px}
  .sub{color:var(--sub);font-size:12.5px}
  .cards{display:flex;flex-wrap:wrap;gap:12px;padding:16px 28px 4px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 16px;min-width:220px;flex:1 1 240px}
  .card h3{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--accent);letter-spacing:.5px}
  .kv{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12.5px}
  .kv dt{color:var(--sub);white-space:nowrap}
  .kv dd{margin:0;word-break:break-all}
  .kv a{color:#3c5a8a;text-decoration:none;border-bottom:1px dotted #9bb0cd}
  .nums{display:flex;gap:14px;margin-top:8px;font-size:12px;color:var(--sub);flex-wrap:wrap}
  .nums b{font-weight:600;color:var(--ink)}
  .filters{position:sticky;top:0;z-index:5;background:rgba(247,245,240,.96);
    border-bottom:1px solid var(--line);padding:12px 28px;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;
    backdrop-filter:blur(4px)}
  .filters label{font-size:12.5px;color:var(--sub);display:flex;align-items:center;gap:6px}
  select,input[type=text],input[type=number]{font:inherit;font-size:12.5px;padding:3px 6px;border:1px solid var(--line);
    border-radius:5px;background:#fff;color:var(--ink)}
  input[type=text]{width:210px}
  input[type=number]{width:56px}
  .count{margin-left:auto;font-size:12.5px;color:var(--sub)}
  .count b{color:var(--ink)}
  table{border-collapse:collapse;width:100%;background:var(--card);font-size:13px}
  thead th{background:#f0ece2;border-bottom:1px solid var(--line);
    text-align:left;padding:6px 8px;font-size:12px;font-weight:600;color:#4a453c;white-space:nowrap}
  tbody td{border-bottom:1px solid #eeebe3;padding:5px 9px;vertical-align:top;line-height:1.5}
  tbody tr:hover{background:#fbf8f1}
  td.idx{color:#a49d90;font-size:11.5px;width:40px}
  td.title{font-weight:600}
  td.title small{display:block;font-weight:400;color:var(--sub);font-size:11px;line-height:1.35}
  td.author{}
  td.coll{color:#57524a}
  .clip{overflow-wrap:anywhere}
  .tablewrap{overflow-x:auto}
  td.title .t,td.author .a,td.coll .c{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  td.title .t{max-width:10em}
  td.author .a{max-width:3em}
  td.author small{white-space:nowrap;font-size:10.5px}
  td.coll .c{max-width:8em}
  td.aux .clip{max-width:170px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  td.aux{font-size:12px;color:#57524a;word-break:break-word;line-height:1.45}
  td.aux.empty{width:1%;padding:0;border-left:1px solid #f4f1ea}
  td.body{line-height:1.55;min-width:320px;font-size:12.5px}
  td.body .l{display:inline}
  td.flags{width:120px;font-size:11px;line-height:1.4;white-space:nowrap}
  td.ops{width:86px;white-space:nowrap}
  .bl{background:none;border:1px solid #d9b3aa;color:#a33c28;border-radius:4px;
    padding:2px 8px;font:inherit;font-size:11.5px;cursor:pointer}
  .bl:hover{background:#faf0ee}
  .bl.on{border-color:#c9c2b4;color:#8d8678}
  .bl.on:hover{background:#f1eee7}
  tr.isbl td{background:#fdf6f4}
  .tool{display:flex;gap:10px;align-items:center;margin-left:14px}
  .tool button{font:inherit;font-size:12px;padding:3px 10px;border:1px solid var(--line);
    background:#fff;border-radius:5px;cursor:pointer;color:#4a453c}
  .tool button:hover{background:#f4f0e7}
  .toast{position:fixed;right:22px;bottom:22px;background:#2f2c26;color:#f7f5f0;
    padding:8px 14px;border-radius:6px;font-size:12.5px;opacity:0;transition:opacity .25s;pointer-events:none}
  .toast.on{opacity:.94}
  .tag{display:inline-block;border-radius:3px;padding:0 5px;margin:0 3px 3px 0;font-size:11px}
  .t-miss{background:#f6ded9;color:#8f2f20}
  .t-br{background:#f6ebcd;color:#8a6414}
  .t-bad{background:#e7e2f0;color:#5c4d7d}
  .t-ok{background:#e3ecdf;color:#47613f}
  mark{background:#ffd9a8;padding:0 1px;border-radius:2px}
  mark.q{background:#cfe3f5}
  .empty{padding:60px;text-align:center;color:var(--sub)}
  footer{padding:18px 28px 40px;color:var(--sub);font-size:12px}
  code{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:#efece4;padding:0 4px;border-radius:3px}
</style>
</head>
<body>
<header>
  <h1>抓取质量审核</h1>
  <div class="sub">生成于 ${p.generatedAt} · 共 ${p.pools.length} 个池 / ${p.records.length} 条 · 三条规则口径与扩展设置页一致（白名单 = 汉字 + 常用标点）</div>
</header>

<div class="cards" id="cards"></div>

<div class="filters">
  <label>池 <select id="fPool"></select></label>
  <label>集子 <select id="fColl"></select></label>
  <label>模糊 <input type="text" id="fQ" placeholder="标题 / 作者 / 正文 / 备注"></label>
  <label>白名单外
    <select id="fBadMode"><option value="all">全部</option><option value="over">仅超阈值</option><option value="ok">仅合规</option></select>
    &gt; <input type="number" id="fBadLimit" value="6" min="0" max="99">
  </label>
  <label>缺字 <select id="fMiss"><option value="all">全部</option><option value="yes">仅含缺字</option><option value="no">仅无缺字</option></select></label>
  <label>括号 <select id="fBr"><option value="all">全部</option><option value="yes">仅含括号</option><option value="no">仅无括号</option></select></label>
  <label>黑名单 <select id="fBl"><option value="all">全部</option><option value="yes">仅已拉黑</option><option value="no">仅未拉黑</option></select></label>
  <span class="tool">已拉黑 <b id="blCount">0</b>
    <button id="blExport">导出 blacklist.json</button><button id="blCopy">复制</button><button id="fReset">重置筛选</button>
  </span>
  <span class="count">显示 <b id="shown">0</b> / <span id="total">0</span></span>
</div>

<div class="tablewrap"><table>
  <thead><tr>
    <th>#</th><th>标题</th><th>作者</th><th>集子</th><th>词题/小序</th><th>前言</th><th>注释</th><th>校记</th><th>正文</th><th>规则</th><th>操作</th>
  </tr></thead>
  <tbody id="rows"></tbody>
</table></div>
<div class="empty" id="empty" hidden>没有符合条件的条目</div>
<footer>
  规则说明：<code>白名单</code> 仅汉字与 ，。、！？；：…—“”‘’「」『』·～ 为合法，其余（数字、带圈数字、书名号、各类括号、拉丁字母、图形符号、空格）都计入白名单外字符；<code>缺字</code> 为 □、反斜杠、私用区 U+E000–F8FF、U+FFFD；<code>括号</code> 为全角（）或半角 () 包裹的内容，对应设置页「清理括号」。
</footer>

<script>
const DATA = ${JSON.stringify(p)};
const OK_PUNCT = new Set('，。、！？；：…—“”‘’「」『』·～');
const HAN = /^\\p{Script=Han}$/u;
const MISS = /[\\u25A1\\\\\\uE000-\\uF8FF\\uFFFD]/g;
const BR = /[（(][^）)]*[）)]/g;

/* ---- 黑名单：本地 localStorage 累积，导出的 JSON 可直接落 governance/blacklist.json ---- */
const BL_KEY = 'poemQaBlacklist.v1';
let BL = {};
try { BL = JSON.parse(localStorage.getItem(BL_KEY) || '{}') || {}; } catch (e) { BL = {}; }
(DATA.blacklist || []).forEach(id => { if (!BL[id]) BL[id] = { id, origin: 'file', at: '' }; });
function saveBL(){ localStorage.setItem(BL_KEY, JSON.stringify(BL)); }
function blItems(){ return Object.values(BL); }

function badChars(text){
  const out = [];
  for (const ch of text) if (!OK_PUNCT.has(ch) && !HAN.test(ch)) out.push(ch);
  return out;
}
function norm(s){ return (s||'').toLowerCase().replace(/[^0-9a-z\\u3400-\\u9fff]+/g,''); }
function fuzzy(hay, q){
  if (!q) return true;
  if (hay.includes(q)) return true;
  let i = 0;
  for (const ch of hay) { if (ch === q[i]) i++; if (i === q.length) return true; }
  return false;
}
function esc(s){ return (s||'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function auxCell(v){
  const t = (v || '').trim();
  return t ? '<td class="aux"><div class="clip">' + esc(t) + '</div></td>' : '<td class="aux empty"></td>';
}

DATA.records.forEach(r => {
  const text = r.lines.join('') + (r.note ? r.note : '');
  r.bad = badChars(text).length;
  r.miss = (text.match(MISS) || []).length;
  r.br = (text.match(BR) || []).length;
  r.hay = norm([r.title, r.titleNote, r.author, r.collection, r.note, r.lines.join('')].join(' '));
  r.full = norm([r.title, r.titleNote, r.author, r.collection, r.note].join(' ') + ' ' + r.lines.join(' '));
});

// 概览卡片
const cardBox = document.getElementById('cards');
DATA.pools.forEach(p => {
  const rec = DATA.records.filter(r => r.pool === p.key);
  const over = rec.filter(r => r.bad > 6).length;
  const miss = rec.filter(r => r.miss).length;
  const br = rec.filter(r => r.br).length;
  const collRows = p.collections.map(c => {
    const bits = [];
    bits.push('<dt>集子</dt><dd>' + esc(c.name) + ' · ' + c.count + ' 首</dd>');
    if (c.site) bits.push('<dt>来源</dt><dd>' + esc(c.site) + (c.page ? ' · <a href="' + esc(c.page) + '" target="_blank">打开来源页</a>' : '') + '</dd>');
    if (c.raw) bits.push('<dt>原始</dt><dd><code>' + esc(c.raw) + '</code></dd>');
    if (c.note) bits.push('<dt>备注</dt><dd>' + esc(c.note) + '</dd>');
    return bits.join('');
  }).join('');
  cardBox.insertAdjacentHTML('beforeend',
    '<div class="card"><h3>' + esc(p.group.label) + ' / ' + esc(p.label) + ' <span style="font-weight:400;color:var(--sub)">(' + p.key + ')</span></h3>' +
    '<dl class="kv"><dt>类别</dt><dd>' + esc(p.group.label) + '（' + esc(p.group.key) + '）</dd>' +
    '<dt>池</dt><dd>' + esc(p.label) + ' · 共 ' + p.count + ' 首 · ' + p.shards.length + ' 片</dd>' + collRows + '</dl>' +
    '<div class="nums"><span>白名单外 &gt;6：<b>' + over + '</b></span><span>含缺字：<b>' + miss + '</b></span><span>含括号：<b>' + br + '</b></span></div></div>');
});

// 下拉
const fPool = document.getElementById('fPool'), fColl = document.getElementById('fColl'), fQ = document.getElementById('fQ');
const fBadMode = document.getElementById('fBadMode'), fBadLimit = document.getElementById('fBadLimit');
const fMiss = document.getElementById('fMiss'), fBr = document.getElementById('fBr'), fBl = document.getElementById('fBl');
const rows = document.getElementById('rows'), shownEl = document.getElementById('shown'), emptyEl = document.getElementById('empty');
document.getElementById('total').textContent = DATA.records.length;

fPool.insertAdjacentHTML('beforeend', '<option value="">全部</option>' + DATA.pools.map(p => '<option value="' + p.key + '">' + esc(p.label) + '</option>').join(''));
function refreshColl(){
  const pool = fPool.value;
  const names = [...new Set(DATA.records.filter(r => !pool || r.pool === pool).map(r => r.collection))];
  fColl.innerHTML = '<option value="">全部</option>' + names.map(n => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('');
}
refreshColl();

function highlight(text){
  let h = esc(text);
  h = h.replace(/([（(][^）)]*[）)])/g, '<mark>$1</mark>');
  h = h.replace(/[□\\\\\\uE000-\\uF8FF\\uFFFD]/g, m => '<mark>' + m + '</mark>');
  return h;
}

function apply(){
  const pool = fPool.value, coll = fColl.value, q = norm(fQ.value);
  const mode = fBadMode.value, limit = Number(fBadLimit.value) || 0;
  const miss = fMiss.value, br = fBr.value, blm = fBl.value;
  let n = 0, html = '';
  for (const r of DATA.records) {
    if (pool && r.pool !== pool) continue;
    if (coll && r.collection !== coll) continue;
    if (mode === 'over' && !(r.bad > limit)) continue;
    if (mode === 'ok' && r.bad > limit) continue;
    if (miss === 'yes' && !r.miss) continue;
    if (miss === 'no' && r.miss) continue;
    if (br === 'yes' && !r.br) continue;
    if (br === 'no' && r.br) continue;
    if (blm === 'yes' && !BL[r.id]) continue;
    if (blm === 'no' && BL[r.id]) continue;
    if (q && !fuzzy(norm(r.title + r.titleNote + r.author + r.collection + r.note + r.lines.join('')), q)) continue;

    const flags = [];
    if (r.miss) flags.push('<span class="tag t-miss">缺字 ' + r.miss + '</span>');
    if (r.br) flags.push('<span class="tag t-br">括号 ' + r.br + '</span>');
    if (r.bad) flags.push('<span class="tag ' + (r.bad > limit ? 't-bad' : 't-ok') + '" title="' + esc([...new Set(badChars(r.lines.join('') + r.note))].join(' ')) + '">白名单外 ' + r.bad + '</span>');
    const body = r.lines.map(l => '<span class="l">' + highlight(l) + '</span>').join('');
    const inBL = !!BL[r.id];
    n++;
    if (html.length < 4000000) {
      html += '<tr' + (inBL ? ' class="isbl"' : '') + '><td class="idx">' + n + '</td>' +
        '<td class="title"><span class="t" title="' + esc(r.title) + '">' + esc(r.title) + '</span>' + (r.titleNote ? '<small>' + esc(r.titleNote) + '</small>' : '') +
          (r.rhythmic && r.rhythmic !== r.title ? '<small>词牌 ' + esc(r.rhythmic) + '</small>' : '') + '</td>' +
        '<td class="author"><span class="a" title="' + esc(r.author) + '">' + esc(r.author) + '</span><small style="color:#a49d90;display:block;font-size:11px">' + esc(r.dynasty + ' ' + r.genre) + '</small></td>' +
        '<td class="coll"><span class="c" title="' + esc(r.collection) + '">' + esc(r.collection) + '</span></td>' +
        auxCell(r.note) + auxCell(r.preface) + auxCell(r.comment) + auxCell(r.collation) +
        '<td class="body" title="点击展开/收起"><div class="bwrap">' + body + '</div></td>' +
        '<td class="flags">' + flags.join('') + '</td>' +
        '<td class="ops"><button class="bl' + (inBL ? ' on' : '') + '" data-id="' + r.id + '">' + (inBL ? '移出' : '拉黑') + '</button></td></tr>';
    }
  }
  rows.innerHTML = html;
  shownEl.textContent = n;
  emptyEl.hidden = n !== 0;
}
[fPool, fColl, fBadMode, fBadLimit, fMiss, fBr, fBl].forEach(el => el.addEventListener('change', () => { if (el === fPool) refreshColl(); apply(); }));
let t;
fQ.addEventListener('input', () => { clearTimeout(t); t = setTimeout(apply, 160); });

/* ---- 拉黑交互 ---- */
const byId = new Map(DATA.records.map(r => [r.id, r]));
const blCountEl = document.getElementById('blCount');
function updateBL(){ blCountEl.textContent = blItems().length; }
rows.addEventListener('click', e => {
  const cell = e.target.closest('td.body');
  if (cell) { cell.classList.toggle('open'); return; }
  const btn = e.target.closest('button.bl');
  if (!btn) return;
  const id = btn.dataset.id, r = byId.get(id) || {};
  if (BL[id]) delete BL[id];
  else BL[id] = {
    id, pool: r.pool || '', poolLabel: r.poolLabel || '', collection: r.collection || '',
    title: r.title || '', titleNote: r.titleNote || '', author: r.author || '',
    at: new Date().toISOString().slice(0, 10),
  };
  saveBL();
  updateBL();
  apply();
});
function blJSON(){
  const items = blItems().sort((a, b) => (a.id < b.id ? -1 : 1));
  return JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), note: '南山黑名单：id 与 extension/data 中条目 id 对应；导出后覆盖 governance/blacklist.json', items }, null, 2);
}
const toast = document.createElement('div');
toast.className = 'toast';
document.body.appendChild(toast);
function flash(msg){ toast.textContent = msg; toast.classList.add('on'); setTimeout(() => toast.classList.remove('on'), 1600); }
document.getElementById('fReset').addEventListener('click', () => {
  fPool.value = '';
  refreshColl();
  fColl.value = '';
  fQ.value = '';
  fBadMode.value = 'all';
  fBadLimit.value = 6;
  fMiss.value = 'all';
  fBr.value = 'all';
  fBl.value = 'all';
  apply();
  flash('筛选条件已重置');
});
document.getElementById('blExport').addEventListener('click', () => {
  const blob = new Blob([blJSON()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'blacklist.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  flash('已导出 ' + blItems().length + ' 条，覆盖到 governance/blacklist.json');
});
document.getElementById('blCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(blJSON()); flash('已复制 ' + blItems().length + ' 条 JSON'); }
  catch (err) { flash('复制失败，请用导出'); }
});

updateBL();
apply();
</script>
</body>
</html>`;
}
