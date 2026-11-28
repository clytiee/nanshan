#!/usr/bin/env node
// 生成手工分阕页面：每个词牌附一首与主模板一致的样本，点行间隙标分阕，导出 TSV
// 样本来源：精选集 + 全部作者池（不读全唐诗/全宋词）
// 用法：node scripts/build-tune-stanzas-page.mjs
import fs from 'node:fs';

const INDEX = JSON.parse(fs.readFileSync('extension/data/index.json', 'utf8'));
const SRC_POOLS = INDEX.pools.map(p => p.key).filter(k => k !== 'tang' && k !== 'songci');
const PATTERNS = JSON.parse(fs.readFileSync('extension/data/tune-patterns.json', 'utf8'));
const OUT = 'scripts/tune-stanzas.html';
const LIMIT = 200;

const cleanLen = s => s.replace(/[，。；：？！、…·—""''《》（）]/g, '').length;
const endOf = s => (/[。！？]$/.test(s) ? 'S' : /[，、；：]$/.test(s) ? 'C' : 'S');
const sigOf = it => it.lines.map(l => cleanLen(l) + endOf(l)).join('/');

function readPool(key) {
  const dir = `extension/data/${key}`;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

const seenId = new Set();
const items = [];
for (const key of SRC_POOLS) {
  for (const it of readPool(key)) {
    if (seenId.has(it.id)) continue;
    seenId.add(it.id);
    items.push({ ...it, _pool: key });
  }
}

// 名家顺序：样本挑人时优先给这几位，方便对照熟悉的词
const FAMOUS = [
  '苏轼', '辛弃疾', '欧阳修', '李清照', '柳永', '周邦彦', '姜夔', '晏殊', '晏几道',
  '范仲淹', '岳飞', '文天祥', '蒋捷', '李煜', '冯延巳', '李璟', '王维', '温庭筠',
  '岑参', '高适', '韦庄', '薛涛', '陶渊明', '曹操', '曹丕', '曹植', '谢道韫', '吴文英',
];
const famousRank = new Map(FAMOUS.map((n, i) => [n, i]));

const PUNCT = /[，。；：？！、…·—""''《》（）]/;
/** 按词谱每行字数重切，但切点只落在标点之后：字数只作目标，模板差异可忽略 */
function refit(lines, rows) {
  const text = lines.join('');
  const out = [];
  let i = 0;
  for (const n of rows) {
    if (i >= text.length) break;
    const need = parseInt(n, 10);
    let cnt = 0;
    let j = i;
    let cut = -1;
    while (j < text.length) {
      if (!PUNCT.test(text[j])) { cnt++; j++; continue; }
      // 吃掉连续的标点，标点后即为候选切点
      let k = j;
      while (k < text.length && PUNCT.test(text[k])) k++;
      if (cnt >= need) { cut = k; break; }
      j = k;
    }
    if (cut === -1) cut = text.length;
    out.push(text.slice(i, cut));
    i = cut;
  }
  if (i < text.length) out[out.length - 1] += text.slice(i);
  return out;
}

// 每个词牌收集候选样本
// 数据里「别名・正名」这种写法（如「江神子・江城子」「酹江月・念奴娇」）按正名归并，避免名篇被藏到别的词牌下
const normTune = name => {
  const parts = String(name).split(/[・·]/).map(s => s.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(name);
};
const byTune = new Map();
for (const it of items) {
  if (!it.rhythmic || it.rhythmic === '失调名') continue;
  const key = normTune(it.rhythmic);
  if (!byTune.has(key)) byTune.set(key, []);
  byTune.get(key).push(it);
}

const tunes = [];
for (const [tune, def] of Object.entries(PATTERNS.tunes)) {
  const list = byTune.get(tune) || [];
  if (def.samples < 2) continue;
  const main = def.patterns[0].p;
  const rows = main.split('/');
  const chars = rows.reduce((a, s) => a + parseInt(s, 10), 0);

  // 只要求总字数与主模板接近（允许异文差 1 字）；分行不一致的按词谱重切，仍可用
  const sumClean = it => it.lines.reduce((a, l) => a + cleanLen(l), 0);
  // 样本排序：精选集（三百首一类名篇）优先，其次作者池；池内再按名家顺序
  const rankOf = it => (it._pool === 'core' ? 0 : 1000)
    + (famousRank.has(it.author) ? famousRank.get(it.author) : 99);

  const scored = list
    .map(it => ({ it, exact: sigOf(it) === main, sameRows: it.lines.length === rows.length, diff: Math.abs(sumClean(it) - chars) }))
    .filter(x => x.diff <= 1)
    .sort((a, b) => {
      // 作者池优先、池内按名家顺序；同一作者有精选集版本时用精选那份（通常是名篇）
      if (a.it.author === b.it.author) {
        const pa = a.it._pool === 'core' ? 0 : 1;
        const pb = b.it._pool === 'core' ? 0 : 1;
        if (pa !== pb) return pa - pb;
      } else if (rankOf(a.it) !== rankOf(b.it)) {
        return rankOf(a.it) - rankOf(b.it);
      }
      return (a.diff - b.diff)
        || (Number(b.sameRows) - Number(a.sameRows))
        || (Number(b.exact) - Number(a.exact))
        || (a.it.title.length - b.it.title.length);
    });
  if (!scored.length) continue;

  // 每个词牌留几首可切换的样本；同一作者最多 2 首，保证样本分散
  const variants = [];
  const seenKey = new Set();
  const perAuthor = new Map();
  for (const s of scored) {
    const key = s.it.title + '|' + (s.it.author || '') + '|' + (s.it.lines[0] || '');
    if (seenKey.has(key)) continue;
    const authorName = s.it.author || '';
    if ((perAuthor.get(authorName) || 0) >= 5) continue;
    seenKey.add(key);
    perAuthor.set(authorName, (perAuthor.get(authorName) || 0) + 1);
    // 一律按词谱对齐，但切点只落在标点后，字数差可忽略
    const reshaped = s.sameRows ? null : refit(s.it.lines, rows);
    variants.push({
      title: s.it.title,
      author: s.it.author,
      dynasty: s.it.dynasty,
      exact: s.exact,
      lines: reshaped || s.it.lines,
      refit: Boolean(reshaped),
      diff: s.diff,
      noSplit: false,
    });
    if (variants.length >= 10) break;
  }

  tunes.push({
    tune,
    samples: def.samples,
    rows: rows.length,
    rowChars: rows.map(r => parseInt(r, 10)),
    rowEnds: rows.map(r => (/C$/.test(r) ? 'C' : 'S')),
    chars,
    ratio: Math.round(def.patterns[0].n / def.samples * 100),
    stanzaLines: def.stanzaLines,
    variants,
  });
}
tunes.sort((a, b) => b.samples - a.samples);
const list = tunes.slice(0, LIMIT);

const DATA = JSON.stringify(list).replace(/</g, '\\u003c');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>词牌断行分阕标注</title>
<style>
  :root { --ink:#2b2620; --soft:#6f6659; --line:#d9cfc0; --bg:#f7f3ea; --card:#fffdf8; --accent:#8a5a2b; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink);
    font-family:"Songti SC","STSong","Noto Serif SC","SimSun",serif; }
  .top { position:sticky; top:0; z-index:3; background:rgba(247,243,234,.94);
    backdrop-filter:blur(6px); border-bottom:1px solid var(--line); padding:14px 20px; display:flex; gap:14px; align-items:center; flex-wrap:wrap; }
  .top h1 { font-size:17px; margin:0 8px 0 0; font-weight:600; letter-spacing:.06em; }
  .top .stat { font-size:12.5px; color:var(--soft); }
  .top input[type=search] { font:inherit; font-size:13px; padding:6px 10px; border:1px solid var(--line); border-radius:7px;
    background:#fff; width:190px; }
  .btn { font:inherit; font-size:13px; padding:6px 12px; border:1px solid var(--line); border-radius:7px;
    background:#fff; color:var(--ink); cursor:pointer; }
  .btn:hover { border-color:var(--accent); color:var(--accent); }
  .btn.primary { background:var(--accent); color:#fff; border-color:var(--accent); }
  .btn.fs-btn { min-width:38px; padding:6px 8px; font-size:13px; letter-spacing:.02em; }
  .btn:disabled { opacity:.4; cursor:default; }
  .btn.on { color:var(--accent); border-color:var(--accent); background:#f6efe2; }
  .wrap { max-width:1080px; margin:0 auto; padding:18px 20px 80px; display:flex; flex-direction:column; gap:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px 18px;
    display:grid; grid-template-columns: 200px 1fr; gap:16px; }
  .meta { border-right:1px dashed var(--line); padding-right:14px; }
  .tune { font-size:19px; letter-spacing:.08em; margin:0; font-weight:600; }
  .tuneline { display:flex; align-items:center; gap:8px; margin-bottom:6px; }
  .tuneline .swap { flex:0 0 auto; width:24px; height:24px; padding:0; border:1px solid var(--line);
    border-radius:6px; background:#fff; color:var(--soft); font-size:14px; line-height:1; cursor:pointer; }
  .tuneline .swap:hover { color:var(--accent); border-color:var(--accent); }
  .tuneline .doubt { flex:0 0 auto; margin-left:auto; border:1px dashed var(--line); background:#fff;
    color:#a89d8c; font-size:11px; line-height:1.6; border-radius:6px; padding:1px 7px; cursor:pointer; }
  .tuneline .doubt:hover { color:#a77312; border-color:#d09b3a; }
  .tuneline .doubt.on { border:1px solid #d09b3a; color:#a77312; background:#fbf2df; }
  .meta .pick { width:100%; box-sizing:border-box; font-size:12px; padding:3px 6px;
    border:1px solid var(--line); border-radius:6px; background:#fff; color:var(--ink); }
  .meta .pick::placeholder { color:#b6ac9b; }
  .pickwrap { position:relative; margin-top:8px; }
  .pickpanel { position:absolute; left:0; right:0; top:calc(100% + 2px); z-index:4; display:none;
    max-height:220px; overflow:auto; background:#fff; border:1px solid var(--line); border-radius:8px;
    box-shadow:0 6px 16px rgba(60,45,25,.12); }
  .pickpanel .it { padding:4px 8px; font-size:12px; cursor:pointer; color:var(--ink); white-space:nowrap;
    overflow:hidden; text-overflow:ellipsis; }
  .pickpanel .it:hover { background:#f7efe1; }
  .pickpanel .it.cur { background:#fbf2df; color:#a77312; }
  .meta .brk { margin-top:10px; display:flex; gap:8px; }
  .meta .brk button { font-size:11.5px; border:1px dashed var(--line); background:#fff; color:#a89d8c;
    border-radius:6px; padding:1px 8px; cursor:pointer; }
  .meta .brk button.on { border:1px solid var(--accent); color:var(--accent); background:#fbf2df; }
  .meta .brk button:hover { color:var(--accent); border-color:var(--accent); }
  .card.doubted { border-left:3px solid #d09b3a; }
  .meta .sub { font-size:12px; color:var(--soft); line-height:1.9; }
  .shape { margin-top:8px; font-size:12px; color:var(--accent); }
  .poem { padding-left:4px; overflow-x:auto; min-width:0; }
  .poem { padding-left:4px; }
  .phead { font-size:13px; color:var(--soft); margin-bottom:8px; }
  .phead b { color:var(--ink); font-weight:600; }
  .phead .bad { color:#b4462f; }
  .phead .soft { color:#8f8676; font-size:12px; }
  .row { position:relative; display:flex; align-items:baseline; padding:2px 0; }
  .row .no { width:36px; text-align:right; font-size:11px; color:#b6ac9b; flex:0 0 auto; margin-right:10px; }
  .row .txt { font-size:var(--poem-fs, 16px); font-weight:var(--poem-weight, 400); line-height:1.9;
    white-space:nowrap; }
  .row .txt.comma { color:#4a4238; }
  .row .rc { flex:0 0 auto; margin-left:8px; font-size:11px; color:#b6ac9b; letter-spacing:.02em; }
  .row .rc.bad { color:#b4462f; }
  .hotcomma {
    font-size:var(--poem-fs, 16px); font-weight:var(--poem-weight, 400); line-height:1.9;
    position:relative; cursor:pointer; border-radius:3px; padding:0 2px; margin:0 -2px;
    color:#4a4238; transition:color .12s, background .12s;
  }
  .hotcomma:hover, .hotcomma.on { color:var(--accent); background:#f7efe1; }
  .hotcomma.on { box-shadow:inset 0 -1px 0 var(--accent); }
  .hotcomma::after {
    content:attr(data-tip); position:absolute; left:50%; top:1.35em; transform:translateX(-50%);
    font-size:10.5px; line-height:1.6; color:var(--accent); background:#fffdf8;
    border:1px solid var(--line); border-radius:4px; padding:0 5px; white-space:nowrap;
    opacity:0; pointer-events:none; transition:opacity .12s; z-index:2;
  }
  .hotcomma:hover::after { opacity:1; }
  .row .mark { flex:0 0 auto; border:0; background:none; cursor:pointer; margin-left:8px;
    font-size:11.5px; color:#a89d8c; padding:1px 5px; border-radius:5px;
    border-bottom:1px dashed transparent; }
  .row:hover .mark { color:var(--accent); border-bottom-color:color-mix(in srgb, var(--accent) 50%, transparent); }
  .row .mark:hover { background:#f0e8d9; }
  .row .mark.on { color:var(--accent); background:#f4ead9; }
  .split { display:flex; align-items:center; gap:8px; margin:6px 0 6px 20px; }
  .split .line { flex:1; height:1px; background:var(--accent); opacity:.55; }
  .split span { font-size:11.5px; color:var(--accent); letter-spacing:.1em; }
  .split button { border:1px solid var(--line); background:#fff; font-size:11px; border-radius:5px;
    color:var(--soft); cursor:pointer; padding:1px 6px; }
  .split.guess .line { flex:1; height:0; background:none; border-top:1px dashed var(--accent); opacity:.35; }
  .split.guess span { color:#a89d8c; opacity:.9; }
  .split.guess .ok { color:var(--accent); border-color:color-mix(in srgb, var(--accent) 40%, transparent); }
  .split.guess .ok:hover { background:#f6efe2; }
  .foot { position:fixed; left:0; right:0; bottom:0; background:rgba(255,253,248,.96);
    border-top:1px solid var(--line); padding:10px 20px; display:flex; gap:12px; align-items:center; z-index:4; }
  .foot .hint { font-size:12px; color:var(--soft); }
  dialog { border:1px solid var(--line); border-radius:12px; padding:0; width:min(720px,92vw); }
  dialog::backdrop { background:rgba(30,24,16,.35); }
  dialog .dhead { padding:12px 16px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; font-size:14px; }
  dialog textarea { width:100%; height:46vh; border:0; padding:14px 16px; font-family:ui-monospace,Consolas,monospace;
    font-size:12.5px; line-height:1.7; resize:none; background:#fff; }
  dialog .dfoot { padding:10px 16px; border-top:1px solid var(--line); display:flex; gap:10px; justify-content:flex-end; }
  .done { color:#4f7a46; }
  .jump { position:fixed; right:16px; bottom:72px; display:flex; flex-direction:column; gap:8px; z-index:5; }
  .jump button { width:38px; height:38px; border-radius:50%; border:1px solid var(--line);
    background:rgba(255,253,248,.95); color:var(--soft); font-size:16px; line-height:1; cursor:pointer;
    box-shadow:0 2px 8px rgba(60,45,25,.08); }
  .jump button:hover { color:var(--accent); border-color:var(--accent); }
</style>
</head>
<body>
<div class="top">
  <h1>词牌断行分阕标注</h1>
  <span class="stat" id="stat"></span>
  <input id="q" type="search" placeholder="搜词牌…">
  <button class="btn" id="onlyEmpty">只看未标</button>
  <button class="btn" id="onlyDone">只看已标</button>
  <button class="btn" id="onlyDoubt">只看疑难</button>
  <button class="btn" id="tplView" title="按词牌模板的行显示：每行字数固定，逗号后不再接续">按模板行</button>
  <button class="btn fs-btn" id="fsDown" title="正文字号缩小">A−</button>
  <button class="btn fs-btn" id="fsUp" title="正文字号放大">A+</button>
  <button class="btn fs-btn" id="boldBtn" title="正文加粗" style="font-weight:700">B</button>
  <button class="btn" id="attach" title="绑定后每次标注都会直接写进这个文件">绑定保存文件</button>
  <button class="btn" id="dl" title="下载到浏览器下载目录，随后可拷进 scripts/">保存到下载目录</button>
  <span class="stat" id="saveState"></span>
  <button class="btn" id="reset">清空重来</button>
</div>
<div class="wrap" id="list"></div>
<div class="jump">
  <button id="jumpUp" title="跳到上一首未分阕的词">↑</button>
  <button id="jumpDown" title="跳到下一首未分阕的词">↓</button>
</div>
<div class="foot">
  <span class="hint">点每行右侧「分阕」在行后切开；一个词牌可切多处（三阕、四阕照切）。填写进度自动存本地。</span>
  <span style="margin-left:auto"></span>
  <button class="btn primary" id="export">导出 TSV</button>
</div>

<dialog id="dlg">
  <div class="dhead"><b>TSV（复制后粘进 scripts/tune-stanzas.tsv，只保留有值的行也行）</b><button class="btn" id="dclose">关闭</button></div>
  <textarea id="out" readonly></textarea>
  <div class="dfoot">
    <span class="hint" id="dcopy-hint"></span>
    <button class="btn" id="dcopy">复制</button>
    <button class="btn" id="ddownload">下载 .tsv</button>
  </div>
</dialog>

<script>
const DATA = ${DATA};
const KEY = 'tune-stanzas-v1';
const DKEY = 'tune-doubt-v1';
const BKKEY = 'tune-breaks-v1';
let splitMap = JSON.parse(localStorage.getItem(KEY) || '{}');
let doubtMap = JSON.parse(localStorage.getItem(DKEY) || '{}');
/** 手动换行：某个词牌在第 i 行之后强制断开（点该行末尾的逗号切换），按词牌记 */
let breakMap = JSON.parse(localStorage.getItem(BKKEY) || '{}');
/** 每张卡片是否处于"换行编辑"态，仅内存 */
const editMap = {};
const isBroken = (t, i) => (breakMap[t] || []).includes(i);
const toggleBreak = (t, i) => {
  const cur = breakMap[t] || [];
  breakMap[t] = cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i].sort((a, b) => a - b);
  if (!breakMap[t].length) delete breakMap[t];
  save(); render();
};
const $ = s => document.querySelector(s);

/* ---------- 自动保存：localStorage 兜底 + 可选绑定一个 tsv 文件实时写盘 ---------- */
let fileHandle = null;
let saving = Promise.resolve();
const stamp = () => new Date().toTimeString().slice(0, 8);
function setState(text, bad) {
  const el = $('#saveState');
  el.textContent = text;
  el.style.color = bad ? '#b4462f' : '#4f7a46';
}
function tsvText() {
  const rows = ['# 词牌\\t各阕行数（按模板行，不含标点，如 4,4）\\t模板行数\\t样本数\\t疑难\\t手动换行（在这些短行之后断开）'];
  for (const d of DATA) {
    const parts = shapeOf(d);
    const lines = blocksOf(d).length;
    const brk = (breakMap[d.tune] || []).map(i => i + 1).join(',');
    rows.push([d.tune, (splitMap[d.tune] || []).length ? parts.join(',') : '', lines, d.samples, doubtMap[d.tune] ? '1' : '', brk].join('\\t'));
  }
  return rows.join('\\n') + '\\n';
}
async function flushFile() {
  if (!fileHandle) return;
  try {
    const w = await fileHandle.createWritable();
    await w.write(tsvText());
    await w.close();
  } catch (e) {
    setState('文件写入失败：' + (e.name || '未知'), true);
  }
}
// 串行化，避免连点时并发写同一个文件
function save() {
  localStorage.setItem(KEY, JSON.stringify(splitMap));
  localStorage.setItem(DKEY, JSON.stringify(doubtMap));
  localStorage.setItem(BKKEY, JSON.stringify(breakMap));
  updateStat();
  const hasFile = Boolean(fileHandle);
  setState('已自动保存 ' + stamp() + (hasFile ? '（含文件）' : '（浏览器缓存）'));
  saving = saving.then(flushFile).catch(() => {});
}

/* ---------- 句柄持久化：记在 IndexedDB，刷新后只需点一下确认，不必重选目录 ---------- */
const IDB_NAME = 'tune-stanzas-handle';
const IDB_STORE = 'handles';
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(IDB_STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbPut(v) {
  const db = await idbOpen();
  await new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(v, 'tsv');
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function idbGet() {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const rq = tx.objectStore(IDB_STORE).get('tsv');
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => rej(rq.error);
  });
}

let pendingHandle = null;
async function useHandle(h) {
  fileHandle = h;
  $('#attach').textContent = '已绑定：' + h.name;
  setState('已绑定文件，之后每次标注自动写入 ' + stamp());
  await flushFile();
}
async function restoreHandle() {
  try {
    const h = await idbGet();
    if (!h) return;
    const perm = await h.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') { await useHandle(h); return; }
    pendingHandle = h;
    $('#attach').textContent = '恢复上次文件（' + h.name + '）';
    setState('点「恢复上次文件」即可继续写入，不必重选目录');
  } catch (e) { /* 不支持也就不打扰 */ }
}

$('#attach').addEventListener('click', async () => {
  if (!window.showSaveFilePicker) {
    setState('此浏览器不支持直接写文件，请用「保存到下载目录」', true);
    return;
  }
  try {
    if (pendingHandle) {
      const perm = await pendingHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { setState('没有拿到文件写入权限', true); return; }
      const h = pendingHandle;
      pendingHandle = null;
      try { await idbPut(h); } catch (e) {}
      await useHandle(h);
      return;
    }
    const h = await window.showSaveFilePicker({ suggestedName: 'tune-stanzas.tsv', startIn: 'documents' });
    try { await idbPut(h); } catch (e) {}
    await useHandle(h);
  } catch (e) {
    const name = (e && e.name) || '未知';
    setState(name === 'AbortError' ? '绑定被取消（没选到文件或没确认覆盖）' : '绑定失败：' + name + ' ' + (e && e.message ? String(e.message).slice(0, 60) : ''), true);
  }
});

function downloadTsv() {
  const blob = new Blob([tsvText()], { type: 'text/tab-separated-values;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'tune-stanzas.tsv';
  a.click();
  URL.revokeObjectURL(a.href);
  setState('已下载 tune-stanzas.tsv 到下载目录 ' + stamp());
}
$('#dl').addEventListener('click', downloadTsv);
const cleanLen = s => s.replace(/[，。；：？！、…·—""''《》（）]/g, '').length;
/** 按模板每行字数硬切：每行取 n 个实字，越过紧跟的标点再断，标点归前一行 */
function cutByRows(text, rowChars) {
  const P = /[，。；：？！、…·—""''《》（）]/;
  const out = [];
  let i = 0;
  for (const n of rowChars) {
    if (i >= text.length) break;
    let count = 0;
    let j = i;
    while (j < text.length && count < n) {
      if (!P.test(text[j])) count++;
      j++;
    }
    while (j < text.length && P.test(text[j])) j++;
    out.push(text.slice(i, j));
    i = j;
  }
  if (i < text.length) {
    if (out.length) out[out.length - 1] += text.slice(i);
    else out.push(text.slice(i));
  }
  return out;
}
const TKEY = 'tune-template-view-v1';
let tplView = localStorage.getItem(TKEY) === '1';
const endOf = s => (/[。！？]$/.test(s) ? 'S' : (/[，、；：]$/.test(s) ? 'C' : 'S'));
const variantIndex = {};
const swapSeen = {};
function splitsOf(t) { return (splitMap[t] || []).slice().sort((a, b) => a - b); }
/** 模板行（块）：连续 C 结尾的短行合并为一行，人工断行处不合并。返回每块占用的短行范围 */
function blocksOf(d) {
  const ends = d.rowEnds || [];
  const brk = breakMap[d.tune] || [];
  const out = [];
  let from = 0;
  for (let i = 0; i < ends.length; i++) {
    const joinsNext = ends[i] === 'C' && i < ends.length - 1 && !brk.includes(i);
    if (joinsNext) continue;
    out.push({ from, to: i });
    from = i + 1;
  }
  if (from < ends.length) out.push({ from, to: ends.length - 1 });
  return out;
}
/** 各阕行数，按"模板行"（块）计；分阕点若落在块中间，就近吸附到块边界 */
function shapeOf(d) {
  const blocks = blocksOf(d);
  const cuts = splitsOf(d.tune);
  const at = cuts.map(c => {
    let best = 0;
    let bestD = Infinity;
    blocks.forEach((b, idx) => {
      const dist = Math.abs((b.to + 1) - c);
      if (dist < bestD) { bestD = dist; best = idx + 1; }
    });
    return best;
  }).filter(Boolean).sort((a, b) => a - b);
  const parts = []; let prev = 0;
  for (const c of at) { if (c > prev) { parts.push(c - prev); prev = c; } }
  parts.push(blocks.length - prev);
  return parts;
}
function updateStat() {
  const done = DATA.filter(d => (splitMap[d.tune] || []).length).length;
  const hard = DATA.filter(d => doubtMap[d.tune]).length;
  $('#stat').textContent = \`共 \${DATA.length} 个词牌，已标 \${done} 个\` + (hard ? \` · 疑难 \${hard} 个\` : '');
}

let onlyEmpty = false;
let onlyDone = false;
let onlyDoubt = false;
/* ---------- 正文字号 ---------- */
const FKEY = 'tune-font-v1';
let poemFont = Number(localStorage.getItem(FKEY)) || 16;
function applyFont() {
  document.documentElement.style.setProperty('--poem-fs', poemFont + 'px');
  $('#fsDown').disabled = poemFont <= 12;
  $('#fsUp').disabled = poemFont >= 26;
}
$('#fsUp').addEventListener('click', () => {
  poemFont = Math.min(26, poemFont + 1);
  localStorage.setItem(FKEY, poemFont);
  applyFont();
});
$('#fsDown').addEventListener('click', () => {
  poemFont = Math.max(12, poemFont - 1);
  localStorage.setItem(FKEY, poemFont);
  applyFont();
});

/* ---------- 正文加粗 ---------- */
const BKEY = 'tune-bold-v1';
let poemBold = localStorage.getItem(BKEY) === '1';
function applyBold() {
  document.documentElement.style.setProperty('--poem-weight', poemBold ? '600' : '400');
  $('#boldBtn').classList.toggle('on', poemBold);
}
$('#boldBtn').addEventListener('click', () => {
  poemBold = !poemBold;
  localStorage.setItem(BKEY, poemBold ? '1' : '0');
  applyBold();
});
function render() {
  const y = window.scrollY;
  const q = $('#q').value.trim();
  const box = $('#list');
  box.textContent = '';
  let shown = 0;
  for (const d of DATA) {
    if (q && !d.tune.includes(q)) continue;
    if (onlyEmpty && ((splitMap[d.tune] || []).length || doubtMap[d.tune])) continue;
    if (onlyDone && !(splitMap[d.tune] || []).length) continue;
    if (onlyDoubt && !doubtMap[d.tune]) continue;
    shown++;
    box.appendChild(card(d));
  }
  if (!shown) {
    const p = document.createElement('p');
    p.style.color = '#6f6659';
    p.textContent = q ? '没有匹配的词牌' : '都标完了，点「导出 TSV」';
    box.appendChild(p);
  }
  window.scrollTo(0, y);
}

function card(d) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.tune = d.tune;
  const n = Math.max(1, d.variants.length);
  const vi = (variantIndex[d.tune] ?? 0) % n;
  const v = d.variants[vi];
  // 模板视图：按词牌每行字数硬切（忽略标点），行号即模板行号，行尾标出该行字数
  const tplRows = tplView ? cutByRows(v.lines.join(''), d.rowChars || []) : null;
  // 模板视图行数补齐到模板行数，保证行号与模板一一对应
  if (tplRows && d.rowChars) {
    while (tplRows.length < d.rowChars.length) tplRows.push('');
  }
  const rows = (tplRows || v.lines).map(l => ({ t: l, n: cleanLen(l), e: endOf(l) }));
  const editing = Boolean(editMap[d.tune]);
  // 两种视图都能分阕：分阕点始终落在短行边界，模板视图只点块尾，不拆块内标点
  const canMark = !v.noSplit && !editing;
  // 当前样本按"句"合并后的可见块数（模板视图左边显示这个行数）
  let blocks = 0;
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].t) continue;
    blocks++;
    while (i < rows.length - 1 && rows[i].e === 'C' && !isBroken(d.tune, i)) i++;
  }

  const meta = document.createElement('div');
  meta.className = 'meta';
  const shape = shapeOf(d);
  const done = (splitMap[d.tune] || []).length > 0;
  const doubted = Boolean(doubtMap[d.tune]);
  if (doubted) el.classList.add('doubted');
  meta.innerHTML = \`<div class="tuneline"><h2 class="tune">\${d.tune}</h2>\` +
    (d.variants.length > 1 ? '<button class="swap" title="换一首同词牌">⟳</button>' : '') +
    \`<button class="doubt\${doubted ? ' on' : ''}" title="这首拿不准，标为疑难，回头复核">\${doubted ? '已疑难' : '疑难'}</button>\` +
    \`</div><div class="sub">样本 \${d.samples} 首 · 主模板 \${d.ratio}%<br>\${tplView ? blocks + ' 行（模板 ' + d.rows + ' 短行）' : d.rows + ' 行'} / \${d.chars} 字\` +
    (d.variants.length > 1 ? \`<br>此例 \${vi + 1}/\${d.variants.length}\` : '') + \`</div>\` +
    \`<div class="shape\${done ? ' done' : ''}">\${done ? '已标：' + shape.join(' + ') : '未标分阕'}</div>\` +
    \`<div class="brk"><button class="b1\${editing ? ' on' : ''}" title="点行末的逗号，决定这里断不断行">\${editing ? '完成换行' : '换行'}</button><button class="b2" title="清除这个词牌的所有手动换行">还原</button></div>\`;
  const brkBtn = meta.querySelector('.b1');
  if (brkBtn) brkBtn.onclick = () => { editMap[d.tune] = !editMap[d.tune]; render(); };
  const rstBtn = meta.querySelector('.b2');
  if (rstBtn) rstBtn.onclick = () => {
    if (!breakMap[d.tune] && !editMap[d.tune]) return;
    delete breakMap[d.tune];
    editMap[d.tune] = false;
    save(); render();
  };
  const doubtBtn = meta.querySelector('.doubt');
  if (doubtBtn) doubtBtn.onclick = () => {
    if (doubtMap[d.tune]) delete doubtMap[d.tune]; else doubtMap[d.tune] = 1;
    save(); render();
  };

  // 词牌下的样本下拉：点开列出全部样本，可输入作者或句子筛选；离开后恢复显示当前样本
  if (d.variants.length > 1) {
    const wrap = document.createElement('div');
    wrap.className = 'pickwrap';
    const pick = document.createElement('input');
    pick.className = 'pick';
    pick.type = 'text';
    pick.autocomplete = 'off';
    const labelOf = i => (i + 1) + '. ' + (d.variants[i].author || '') + '｜' +
      String(d.variants[i].lines[0] || '').replace(/[，。、；：]$/, '');
    const reset = () => { pick.value = labelOf(vi); pick.title = '点开可选其它样本，输入关键字可筛选'; };
    reset();
    const panel = document.createElement('div');
    panel.className = 'pickpanel';
    const fill = q => {
      panel.textContent = '';
      d.variants.forEach((vv, i) => {
        const label = labelOf(i);
        if (q && !label.includes(q)) return;
        const it = document.createElement('div');
        it.className = 'it' + (i === vi ? ' cur' : '');
        it.textContent = label;
        it.onmousedown = e => e.preventDefault();
        it.onclick = () => { variantIndex[d.tune] = i; panel.style.display = 'none'; render(); };
        panel.appendChild(it);
      });
      if (!panel.childElementCount) {
        const e = document.createElement('div');
        e.className = 'it';
        e.style.color = '#b6ac9b';
        e.textContent = '没有匹配的样本';
        panel.appendChild(e);
      }
    };
    pick.onfocus = () => { pick.value = ''; pick.placeholder = '输入作者或句子筛选'; fill(''); panel.style.display = 'block'; };
    pick.oninput = () => { pick.placeholder = '输入作者或句子筛选'; fill(pick.value.trim()); panel.style.display = 'block'; };
    pick.onblur = () => { setTimeout(() => { panel.style.display = 'none'; reset(); }, 160); };
    wrap.append(pick, panel);
    meta.appendChild(wrap);
  }
  const swapBtn = meta.querySelector('.swap');
  if (swapBtn) swapBtn.onclick = () => {
    const n = d.variants.length;
    const seen = swapSeen[d.tune] || (swapSeen[d.tune] = new Set());
    seen.add(vi);
    if (seen.size >= n) seen.clear();
    const pool = [];
    for (let i = 0; i < n; i++) if (!seen.has(i)) pool.push(i);
    if (!pool.length) for (let i = 0; i < n; i++) pool.push(i);
    const next = pool[Math.floor(Math.random() * pool.length)];
    variantIndex[d.tune] = next;
    seen.add(next);
    render();
  };
  el.appendChild(meta);

  const poem = document.createElement('div');
  poem.className = 'poem';
  const head = document.createElement('div');
  head.className = 'phead';
  head.innerHTML = \`<b>\${v.title}</b>　\${v.author || ''}\${v.author ? '·' : ''}\${v.dynasty || ''}\` +
    (v.refit ? ' <span class="soft">（按词谱对齐，切点随标点）</span>' : '');
  poem.appendChild(head);

  const cuts = splitsOf(d.tune);
  const toggleCut = k => {
    const cur = splitsOf(d.tune);
    splitMap[d.tune] = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k];
    if (!splitMap[d.tune].length) delete splitMap[d.tune];
    save(); render();
  };

  // 没标过的词牌：按句数一半、落在最近的句号后，给一个虚线预分阕
  let guess = null;
  if (canMark && !(splitMap[d.tune] || []).length) {
    const half = rows.filter(r => r.e === 'S').length / 2;
    let bestDiff = Infinity;
    for (let i = 0; i < rows.length - 1; i++) {
      if (rows[i].e !== 'S') continue;
      const left = rows.slice(0, i + 1).filter(r => r.e === 'S').length;
      const diff = Math.abs(left - half);
      // 左右句数一样接近时取靠后的断点（上阕通常不少于下阕）
      if (diff <= bestDiff) { bestDiff = diff; guess = i + 1; }
    }
  }

  let blockNo = 0;
  for (let i = 0; i < rows.length; i++) {
    // 两种视图都按"句"合并显示；模板视图的行号取该句起始的模板行号
    let end = i;
    while (end < rows.length - 1 && rows[end].e === 'C' && !isBroken(d.tune, end)) end++;
    const row = document.createElement('div');
    row.className = 'row';
    const no = document.createElement('span');
    no.className = 'no';
    no.textContent = tplView
      ? String(++blockNo)
      : (end > i ? (i + 1) + '-' + (end + 1) : String(i + 1));
    row.appendChild(no);

    for (let k = i; k <= end; k++) {
      const part = rows[k].t;
      if (editing && rows[k].e === 'C' && part) {
        // 换行编辑：行末的逗号等可点，决定这一行之后断不断
        const brk = isBroken(d.tune, k);
        const headSpan = document.createElement('span');
        headSpan.className = 'txt';
        headSpan.textContent = part.slice(0, -1);
        const hot = document.createElement('span');
        hot.className = 'hotcomma' + (brk ? ' on' : '');
        hot.textContent = part.slice(-1);
        hot.dataset.tip = brk ? '取消换行' : '在此换行';
        hot.onclick = () => toggleBreak(d.tune, k);
        row.append(headSpan, hot);
      } else if (canMark && !tplView && k < end) {
        // 句中断点：逗号本身可点，悬停给提示
        const head = document.createElement('span');
        head.className = 'txt';
        head.textContent = part.slice(0, -1);
        const hot = document.createElement('span');
        const cut = cuts.includes(k + 1);
        hot.className = 'hotcomma' + (cut ? ' on' : '');
        hot.textContent = part.slice(-1);
        hot.dataset.tip = cut ? '取消分阕' : '分阕';
        hot.onclick = () => toggleCut(k + 1);
        row.append(head, hot);
      } else {
        const txt = document.createElement('span');
        txt.className = 'txt';
        txt.textContent = part;
        row.appendChild(txt);
      }
    }

    if (canMark && end < rows.length - 1) {
      const mk = document.createElement('button');
      const cut = cuts.includes(end + 1);
      mk.className = 'mark' + (cut ? ' on' : '');
      mk.textContent = cut ? '取消分阕' : '分阕';
      mk.onclick = () => toggleCut(end + 1);
      row.appendChild(mk);
    }
    if (tplView) {
      // 合并显示的整句：实际字数 / 这几行模板要求的总字数
      let got = 0;
      let want = 0;
      for (let k = i; k <= end; k++) {
        got += rows[k].n;
        want += (d.rowChars || [])[k] || 0;
      }
      const bad = want && got !== want;
      const rc = document.createElement('span');
      rc.className = 'rc' + (bad ? ' bad' : '');
      rc.textContent = bad ? got + '/' + want : String(got);
      row.appendChild(rc);
    }
    poem.appendChild(row);

    if (end < rows.length - 1 && cuts.includes(end + 1)) {
      const sp = document.createElement('div');
      sp.className = 'split';
      sp.innerHTML = '<div class="line"></div><span>分 阕</span><div class="line"></div>';
      poem.appendChild(sp);
    } else if (!tplView && end + 1 === guess) {
      const sp = document.createElement('div');
      sp.className = 'split guess';
      const html = '<div class="line"></div><span>预分阕</span><button class="ok" title="确认按此处分阕">确认</button><div class="line"></div>';
      sp.innerHTML = html;
      sp.querySelector('.ok').onclick = () => toggleCut(guess);
      poem.appendChild(sp);
    }
    i = end;
  }

  el.appendChild(poem);
  return el;
}

$('#q').addEventListener('input', render);

/* ---------- 浮动箭头：跳到上一首 / 下一首还没正式分阕的词 ---------- */
function jumpUnmarked(dir) {
  const cards = [...document.querySelectorAll('#list .card')];
  if (!cards.length) return;
  const marked = c => (splitMap[c.dataset.tune] || []).length > 0 || doubtMap[c.dataset.tune];
  let cur = cards.findIndex(c => c.getBoundingClientRect().bottom > 96);
  if (cur < 0) cur = cards.length - 1;
  for (let step = 1; step <= cards.length; step++) {
    const idx = (cur + dir * step + cards.length * 2) % cards.length;
    if (marked(cards[idx])) continue;
    const y = cards[idx].getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    cards[idx].animate?.([{ opacity: .55 }, { opacity: 1 }], { duration: 420 });
    return;
  }
  setState('没有未分阕的词了');
}
$('#jumpUp').addEventListener('click', () => jumpUnmarked(-1));
$('#jumpDown').addEventListener('click', () => jumpUnmarked(1));
/* 三个筛选互斥：只有一个生效 */
const FILTERS = [
  { id: '#onlyEmpty', label: '只看未标', get: () => onlyEmpty, set: v => { onlyEmpty = v; } },
  { id: '#onlyDone', label: '只看已标', get: () => onlyDone, set: v => { onlyDone = v; } },
  { id: '#onlyDoubt', label: '只看疑难', get: () => onlyDoubt, set: v => { onlyDoubt = v; } },
];
function applyFilter(active) {
  FILTERS.forEach(f => {
    const on = f === active && f.get();
    f.set(f === active ? f.get() : false);
    $(f.id).textContent = on ? '看全部' : f.label;
  });
  render();
}
FILTERS.forEach(f => $(f.id).addEventListener('click', () => {
  f.set(!f.get());
  applyFilter(f);
}));

/* 模板行视图：按词牌每行字数显示，行号即模板行号，行尾标字数 */
function syncTplBtn() { $('#tplView').textContent = tplView ? '按常规行' : '按模板行'; }
$('#tplView').addEventListener('click', () => {
  tplView = !tplView;
  localStorage.setItem(TKEY, tplView ? '1' : '0');
  syncTplBtn();
  render();
});
syncTplBtn();
$('#reset').addEventListener('click', () => {
  if (!confirm('清空所有标注（含疑难标记）？')) return;
  splitMap = {}; doubtMap = {}; save(); render();
});

$('#export').addEventListener('click', () => {
  $('#out').value = tsvText();
  $('#dcopy-hint').textContent = '';
  $('#dlg').showModal();
});
$('#dclose').addEventListener('click', () => $('#dlg').close());
$('#dcopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#out').value); $('#dcopy-hint').textContent = '已复制'; }
  catch { $('#out').select(); $('#dcopy-hint').textContent = '请手动 Ctrl+C'; }
});
$('#ddownload').addEventListener('click', () => { downloadTsv(); $('#dlg').close(); });

updateStat();
applyFont();
applyBold();
render();
restoreHandle();
{
  const n = Object.keys(splitMap).length;
  if (n) setState('已恢复上次标注的 ' + n + ' 个词牌');
  else setState('每次标注自动保存');
}
</script>
</body>
</html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log(`生成 ${OUT}，词牌 ${list.length} 个`);
console.log(list.slice(0, 8).map(d => `${d.tune} ${d.rows}行 样本${d.samples} 可切${d.variants.length}首`).join('\n'));
