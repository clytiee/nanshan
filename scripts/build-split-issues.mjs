// 扫 extension/data/shiji/*.ndjson，列出与「1197 切首错误」同形态的条目，
// 产出离线可开的 analysis/shiji-split-issues.html。只读，不改动任何数据。
// 用法：node scripts/build-split-issues.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data', 'shiji');
const OUT = path.join(ROOT, 'analysis', 'shiji-split-issues.html');

const bl = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension', 'data', 'blocklist.json'), 'utf8'));
const blocked = new Set((bl.items || []).map((x) => x.id).filter(Boolean));
const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'sources', 'zdic-shi', 'catalog.json'), 'utf8'));
const zdic = new Set(cat.map((b) => b.title));

// 首行以标点 / 书名号收尾开头 = 有一句诗（或前言）被切进了标题，正文只剩残句
const PUNC = /^[，。！？、；：,.!?;:）)】》」』\s]/;
const SENT = /[，。！？、；：]/;

const rows = [];
const weak = { shortFirst: 0, fewLines: 0 };
for (const f of fs.readdirSync(DATA).filter((x) => x.endsWith('.ndjson')).sort()) {
  const lines = fs.readFileSync(path.join(DATA, f), 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    const L = d.lines || [];
    const first = L[0] || '';
    const t = (d.title || '').trim();
    if (first && first.length <= 3 && !PUNC.test(first)) weak.shortFirst++;
    if (L.length <= 2) weak.fewLines++;
    const types = [];
    if (first && PUNC.test(first)) types.push('切首');
    if (t && PUNC.test(t[0])) types.push('标题标点开头');
    if (t && SENT.test(t) && !t.includes('《')) types.push('标题含句读');
    if (t.length > 30) types.push('标题超长');
    if (!types.length) continue;
    rows.push({
      id: d.id, coll: d.collection || '', title: t, first,
      preview: L.slice(0, 3).join(' / '), n: L.length,
      file: f, line: i + 1,
      blocked: blocked.has(d.id),
      zdic: zdic.has(d.collection || ''),
      kind: types.includes('切首') ? '切首' : '标题异常',
      types,
    });
  }
}

const cut = rows.filter((r) => r.kind === '切首');
const cutNew = cut.filter((r) => !r.blocked);
const collCount = {};
for (const r of cut) collCount[r.coll] = (collCount[r.coll] || 0) + 1;
const collNewCount = {};
for (const r of cutNew) collNewCount[r.coll] = (collNewCount[r.coll] || 0) + 1;
const tao = cutNew.filter((r) => r.coll === '陶渊明诗全集' || r.coll === '陶渊明集');
const stats = {
  total: rows.length, cut: cut.length, cutBlocked: cut.length - cutNew.length,
  cutNew: cutNew.length, colls: Object.keys(collCount).length,
  zdicCut: cut.filter((r) => r.zdic).length, otherCut: cut.filter((r) => !r.zdic).length,
  titleBad: rows.length - cut.length, tao: tao.length, weak,
};

const payload = JSON.stringify({ rows, stats, collCount, collNewCount, tao })
  .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>shiji · 切首 / 标题异常排查表</title>
<style>
  :root {
    --paper: #f7f4ec; --paper2: #fffdf7; --ink: #25211b; --ink2: #5d574d;
    --line: #ded6c5; --accent: #8b3a2f; --accent-soft: #f3e4df;
    --muted: #968e80; --shadow: 0 12px 36px rgba(60,48,30,.08);
    --ok: #4a6b52; --warn: #b5503c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 36px 24px 64px; background: var(--paper); color: var(--ink);
    font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif; line-height: 1.6; }
  .wrap { max-width: 1280px; margin: 0 auto; }
  header { border-bottom: 1px solid var(--line); padding-bottom: 20px; margin-bottom: 18px; }
  h1 { font-size: 28px; letter-spacing: .08em; margin: 0 0 8px; font-weight: 600; }
  .sub { color: var(--ink2); font-size: 14px; }
  .sub b { color: var(--accent); font-weight: 600; }
  .cards { display: flex; flex-wrap: wrap; gap: 12px; margin: 18px 0; }
  .card { background: var(--paper2); border: 1px solid var(--line); border-radius: 10px;
    box-shadow: var(--shadow); padding: 12px 18px; min-width: 132px; }
  .card .n { font-size: 26px; font-weight: 600; line-height: 1.2; }
  .card .n.red { color: var(--warn); }
  .card .l { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .note { background: var(--accent-soft); border: 1px solid #e3c9c2; border-radius: 8px;
    padding: 10px 14px; font-size: 13.5px; color: #6d332a; margin: 0 0 16px; }
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 16px 0 12px; }
  input[type=search], select, button { font: inherit; font-size: 14px; color: var(--ink);
    background: var(--paper2); border: 1px solid var(--line); border-radius: 6px; padding: 8px 11px; outline: none; }
  input[type=search] { flex: 1 1 260px; min-width: 220px; }
  input[type=search]:focus, select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  button { cursor: pointer; }
  button:hover { border-color: var(--accent); color: var(--accent); }
  label.chk { font-size: 13px; color: var(--ink2); display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .count-line { font-size: 13px; color: var(--muted); margin: 0 0 10px; }
  .tablecard { background: var(--paper2); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); overflow: hidden; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  thead th { position: sticky; top: 0; background: #efe9dc; border-bottom: 1px solid var(--line);
    text-align: left; padding: 10px 12px; font-weight: 600; font-size: 12.5px; letter-spacing: .06em;
    cursor: pointer; user-select: none; white-space: nowrap; }
  thead th:hover { color: var(--accent); }
  thead th::after { content: " ↕"; color: var(--muted); font-size: 11px; }
  thead th.sorted-asc::after { content: " ↑"; color: var(--accent); }
  thead th.sorted-desc::after { content: " ↓"; color: var(--accent); }
  tbody td { border-bottom: 1px solid #ede7da; padding: 9px 12px; vertical-align: top; }
  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:hover { background: #fbf8f1; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
  .t { font-size: 14px; font-weight: 600; }
  .first { color: var(--warn); font-family: ui-monospace, monospace; font-size: 12px; }
  .prev { color: var(--muted); font-size: 12px; margin-top: 3px; max-width: 420px; }
  .badge { display: inline-block; font-size: 11px; border-radius: 3px; padding: 1px 6px; white-space: nowrap; }
  .badge.new { color: var(--warn); border: 1px solid var(--warn); }
  .badge.blk { color: var(--muted); border: 1px solid var(--line); }
  .badge.zd { color: var(--accent); border: 1px solid var(--accent); }
  .badge.tb { color: var(--ink2); border: 1px solid var(--line); }
  .copy { font-size: 11.5px; padding: 4px 8px; }
  .pager { display: flex; align-items: center; justify-content: center; gap: 12px; padding: 14px; font-size: 13px; color: var(--ink2); }
  .pager button:disabled { opacity: .4; cursor: default; }
  .empty { padding: 40px; text-align: center; color: var(--muted); }
  footer { margin-top: 20px; color: var(--muted); font-size: 12.5px; line-height: 1.9; }
  footer code { font-family: ui-monospace, monospace; color: var(--ink2); }
  @media (max-width: 760px) {
    body { padding: 22px 12px 48px; }
    th, td { padding: 8px 9px; }
    .prev, .col-loc { display: none; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>shiji · 切首 / 标题异常排查表</h1>
    <div class="sub">与「陶渊明诗全集（汉典 1197）」同形态的问题：一句诗或前言被切进标题，正文以标点开头。数据只读，来自 <code>extension/data/shiji/*.ndjson</code>。</div>
  </header>
  <div class="cards" id="cards"></div>
  <div class="note" id="note"></div>
  <div class="toolbar">
    <input id="q" type="search" placeholder="搜 id / 集子 / 标题 / 首行 / 文件名">
    <select id="coll"></select>
    <select id="kind"><option value="">全部类型</option><option value="切首">切首</option><option value="标题异常">标题异常</option></select>
    <label class="chk"><input id="onlyNew" type="checkbox" checked> 仅看未拉黑</label>
    <label class="chk"><input id="onlyZdic" type="checkbox"> 仅看同批 zdic-shi</label>
  </div>
  <div class="count-line" id="countLine"></div>
  <div class="tablecard">
    <table id="t">
      <thead><tr>
        <th data-k="coll">集子</th><th data-k="title">标题</th>
        <th data-k="first">正文首行</th><th data-k="types">类型</th>
        <th data-k="n">行数</th><th data-k="loc" class="col-loc">位置</th><th>状态</th><th>操作</th>
      </tr></thead>
      <tbody id="body"></tbody>
    </table>
    <div class="empty" id="empty" hidden>没有匹配的条目</div>
    <div class="pager" id="pager"></div>
  </div>
  <footer id="footer"></footer>
</div>
<script id="payload" type="application/json">__DATA__</script>
<script>
(function () {
  var P = JSON.parse(document.getElementById('payload').textContent);
  var rows = P.rows, S = P.stats, collCount = P.collCount, collNewCount = P.collNewCount;
  var PAGE = 100, page = 0, sortK = '', sortDir = 1;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  }); };

  $('cards').innerHTML = [
    ['<span class="n red">' + S.cutNew + '</span>', '未拉黑的切首条目'],
    ['<span class="n">' + S.cut + '</span>', '切首类合计（含已拉黑 ' + S.cutBlocked + '）'],
    ['<span class="n">' + S.colls + '</span>', '涉及集子'],
    ['<span class="n">' + S.zdicCut + '</span>', '来自 zdic-shi 同批'],
    ['<span class="n">' + S.titleBad + '</span>', '其它标题类异常'],
  ].map(function (x) { return '<div class="card"><div class="n ' + (x[0].indexOf('red') >= 0 ? 'red' : '') + '">' +
    x[0].replace(/<[^>]+>/g, '') + '</div><div class="l">' + x[1] + '</div></div>'; }).join('');

  var taoTxt = P.tao.length
    ? '注意：你已治理的 <b>陶渊明诗全集 / 陶渊明集</b> 仍有 <b>' + P.tao.length + '</b> 条漏网：' +
      P.tao.map(function (r) { return '<code>' + esc(r.id) + '</code>《' + esc(r.title) + '》'; }).join('、') + '。'
    : '陶渊明诗全集 / 陶渊明集 已无漏网。';
  $('note').innerHTML = '切首类合计 <b>' + S.cut + '</b> 条，其中 <b>' + S.zdicCut + '</b> 条来自 zdic-shi 这一批抓取（共 25 集，' +
    S.colls + ' 集中招），其它来源 <b>' + S.otherCut + '</b> 条。' + taoTxt;

  var colls = Object.keys(collCount).sort(function (a, b) { return collCount[b] - collCount[a]; });
  $('coll').innerHTML = '<option value="">全部集子</option>' + colls.map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + '（' + collCount[c] + '）</option>';
  }).join('');

  $('footer').innerHTML =
    '判据：正文首行以标点 / 书名号收尾开头（<code>切首</code>）；或标题以标点开头、标题含句读、标题超过 30 字（<code>标题异常</code>）。' +
    '弱信号未列入：首行 ≤3 字 ' + S.weak.shortFirst + ' 条、正文 ≤2 行 ' + S.weak.fewLines + ' 条——含大量正常短诗，误报高。' +
    '<br>「连续同题」也不能当判据：同批里大量是正常的组诗（古风五十九首、饮酒二十首等），只有标题被同一个错句污染时才算异常。' +
    '<br>本表只读，不改数据、不写入黑名单。复核后请在治理控台里逐条处理；重新生成：<code>node scripts/build-split-issues.mjs</code>。';

  function filtered() {
    var q = $('q').value.trim().toLowerCase();
    var c = $('coll').value, k = $('kind').value;
    var onlyNew = $('onlyNew').checked, onlyZd = $('onlyZdic').checked;
    var out = rows.filter(function (r) {
      if (onlyNew && r.blocked) return false;
      if (onlyZd && !r.zdic) return false;
      if (c && r.coll !== c) return false;
      if (k && r.kind !== k) return false;
      if (q && (r.id + ' ' + r.coll + ' ' + r.title + ' ' + r.first + ' ' + r.file).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (sortK) {
      out.sort(function (a, b) {
        var x = sortK === 'loc' ? (a.file + ':' + a.line) : (sortK === 'types' ? a.types.join(',') : a[sortK]);
        var y = sortK === 'loc' ? (b.file + ':' + b.line) : (sortK === 'types' ? b.types.join(',') : b[sortK]);
        if (typeof x === 'number' && typeof y === 'number') return (x - y) * sortDir;
        return String(x).localeCompare(String(y), 'zh') * sortDir;
      });
    }
    return out;
  }

  function render() {
    var list = filtered();
    var maxPage = Math.max(0, Math.ceil(list.length / PAGE) - 1);
    if (page > maxPage) page = maxPage;
    var slice = list.slice(page * PAGE, (page + 1) * PAGE);
    $('countLine').textContent = '共 ' + list.length + ' 条 · 第 ' + (list.length ? page * PAGE + 1 : 0) +
      '–' + Math.min((page + 1) * PAGE, list.length) + ' 条' +
      '（切首 ' + S.cutNew + ' 条未拉黑 / 标题异常 ' + S.titleBad + ' 条）';
    $('empty').hidden = list.length > 0;
    $('body').innerHTML = slice.map(function (r) {
      return '<tr>' +
        '<td>' + esc(r.coll) + (r.zdic ? ' <span class="badge zd">同批</span>' : '') + '</td>' +
        '<td><div class="t">' + esc(r.title) + '</div><div class="mono" style="color:var(--muted)">' + esc(r.id) + '</div>' +
          (r.preview ? '<div class="prev">' + esc(r.preview) + '</div>' : '') + '</td>' +
        '<td><span class="first">' + esc(r.first) + '</span></td>' +
        '<td>' + r.types.map(function (t) { return '<span class="badge tb">' + esc(t) + '</span>'; }).join(' ') + '</td>' +
        '<td>' + r.n + '</td>' +
        '<td class="mono col-loc">' + esc(r.file) + ':' + r.line + '</td>' +
        '<td><span class="badge ' + (r.blocked ? 'blk' : 'new') + '">' + (r.blocked ? '已拉黑' : '未拉黑') + '</span></td>' +
        '<td><button class="copy" data-id="' + esc(r.id) + '">复制 id</button></td>' +
      '</tr>';
    }).join('');
    $('pager').innerHTML = '<button id="prev"' + (page <= 0 ? ' disabled' : '') + '>上一页</button>' +
      '<span>第 ' + (page + 1) + ' / ' + (maxPage + 1) + ' 页</span>' +
      '<button id="next"' + (page >= maxPage ? ' disabled' : '') + '>下一页</button>';
    $('prev').onclick = function () { if (page > 0) { page--; render(); } };
    $('next').onclick = function () { if (page < maxPage) { page++; render(); } };
    Array.prototype.forEach.call(document.querySelectorAll('.copy'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-id');
        if (navigator.clipboard) navigator.clipboard.writeText(id);
        b.textContent = '已复制'; setTimeout(function () { b.textContent = '复制 id'; }, 1200);
      };
    });
  }

  ['q', 'coll', 'kind', 'onlyNew', 'onlyZdic'].forEach(function (id) {
    $(id).addEventListener(id === 'q' ? 'input' : 'change', function () { page = 0; render(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('thead th[data-k]'), function (th) {
    th.onclick = function () {
      var k = th.getAttribute('data-k');
      if (sortK === k) sortDir = -sortDir; else { sortK = k; sortDir = 1; }
      Array.prototype.forEach.call(document.querySelectorAll('thead th'), function (x) {
        x.className = x.className.replace(/sorted-(asc|desc)/g, '').trim();
      });
      th.className = (th.className + ' sorted-' + (sortDir > 0 ? 'asc' : 'desc')).trim();
      render();
    };
  });
  render();
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html.replace('__DATA__', payload), 'utf8');
console.log('切首类', cut.length, '（未拉黑', cutNew.length, '）/ 标题异常', rows.length - cut.length,
  '/ 涉及集子', stats.colls, '/ 同批', stats.zdicCut, '/ 其它来源', stats.otherCut);
console.log('陶渊明两集漏网', tao.length, tao.map((r) => r.id + '《' + r.title + '》').join('、'));
console.log('已写出', OUT);
