// 质量排查报表 v4：口径与产品渲染层完全一致——先按设置里的「清理括号」去掉全角（）/半角()
// 及其内容，且允许括号跨行配对（整段清理再按行拆回，清空的残行丢弃），再判脏。
//   node scripts/quality-report-v4.mjs  → analysis/quality-report.v4.html
import fs from 'fs';
import path from 'path';

const ROOT = 'extension/data';
const OUT = 'analysis/quality-report.v4.html';

/** 与 render.js 的 stripBracketText 保持一致 */
const stripBracketText = t => String(t || '').replace(/（[^（）]*）/g, '').replace(/\([^()]*\)/g, '');

/** 与 render.js 的 stripBracketLines 保持一致 */
const stripBracketLines = lines => {
  if (!Array.isArray(lines) || !lines.length) return [];
  const raw = lines.join('\n');
  const clean = stripBracketText(raw);
  if (clean === raw) return lines;
  return clean.split('\n').filter(l => l !== '');
};

// 允许出现的字符：汉字（含扩展 A / 兼容）、常用中文标点
const HAN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FFFF}]/u;
const OK_PUNCT = new Set('，。、！？；：…—“”‘’「」『』·～～');

function classify(ch) {
  if (HAN.test(ch)) return null;
  if (OK_PUNCT.has(ch)) return null;
  if (/[A-Za-z]/.test(ch)) return 'letters';
  if (/[0-9]/.test(ch)) return 'digits';
  if (/[（）()]/.test(ch)) return 'paren';
  if (/[《》〈〉]/.test(ch)) return 'booktitle';
  if (/[【】\[\]｛｝{}〖〗]/.test(ch)) return 'bracket';
  if (/[＊*☆★□■○●△▲◇◆※§¶†‡]/.test(ch)) return 'symbol';
  if (/\s/.test(ch)) return 'space';
  if (/[\u3000-\u303F\uFF00-\uFFEF]/.test(ch)) return 'fullwidth';
  if (/[\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0370-\u03FF]/.test(ch)) return 'foreign';
  if (/&#?\w+;/.test(ch)) return 'entity';
  if (ch === '&' || ch === '#') return 'entity';
  return 'other';
}

const CAT_LABEL = {
  letters: '拉丁字母', digits: '阿拉伯数字', paren: '圆括号（不成对/清不掉）', booktitle: '书名号',
  bracket: '方/花括号', symbol: '符号图形', space: '空白', fullwidth: '其他全角符号',
  foreign: '外文字母', entity: '实体残留(&#)', other: '其他字符',
};

const pools = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(d => d.isDirectory() && d.name !== 'meta').map(d => d.name);

const rows = [];
const charFreq = new Map();     // 异常字符 → 出现次数
const catCount = {};            // 类别 → 涉及作品数
const collStat = new Map();     // 集子 → {total, dirty}
let total = 0, dirty = 0, totalChars = 0, dirtyChars = 0, rescued = 0, crossLine = 0;
let skippedMissing = 0;         // 含 □ 缺字、被「跳过缺字作品」挡掉的首数
let skippedMissingChars = 0;
const blockedIds = new Set(
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'blocklist.json'), 'utf8')).items || []).map(x => x.id)
);
let blockedDirty = 0;           // 命中的行里有多少已在黑名单（不再随机到，但数据仍需修）

for (const pool of pools) {
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else if (e.name.endsWith('.ndjson')) files.push(fp);
    }
  };
  walk(path.join(ROOT, pool));
  for (const fp of files) {
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const rawLines = o.lines || [];
      const raw = rawLines.join('');
      const cleanLines = stripBracketLines(rawLines);
      const text = cleanLines.join('');            // 与「清理括号」开启后的观感一致
      total++; totalChars += text.length;
      const coll = o.collection || pool;
      if (!collStat.has(coll)) collStat.set(coll, { total: 0, dirty: 0 });
      const cs = collStat.get(coll); cs.total++;
      if (text !== raw) rescued++;
      if (cleanLines.length !== rawLines.length) crossLine++;

      // 「跳过缺字作品」默认开启：含 □ 的整首不进随机，报表里也不再算它的账
      if (text.includes('\u25A1')) {
        skippedMissing++; skippedMissingChars += text.length;
        cs.total--; total--; totalChars -= text.length;
        if (text !== raw) rescued--;
        continue;
      }

      const hits = [];
      const cats = new Set();
      for (const ch of text) {
        const c = classify(ch);
        if (!c) continue;
        hits.push(ch);
        cats.add(c);
        charFreq.set(ch, (charFreq.get(ch) || 0) + 1);
      }
      if (!hits.length) continue;
      dirty++; cs.dirty++; dirtyChars += hits.length;
      if (blockedIds.has(o.id)) blockedDirty++;
      for (const c of cats) catCount[c] = (catCount[c] || 0) + 1;

      // 去重后的异常字符摘要，带上出现次数
      const summary = {};
      let firstHit = -1;
      for (const ch of hits) summary[ch] = (summary[ch] || 0) + 1;
      {
        let i = 0;
        for (const ch of text) { if (classify(ch)) { firstHit = i; break; } i++; }
      }
      const from = Math.max(0, firstHit - 30);
      const snippet = (from > 0 ? '…' : '') + text.slice(from, from + 130) + (text.length > from + 130 ? '…' : '');
      const top = Object.entries(summary).sort((a, b) => b[1] - a[1]).slice(0, 8);
      const len = text.replace(/\s/g, '').replace(/\p{P}/gu, '').length;   // 与 pick.js 的字数口径一致
      rows.push({
        id: o.id, t: o.title || '', a: o.author || '',
        coll, n: hits.length, cats: [...cats], len,
        bl: blockedIds.has(o.id) ? 1 : 0,
        ch: top.map(([c, n]) => [c, n]),
        text: snippet,
      });
    }
  }
}

rows.sort((x, y) => y.n - x.n);
const lenValues = rows.map(r => r.len).sort((a, b) => a - b);
const lenMin = lenValues.length ? lenValues[0] : 0;
const lenMax = lenValues.length ? lenValues[lenValues.length - 1] : 0;
const lenMid = lenValues.length ? lenValues[Math.floor(lenValues.length / 2)] : 0;
const topChars = [...charFreq].sort((a, b) => b[1] - a[1]).slice(0, 60)
  .map(([ch, n]) => ({ ch, n, cat: classify(ch) || 'other' }));
const colls = [...collStat].map(([k, v]) => ({ k, ...v })).sort((a, b) => b.dirty / b.total - a.dirty / a.total);

const payload = {
  at: new Date().toISOString(),
  total, dirty, totalChars, dirtyChars, rescued, crossLine,
  lenMin, lenMax, lenMid,
  skippedMissing, skippedMissingChars, blockedDirty,
  catCount, cats: CAT_LABEL,
  topChars, colls, rows,
};

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>正文质量排查</title>
<style>
:root{--ink:#2f2a24;--dim:#8c8377;--line:#e6ded0;--paper:#fbf8f1;--warn:#a8483a}
*{box-sizing:border-box}
body{margin:0;font:14px/1.7 "Noto Serif SC","Songti SC",serif;color:var(--ink);background:#f2ede3}
header{padding:26px 32px 10px;background:var(--paper);border-bottom:1px solid var(--line)}
h1{margin:0 0 4px;font-size:20px;letter-spacing:.04em}
.sub{color:var(--dim);font-size:12px}
.wrap{padding:22px 32px 80px}
.cards{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:22px}
.card{background:var(--paper);border:1px solid var(--line);border-radius:3px;padding:12px 16px;min-width:150px}
.card b{display:block;font-size:22px;line-height:1.2}
.card span{color:var(--dim);font-size:12px}
h2{font-size:14px;margin:26px 0 10px;letter-spacing:.06em;color:#6b6357}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}
.bar{display:flex;align-items:center;gap:8px;margin:3px 0;font-size:13px}
.bar .nm{width:100px;color:var(--dim);flex:0 0 100px;text-align:right}
.bar .tr{flex:1;background:#eae3d5;height:12px;border-radius:2px;overflow:hidden}
.bar .fl{height:100%;background:#a8483a;opacity:.75}
.bar .vv{width:64px;font-size:12px;color:var(--dim)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{border:1px solid var(--line);background:#fff;border-radius:2px;padding:1px 7px;cursor:pointer;font-size:13px}
.chip b{font-weight:600}.chip span{color:var(--dim);font-size:11px;margin-left:3px}
.chip.on{background:var(--ink);color:#fff;border-color:var(--ink)}
table{width:100%;border-collapse:collapse;background:var(--paper);font-size:13px}
th,td{border-bottom:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
th{background:#f6f1e6;font-weight:600;font-size:12px;color:#6b6357;position:sticky;top:0}
td.id{font:11px/1.6 ui-monospace,monospace;color:#a49a8b;width:92px}
td.tx{max-width:640px}
mark{background:#f6d6c8;color:#8f2f22;padding:0 1px}
.tools{display:flex;gap:10px;align-items:center;margin:14px 0;flex-wrap:wrap}
input[type=search]{font:inherit;padding:5px 10px;border:1px solid var(--line);background:#fff;min-width:220px}
.len{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--dim)}
.len input[type=number]{font:inherit;font-size:12px;width:72px;padding:4px 6px;border:1px solid var(--line);background:#fff;color:var(--ink)}
.len .sep{opacity:.6}
.mini{font:inherit;font-size:12px;padding:3px 7px;border:1px solid var(--line);background:#fff;color:var(--dim);cursor:pointer;border-radius:2px}
.mini:hover{color:var(--ink);border-color:#c9bfae}
select{font:inherit;padding:5px 8px;border:1px solid var(--line);background:#fff}
.more{color:var(--dim);font-size:12px;cursor:pointer}
</style></head><body>
<header><h1>正文质量排查</h1><div class="sub" id="sub"></div></header>
<div class="wrap">
  <div class="cards" id="cards"></div>
  <div class="grid">
    <div><h2>异常类别（涉及作品数）</h2><div id="cats"></div></div>
    <div><h2>最常出现的异常字符</h2><div class="chips" id="chars"></div></div>
  </div>
  <h2>按集子的命中率（排查整本脏的来源）</h2>
  <div id="colls"></div>
  <h2>明细</h2>
  <div class="tools">
    <input type="search" id="q" placeholder="搜标题 / 作者 / 正文 / id">
    <select id="cat"><option value="">全部类别</option></select>
    <select id="coll"><option value="">全部集子</option></select>
    <span class="len">字数
      <input type="number" id="lenMin" placeholder="最短" min="0" step="1">
      <span class="sep">–</span>
      <input type="number" id="lenMax" placeholder="最长" min="0" step="1">
      <button class="mini" data-len="0,0">全部</button>
      <button class="mini" data-len="0,20">短诗 ≤20</button>
      <button class="mini" data-len="21,40">21–40</button>
      <button class="mini" data-len="41,80">41–80</button>
      <button class="mini" data-len="81,9999">长诗 &gt;80</button>
    </span>
    <span class="sub" id="cnt"></span>
  </div>
  <table><thead><tr><th>集子</th><th>标题</th><th>作者</th><th>字数</th><th>异常</th><th>正文（首个异常处附近）</th></tr></thead><tbody id="tb"></tbody></table>
</div>
<script>
const D = ${JSON.stringify(payload)};
const CAT = D.cats;
document.getElementById('sub').textContent = '扫描 ' + D.total.toLocaleString() + ' 首（已扣除含 □ 缺字、被新设置跳过的 ' + D.skippedMissing.toLocaleString() + ' 首） · ' + new Date(D.at).toLocaleString('zh-CN') + ' · 规则：先按设置「清理括号」去掉成对的（）/() 及其内容，再判汉字与常用标点（，。、！？；：…—“”‘’「」『』·～）之外的字符';
const pct = (a, b) => (b ? (a / b * 100).toFixed(2) + '%' : '0%');
document.getElementById('cards').innerHTML = [
  ['作品总数', D.total.toLocaleString()],
  ['含异常字符', D.dirty.toLocaleString(), pct(D.dirty, D.total)],
  ['异常字符数', D.dirtyChars.toLocaleString(), '占正文 ' + pct(D.dirtyChars, D.totalChars)],
  ['括号清理生效', D.rescued.toLocaleString(), '去掉括号内容，其中跨行 ' + D.crossLine.toLocaleString() + ' 首'],
  ['缺字已跳过', D.skippedMissing.toLocaleString(), '含 □'],
  ['已在黑名单', D.blockedDirty.toLocaleString(), '不再随机到'],
  ['集子', D.colls.length],
].map(([k, v, s]) => '<div class="card"><b>' + v + '</b><span>' + k + (s ? ' · ' + s : '') + '</span></div>').join('');
const catMax = Math.max(...Object.values(D.catCount), 1);
document.getElementById('cats').innerHTML = Object.entries(D.catCount).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
  '<div class="bar"><span class="nm">' + (CAT[k] || k) + '</span><span class="tr"><span class="fl" style="width:' + (v / catMax * 100) + '%"></span></span><span class="vv">' + v.toLocaleString() + '</span></div>').join('');
document.getElementById('chars').innerHTML = D.topChars.map(c =>
  '<span class="chip" data-ch="' + c.ch.replace(/"/g, '&quot;') + '">' + esc(c.ch) + '<b>' + c.n.toLocaleString() + '</b></span>').join('');
const collRows = D.colls.slice(0, 14);
const cMax = Math.max(...collRows.map(c => c.dirty / c.total), 0.0001);
document.getElementById('colls').innerHTML = collRows.map(c =>
  '<div class="bar"><span class="nm" title="' + esc(c.k) + '">' + esc(c.k) + '</span><span class="tr"><span class="fl" style="width:' + (c.dirty / c.total / cMax * 100).toFixed(1) + '%"></span></span><span class="vv">' + pct(c.dirty, c.total) + ' · ' + c.dirty + '/' + c.total + '</span></div>').join('');
const catSel = document.getElementById('cat');
Object.entries(CAT).forEach(([k, v]) => catSel.insertAdjacentHTML('beforeend', '<option value="' + k + '">' + v + '</option>'));
const collSel = document.getElementById('coll');
D.colls.forEach(c => collSel.insertAdjacentHTML('beforeend', '<option value="' + esc(c.k) + '">' + esc(c.k) + ' (' + c.dirty + ')</option>'));
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function hl(text) {
  let out = '';
  for (const ch of text) {
    out += (${'classifyInline'}(ch) ? '<mark>' + esc(ch) + '</mark>' : esc(ch));
  }
  return out;
}
function classifyInline(ch) {
  const c = (function () {
    if (/[\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF]/.test(ch)) return null;
    if ('，。、！？；：…—“”‘’「」『』·～'.includes(ch)) return null;
    return 'x';
  })();
  return !!c;
}
let filt = { q: '', cat: '', coll: '', ch: '', lenMin: null, lenMax: null };
const LIMIT = 2000;
let shown = 0;
function render() {
  const list = D.rows.filter(r =>
    (!filt.cat || r.cats.includes(filt.cat)) &&
    (!filt.coll || r.coll === filt.coll) &&
    (!filt.ch || r.ch.some(x => x[0] === filt.ch)) &&
    (filt.lenMin === null || r.len >= filt.lenMin) &&
    (filt.lenMax === null || r.len <= filt.lenMax) &&
    (!filt.q || (r.t + r.a + r.coll + r.id + r.text).includes(filt.q)));
  document.getElementById('cnt').textContent = '命中 ' + list.length.toLocaleString() + ' 首' + (list.length > LIMIT ? '（仅显示前 ' + LIMIT + ' 条）' : '');
  document.getElementById('tb').innerHTML = list.slice(0, LIMIT).map(r =>
    '<tr><td>' + esc(r.coll) + '</td><td>' + esc(r.t) + '<div class="id">' + r.id + (r.bl ? ' · 黑名单' : '') + '</div></td><td>' + esc(r.a || '') + '</td><td class="num">' + r.len + '</td><td>' +
    r.ch.map(([c, n]) => '<span class="chip" data-ch="' + esc(c) + '" style="cursor:pointer">' + esc(c) + '<b>' + n + '</b></span>').join(' ') + '</td><td class="tx">' + hl(r.text) + '</td></tr>'
  ).join('');
  document.querySelectorAll('.chip[data-ch]').forEach(el => el.onclick = () => {
    const ch = el.dataset.ch;
    filt.ch = filt.ch === ch ? '' : ch;
    document.querySelectorAll('.chip[data-ch]').forEach(x => x.classList.toggle('on', x.dataset.ch === filt.ch));
    render();
  });
}
document.getElementById('q').oninput = e => { filt.q = e.target.value.trim(); render(); };
catSel.onchange = e => { filt.cat = e.target.value; render(); };
collSel.onchange = e => { filt.coll = e.target.value; render(); };
const lenMinEl = document.getElementById('lenMin');
const lenMaxEl = document.getElementById('lenMax');
lenMinEl.placeholder = '最短 ' + D.lenMin;
lenMaxEl.placeholder = '最长 ' + D.lenMax;
const readLen = () => {
  const a = lenMinEl.value.trim(), b = lenMaxEl.value.trim();
  filt.lenMin = a === '' ? null : Math.max(0, parseInt(a, 10) || 0);
  filt.lenMax = b === '' ? null : Math.max(0, parseInt(b, 10) || 0);
  render();
};
lenMinEl.oninput = readLen;
lenMaxEl.oninput = readLen;
document.querySelectorAll('.mini[data-len]').forEach(btn => btn.onclick = () => {
  const [a, b] = btn.dataset.len.split(',');
  lenMinEl.value = a === '0' && b === '0' ? '' : a;
  lenMaxEl.value = a === '0' && b === '0' ? '' : b;
  readLen();
});
render();
</script></body></html>`;

fs.mkdirSync('analysis', { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
fs.writeFileSync('analysis/quality-report.v4.json', JSON.stringify(payload), 'utf8');
console.log(`作品 ${total}，含异常 ${dirty}（${(dirty / total * 100).toFixed(2)}%），异常字符 ${dirtyChars}，页面 ${Math.round(html.length / 1024)} KB`);
console.log('类别', JSON.stringify(catCount));
console.log('前 12 字符', topChars.slice(0, 12).map(c => c.ch + c.n).join(' '));
