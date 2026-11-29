#!/usr/bin/env node
// 生成手工分阕页面：每个词牌附一首与主模板一致的样本，点行间隙标分阕，导出 TSV
// 样本来源：精选集 + 全部作者池（不读全唐诗/全宋词）
// 用法：node scripts/build-tune-stanzas-page.mjs
import fs from 'node:fs';

const INDEX = JSON.parse(fs.readFileSync('extension/data/index.json', 'utf8'));
const SRC_POOLS = INDEX.pools.map(p => p.key).filter(k => k !== 'tang' && k !== 'songci');
const PATTERNS = JSON.parse(fs.readFileSync('extension/data/tune-patterns.json', 'utf8'));
const OUT = 'scripts/tune-stanzas.html';
const LIMIT = 5000;   // 词牌上限（实际取全部 1194 个），页面按批渲染长列表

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
    if ((perAuthor.get(authorName) || 0) >= 10) continue;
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
    if (variants.length >= 20) break;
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
    // 元数据里已经定下来的分阕与版式，页面默认就按它显示（页面本地标注只做覆盖）
    stanzas: Array.isArray(def.stanzas) && def.stanzas.length > 1 ? def.stanzas.slice()
      : (Array.isArray(def.layout?.stanzas) ? def.layout.stanzas.slice() : null),
    wordsPerLine: Array.isArray(def.wordsPerLine) && def.wordsPerLine.length ? def.wordsPerLine.slice() : null,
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
  .card { position:relative; overflow:hidden; background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px 18px;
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
  .tuneline .wpl { flex:0 0 auto; margin-left:6px; border:1px dashed var(--line); background:#fff;
    color:#a89d8c; font-size:11px; line-height:1.6; border-radius:6px; padding:1px 7px; cursor:pointer; }
  .tuneline .wpl:hover { color:var(--accent); border-color:color-mix(in srgb, var(--accent) 45%, transparent); }
  .tuneline .wpl.on { border:1px solid var(--accent); color:var(--accent); background:#f4ead9; }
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
  .phead .b1, .phead .b2, .phead .b3 { display:inline-block; margin-left:8px; vertical-align:baseline;
    font-size:11.5px; border:1px dashed var(--line); background:#fff; color:#a89d8c;
    border-radius:6px; padding:1px 8px; cursor:pointer; }
  .phead .b1.on { border:1px solid var(--accent); color:var(--accent); background:#fbf2df; }
  .phead .b1:hover, .phead .b2:hover, .phead .b3:hover { color:var(--accent); border-color:var(--accent); }
  .drawer { position:absolute; top:0; right:0; bottom:0; width:min(320px, 72%);
    background:var(--card); border-left:1px solid var(--line); border-radius:0 12px 12px 0;
    box-shadow:-10px 0 22px rgba(60,45,20,.12); padding:12px 12px 24px 8px; overflow-y:auto; z-index:6;
    transform:translateX(102%); transition:transform .22s ease; }
  .drawer.on { transform:translateX(0); }
  .drawer .dh { display:flex; align-items:baseline; justify-content:space-between; margin-bottom:6px; }
  .drawer .dh b { font-size:14px; color:var(--ink); }
  .drawer .dclose { border:none; background:none; font-size:17px; line-height:1; cursor:pointer; color:#9a907f; }
  .drawer .dclose:hover { color:var(--accent); }
  .drawer .dsub { font-size:11.5px; color:#a89d8c; margin-bottom:10px; }
  .drawer .drow { display:flex; align-items:baseline; padding:1px 0; font-size:13px; line-height:1.55; }
  .drawer .dno { min-width:18px; text-align:right; color:#b6ac9b; font-size:10px; flex:0 0 auto;
    margin-right:6px; white-space:nowrap; }
  .drawer .dnum { margin-left:auto; padding-left:8px; color:#c3b8a5; font-size:10.5px; flex:0 0 auto; }
  .card.doubted { border-left:3px solid #d09b3a; }
  .meta .sub { font-size:12px; color:var(--soft); line-height:1.9; }
  .shape { margin-top:8px; font-size:12px; color:var(--accent); }
  .shape .wplhint { color:#a08d78; font-size:11px; margin-left:8px; }
  .meta .sub .vtag { color:#8a6d3b; background:#fbf3e2; border:1px solid #e4d3b2;
    border-radius:4px; padding:0 4px; font-size:11px; }
  .poem { padding-left:4px; overflow-x:auto; min-width:0; }
  .poem { padding-left:4px; }
  .phead { font-size:13px; color:var(--soft); margin-bottom:8px; }
  .phead .pt { display:inline; position:relative; }
  .phead .rawd { position:absolute; right:-8px; top:-2px; width:6px; height:6px;
    border-radius:50%; background:#c0392b; }
  .phead .wpl { display:inline-block; margin-left:8px; vertical-align:baseline; border:1px dashed var(--line); background:#fff;
    color:#a89d8c; font-size:11px; line-height:1.6; border-radius:6px; padding:1px 7px; cursor:pointer; }
  .phead .wpl:hover { color:var(--accent); border-color:color-mix(in srgb, var(--accent) 45%, transparent); }
  .phead .wpl.on { border:1px solid var(--accent); color:var(--accent); background:#f4ead9; }
  .phead b { color:var(--ink); font-weight:600; }
  .phead .bad { color:#b4462f; }
  .phead .soft { color:#8f8676; font-size:12px; }
  .more { color:#8f8676; font-size:12px; text-align:center; padding:10px 0 24px; }
  .row { position:relative; display:flex; align-items:baseline; padding:2px 0; }
  .mergetag { display:inline-block; width:7px; height:7px; margin-left:5px;
    background:#c0392b; border-radius:2px; align-self:center; flex:0 0 auto; }
  .origsup { display:inline-block; font-size:8.5px; line-height:1; color:#1c3d6e;
    transform:translate(-2px,-0.55em); margin-right:1px;
    font-family:system-ui,sans-serif; user-select:none; }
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
  .hotcomma.fixed { cursor:default; }
  .hotcomma.fixed:hover { color:#4a4238; background:none; }
  .hotcomma.merged { cursor:pointer; box-shadow:inset 0 -1px 0 #b9ad97; }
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
  .row .merge { flex:0 0 auto; border:1px solid var(--line); background:#fff; cursor:pointer;
    margin-left:6px; font-size:11px; color:var(--soft); padding:1px 6px; border-radius:5px; }
  .row .merge:hover { color:var(--accent); border-color:color-mix(in srgb, var(--accent) 40%, transparent); }
  .row .merge.on { color:var(--accent); background:#f4ead9; border-color:color-mix(in srgb, var(--accent) 45%, transparent); }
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
  <button class="btn" id="onlyNoWpl">未确认断句</button>
  <button class="btn" id="tplView" title="按词牌模板的行显示：每行字数固定，逗号后不再接续">按模板行</button>
  <button class="btn fs-btn" id="fsDown" title="正文字号缩小">A−</button>
  <button class="btn fs-btn" id="fsUp" title="正文字号放大">A+</button>
  <button class="btn fs-btn" id="boldBtn" title="正文加粗" style="font-weight:700">B</button>
  <button class="btn" id="attach" title="请选仓库里的 scripts/tune-stanzas.tsv；绑定后每次标注都会直接写进这个文件">绑定保存文件</button>
  <button class="btn" id="dl" title="下载到浏览器下载目录，随后可拷进 scripts/">保存到下载目录</button>
  <span class="stat" id="saveState"></span>
</div>
<div class="wrap" id="list"></div>
<div class="jump">
  <button id="jumpUp" title="跳到上一首还没断句或还没分阕的词">↑</button>
  <button id="jumpDown" title="跳到下一首还没断句或还没分阕的词">↓</button>
</div>
<div class="foot">
  <span class="hint">点每行右侧「分阕」在行后切开；一个词牌可切多处（三阕、四阕照切）。填写进度自动存本地。</span>
  <span style="margin-left:auto"></span>
  <button class="btn primary" id="export">导出 TSV</button>
  <button class="btn" id="syncJson" title="以 TSV 为准全量覆盖：先把标注写入 tsv，再读回 tsv 写 json（断句/分阕有值写入、空值清空，最后重建 layout）">写入词牌数据</button>
  <button class="btn" id="reset" title="清空浏览器里的全部标注（含疑难标记），不影响已写入的文件">清空重来</button>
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
const MGKEY = 'tune-merges-v1';
const WPLKEY = 'tune-wpl-v1';
const INKEY = 'tune-inline-v1';
let splitMap = JSON.parse(localStorage.getItem(KEY) || '{}');
let doubtMap = JSON.parse(localStorage.getItem(DKEY) || '{}');
/** 手动换行：某个词牌在第 i 行之后强制断开（点该行末尾的逗号切换），按词牌记 */
let breakMap = JSON.parse(localStorage.getItem(BKKEY) || '{}');
/** 删除换行：某个词牌在第 i 行之后不换行（与下一行合并），是 breaks 的反向操作 */
let mergeMap = JSON.parse(localStorage.getItem(MGKEY) || '{}');
/** 确认断句：把某首样本现在显示的每行字数存成该词牌的版式 { chars, title, author, at } */
let wplMap = JSON.parse(localStorage.getItem(WPLKEY) || '{}');
/** 行内断点：key = 词牌#样本序号，值 = 该样本全文里断行位置的字符下标（标点之后） */
let inlineMap = JSON.parse(localStorage.getItem(INKEY) || '{}');
/** 每张卡片是否处于"编辑"态，仅内存 */
const editMap = {};
/** 手动换行/删除换行也跟样本走：key = 词牌#样本序号（与行内断点同一口径）。
 *  短行号只对当前这首成立，换样本后同一个下标可能指的是别的句子。 */
const mkey = t => t + '#' + (variantIndex[t] ?? 0);
const brkOf = t => breakMap[mkey(t)] || [];
const mrgOf = t => mergeMap[mkey(t)] || [];
const isBroken = (t, i) => brkOf(t).includes(i);
const isMerged = (t, i) => mrgOf(t).includes(i);
const toggleIn = (map, t, i, other) => {
  const k = mkey(t);
  const cur = map[k] || [];
  map[k] = cur.includes(i) ? cur.filter(x => x !== i) : [...cur, i].sort((a, b) => a - b);
  if (!map[k].length) delete map[k];
  // 同一处不能既断又合
  if (other[k]) {
    other[k] = other[k].filter(x => x !== i);
    if (!other[k].length) delete other[k];
  }
  save(); render();
};
const toggleBreak = (t, i) => toggleIn(breakMap, t, i, mergeMap);
const toggleMerge = (t, i) => toggleIn(mergeMap, t, i, breakMap);
/** 清掉某个词牌所有样本上的手动换行/删除换行（旧字段名不带 # 的历史数据一并清） */
const dropMarks = t => {
  for (const k of Object.keys(breakMap)) if (k === t || k.startsWith(t + '#')) delete breakMap[k];
  for (const k of Object.keys(mergeMap)) if (k === t || k.startsWith(t + '#')) delete mergeMap[k];
};
/** 只清当前这首样本的标记 */
const dropSampleMarks = t => { delete breakMap[mkey(t)]; delete mergeMap[mkey(t)]; };
/** 该短行之后是否换行：C 结尾默认与下一行合并；被标了换行就断；被标了合并就连（含 S 结尾） */
const joinsNext = (t, i, ends) => isMerged(t, i) || (ends[i] === 'C' && !isBroken(t, i));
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
  // 手动换行/删除换行都按“当前样本的短行号”记，换样本就错位，落库没意义，所以不导出；
  // 真正要落库的是「确认断句」：这个词牌每行多少字，与哪首样本无关
  const rows = ['# 词牌\\t各阕行数（按模板行，不含标点，如 4,4）\\t模板行数\\t样本数\\t疑难\\t确认断句（每行字数，不含标点）'];
  for (const d of DATA) {
    const marked = Array.isArray(splitMap[d.tune]);
    const cur = marked ? splitMap[d.tune] : null;
    // 行数基准：确认过断句就按确认的行数，否则按模板行；
    // 不能反过来用分阕合计当行数，否则确认断句后（8 行）仍会按旧模板（6 行）导出
    const wplChars = wplMap[d.tune] && Array.isArray(wplMap[d.tune].chars) ? wplMap[d.tune].chars : null;
    const lines = wplChars ? wplChars.length : blocksOf(d).length;
    // 页面上已经画好的分阕优先（同一份结果，页面显示什么就导出什么）；
    // 合计与当前行数对不上说明缓存是旧断句下的，丢掉重算
    let parts = shapeCache[d.tune] || [];
    if (parts.length && parts.reduce((a, b) => a + b, 0) !== lines) parts = [];
    if (!parts.length) {
      const asBlocks = !cur || cur.every(x => x <= lines);
      parts = shapeOf(d, cur, lines, asBlocks, marked);
    }
    const wpl = (wplMap[d.tune]?.chars || []).join(',');
    rows.push([d.tune, parts.length > 1 ? parts.join(',') : '', lines, d.samples, doubtMap[d.tune] ? '1' : '', wpl].join('\\t'));
  }
  return rows.join('\\n') + '\\n';
}
async function flushFile() {
  if (!fileHandle) return;
  const writeOnce = async () => {
    const perm = await fileHandle.queryPermission?.({ mode: 'readwrite' });
    if (perm && perm !== 'granted') {
      const granted = await fileHandle.requestPermission?.({ mode: 'readwrite' });
      if (granted !== 'granted') throw Object.assign(new Error('no permission'), { name: 'NotAllowedError' });
    }
    const w = await fileHandle.createWritable();
    await w.write(tsvText());
    await w.close();
  };
  try {
    await writeOnce();
    setState('已写入 ' + (fileHandle.name || '文件') + lastNote + ' · ' + stamp());
  } catch (e) {
    // InvalidStateError 多为句柄过期（文件被移动/另存/编辑器占用），换新句柄前先等一拍重试一次
    try {
      await new Promise(r => setTimeout(r, 200));
      await writeOnce();
      setState('已写入 ' + (fileHandle.name || '文件') + lastNote + ' · ' + stamp());
      return;
    } catch (e2) {
      fileHandle = null;
      setState('文件写入失败（' + (e2.name || e.name || '未知') + '），请重新绑定，或点「保存到下载目录」', true);
      $('#attach').textContent = '重新绑定保存文件';
    }
  }
}
// 串行化，避免连点时并发写同一个文件
let lastNote = '';   // 这次保存是哪个词牌、哪类改动，写文件成功后显示在状态条上
function save(note) {
  lastNote = note ? '（' + note + '）' : '';
  localStorage.setItem(KEY, JSON.stringify(splitMap));
  localStorage.setItem(DKEY, JSON.stringify(doubtMap));
  localStorage.setItem(BKKEY, JSON.stringify(breakMap));
  localStorage.setItem(MGKEY, JSON.stringify(mergeMap));
  localStorage.setItem(WPLKEY, JSON.stringify(wplMap));
  localStorage.setItem(INKEY, JSON.stringify(inlineMap));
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
async function idbPut(v, key) {
  const db = await idbOpen();
  await new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(v, key || 'tsv');
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const rq = tx.objectStore(IDB_STORE).get(key || 'tsv');
    rq.onsuccess = () => res(rq.result || null);
    rq.onerror = () => rej(rq.error);
  });
}
async function idbRemove(key) {
  const db = await idbOpen();
  await new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key || 'tsv');
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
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
/** 按模板每行字数硬切：每行取 n 个实字，越过紧跟的标点再断，标点归前一行。
 *  这里故意不做标点吸附：标注页要看的是模板真实的断点，错的断点就得露出来供人工修 */
/**
 * 按每行字数硬切，保留每段在原文里的位置，便于标出它来自原始第几行。
 * 返回 [{ t, from, to }]
 */
function cutByRowsAt(text, rowChars) {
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
    out.push({ t: text.slice(i, j), from: i, to: j });
    i = j;
  }
  if (i < text.length) {
    if (out.length) { out[out.length - 1].t += text.slice(i); out[out.length - 1].to = text.length; }
    else out.push({ t: text.slice(i), from: i, to: text.length });
  }
  return out;
}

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
/** 当前卡片显示第几首样本：手动换行/删除换行按 词牌#样本序号 记录，所以这个选择要留到下次打开 */
const SKEY = 'tune-sample-v1';
const variantIndex = JSON.parse(localStorage.getItem(SKEY) || '{}');
const swapSeen = {};
/** 卡片当前实际显示的分阕（已按当前视图换算/吸附），导出时优先用它，保证 TSV 与页面一致 */
const shapeCache = {};
function splitsOf(t) { return (splitMap[t] || []).slice().sort((a, b) => a - b); }
/** 模板行（块）：连续 C 结尾的短行合并为一行，人工断行处不合并。返回每块占用的短行范围 */
function blocksOf(d) {
  const ends = d.rowEnds || [];
  const brk = brkOf(d.tune);
  const mrg = mrgOf(d.tune);
  const out = [];
  let from = 0;
  for (let i = 0; i < ends.length; i++) {
    const joins = mrg.includes(i) || (ends[i] === 'C' && i < ends.length - 1 && !brk.includes(i));
    if (joins) continue;
    out.push({ from, to: i });
    from = i + 1;
  }
  if (from < ends.length) out.push({ from, to: ends.length - 1 });
  return out;
}
/** 分阕点：页面标注优先；没标过就用元数据里的分阕，按当前行结构换算成“第几行之前” */
function cutsFor(d, rows, fixed) {
  // 页面里标过（哪怕标成“不分阕”，即空数组）就以页面为准，元数据只当没标时的默认
  if (Array.isArray(splitMap[d.tune])) {
    return splitMap[d.tune].map(Number).sort((a, b) => a - b);
  }
  const st = d.stanzas;
  if (!Array.isArray(st) || st.length < 2) return [];
  if (fixed) {
    if (st.reduce((a, b) => a + b, 0) !== rows.length) return [];
    const out = [];
    let acc = 0;
    for (const n of st.slice(0, -1)) { acc += n; out.push(acc); }
    return out;
  }
  // 原始行：把“第几行”的分阕换算到原始短行的字数边界上
  const unit = d.wordsPerLine || d.rowChars;
  if (!Array.isArray(unit) || !unit.length) return [];
  const out = [];
  let wantChars = 0;
  let lineFrom = 0;
  for (const n of st.slice(0, -1)) {
    wantChars += unit.slice(lineFrom, lineFrom + n).reduce((a, b) => a + (b || 0), 0);
    lineFrom += n;
    let acc = 0;
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < rows.length - 1; k++) {
      acc += rows[k].n;
      const dd = Math.abs(acc - wantChars);
      if (dd < bestD) { bestD = dd; best = k + 1; }
    }
    if (best > 0) out.push(best);
  }
  return out;
}
/** 已确认断句与这首样本的贴合度：确认的每行末尾（按字数数过去）是否正好落在标点上 */
function wplFit(text, wpl) {
  const P = /[，。；：？！、…·—""''《》（）]/;
  let idx = 0;
  let ok = 0;
  for (const n of wpl.slice(0, -1)) {
    let cnt = 0;
    while (idx < text.length && cnt < n) { if (!P.test(text[idx])) cnt++; idx++; }
    if (idx >= text.length) break;
    if (P.test(text[idx]) || (idx + 1 < text.length && P.test(text[idx + 1]))) ok++;
  }
  return { ok, total: Math.max(1, wpl.length - 1) };
}
/** 各阕行数，按"模板行"（块）计；分阕点若落在块中间，就近吸附到块边界 */
function shapeOf(d, cuts, total, fixed, marked) {
  const list = (cuts || splitsOf(d.tune)).slice();
  // 页面里明确标成“不分阕”：直接返回空，不显示分阕
  if (marked && !list.length) return [];
  // 页面里明确标过就不再拿元数据兜底；没标过才用元数据的分阕
  if (!marked && !list.length && Array.isArray(d.stanzas) && d.stanzas.length > 1
      && (!total || d.stanzas.reduce((a, b) => a + b, 0) === total)) {
    return d.stanzas.slice();
  }
  let cs = list.filter(x => x > 0 && (!total || x < total)).sort((a, b) => a - b);
  const end = total || blocksOf(d).length;
  if (!cs.length) return [];
  if (!fixed && cs.length) {
    // 原始行视图：分阕点若落在“模板行”块中间，就近吸附到块边界
    const blocks = blocksOf(d);
    cs = cs.map(c => {
      let best = 0;
      let bestD = Infinity;
      blocks.forEach((b, idx) => {
        const dist = Math.abs((b.to + 1) - c);
        if (dist < bestD) { bestD = dist; best = idx + 1; }
      });
      return best;
    }).filter(Boolean).sort((a, b) => a - b);
  }
  const parts = [];
  let prev = 0;
  for (const c of cs) { if (c > prev) { parts.push(c - prev); prev = c; } }
  if (end - prev > 0) parts.push(end - prev);
  return parts;
}
function isSplitDone(d) {
  return Array.isArray(splitMap[d.tune])
    ? splitMap[d.tune].length > 0
    : Boolean(d.stanzas && d.stanzas.length > 1);
}
function updateStat() {
  const done = DATA.filter(d => isSplitDone(d)).length;
  const hard = DATA.filter(d => doubtMap[d.tune]).length;
  $('#stat').textContent = \`共 \${DATA.length} 个词牌，已标 \${done} 个\` + (hard ? \` · 疑难 \${hard} 个\` : '');
}

let onlyEmpty = false;
let onlyDone = false;
let onlyDoubt = false;
let onlyNoWpl = false;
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
const BATCH = 40;          // 一次先渲染多少张卡，滚到底再往上加
let pageSize = BATCH;
let matchedCache = [];     // 当前筛选结果，滚动加载时按批追加，不整页重建

function render() {
  const y = window.scrollY;
  const q = $('#q').value.trim();
  const box = $('#list');
  box.textContent = '';
  const matched = [];
  for (const d of DATA) {
    if (q && !d.tune.includes(q)) continue;
    if (onlyEmpty && (isSplitDone(d) || doubtMap[d.tune])) continue;
    if (onlyDone && !isSplitDone(d)) continue;
    if (onlyDoubt && !doubtMap[d.tune]) continue;
    if (onlyNoWpl && wplMap[d.tune]) continue;
    matched.push(d);
  }
  matchedCache = matched;
  const cap = q ? matched.length : Math.min(pageSize, matched.length);
  for (const d of matched.slice(0, cap)) box.appendChild(card(d));
  if (!matched.length) {
    const p = document.createElement('p');
    p.style.color = '#6f6659';
    p.textContent = q ? '没有匹配的词牌' : '都标完了，点「导出 TSV」';
    box.appendChild(p);
  } else if (!q && matched.length > cap) {
    const tip = document.createElement('p');
    tip.className = 'more';
    tip.textContent = '已显示 ' + cap + ' / ' + matched.length + ' 个词牌，往下滚自动加载';
    box.appendChild(tip);
  }
  window.scrollTo(0, y);
}

window.addEventListener('scroll', () => {
  const q = $('#q').value.trim();
  if (q || pageSize >= matchedCache.length) return;
  if (window.innerHeight + window.scrollY < document.body.scrollHeight - 400) return;
  const box = $('#list');
  const tip = box.querySelector('.more');
  const from = pageSize;
  pageSize = Math.min(pageSize + BATCH, matchedCache.length);
  const frag = document.createDocumentFragment();
  for (const d of matchedCache.slice(from, pageSize)) frag.appendChild(card(d));
  if (tip) box.insertBefore(frag, tip); else box.appendChild(frag);
  if (tip) {
    tip.textContent = pageSize < matchedCache.length
      ? '已显示 ' + pageSize + ' / ' + matchedCache.length + ' 个词牌，往下滚自动加载'
      : '共 ' + matchedCache.length + ' 个词牌';
  }
});

function card(d) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.tune = d.tune;
  const n = Math.max(1, d.variants.length);
  const vi = (variantIndex[d.tune] ?? 0) % n;
  variantIndex[d.tune] = vi;
  const v = d.variants[vi];
  // 已确认断句的词牌，换任何样本、任何视图都按确认的每行字数切；没确认过才看模板
  // 优先用页面刚刚确认的结果，其次用元数据里已经落库的 wordsPerLine
  const wplChars = (wplMap[d.tune] && wplMap[d.tune].chars) || d.wordsPerLine || null;
  // 变体判定：与已确认断句对不上（总字数差 > 2 字，或过半的行末落不到标点上），
  // 就当成另一体：不套用它断句，也不套用它的分阕
  const wplSum = wplChars ? wplChars.reduce((a, b) => a + b, 0) : 0;
  const sampleChars = v.lines.reduce((s2, l) => s2 + cleanLen(l), 0);
  const fit = wplChars ? wplFit(v.lines.join(''), wplChars) : { ok: 0, total: 1 };
  const isVariant = Boolean(wplChars)
    && (Math.abs(sampleChars - wplSum) > 2 || fit.ok / fit.total < 0.6);
  const fixedChars = isVariant ? null : (wplChars || (tplView ? (d.rowChars || []) : null));
  // 硬切时记下每段在全文的位置，好标出它跨越了原始第几行
  const srcText = v.lines.join('');
  const tplSegs = fixedChars && fixedChars.length ? cutByRowsAt(srcText, fixedChars) : null;
  if (tplSegs) {
    while (tplSegs.length < fixedChars.length) tplSegs.push({ t: '', from: null, to: null });
  }
  // 原始行的字符区间（1 起行号）
  const srcOffs = [];
  {
    let s = 0;
    for (const l of v.lines) { srcOffs.push([s, s + l.length]); s += l.length; }
  }
  const tplRows = tplSegs ? tplSegs.map(s => s.t) : null;
  const rows = (tplRows || v.lines).map(l => ({ t: l, n: cleanLen(l), e: endOf(l) }));
  const editing = Boolean(editMap[d.tune]);
  // 固定行数（确认断句或模板行）时每行就是一行；人工点的「删除换行」只在编辑态里生效
  const joinsAt = (k, ends) => (editing && mrgOf(d.tune).includes(k))
    || ((fixedChars && fixedChars.length) ? false : joinsNext(d.tune, k, ends));
  // 两种视图都能分阕：分阕点始终落在短行边界，模板视图只点块尾，不拆块内标点
  const canMark = !v.noSplit && !editing;
  // 当前样本按"句"合并后的可见块数（模板视图左边显示这个行数）
  const endsArr = rows.map(r => r.e);
  let blocks = 0;
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].t) continue;
    blocks++;
    while (i < rows.length - 1 && joinsAt(i, endsArr)) i++;
  }

  const fixed = Boolean(fixedChars && fixedChars.length);
  // 分阕点按当前视图的行来算：固定行数时就是“第几行之前”，原始行时是“第几条短行之前”
  // 变体样本（字数明显对不上）既不套用断句，也不套用分阕
  const cuts = isVariant ? [] : cutsFor(d, rows, fixed);
  const viewTotal = rows.filter(r => r.t).length;

  const meta = document.createElement('div');
  meta.className = 'meta';
  const marked = !isVariant && Array.isArray(splitMap[d.tune]);
  const shape = isVariant ? [] : shapeOf(d, cuts, viewTotal, fixed, marked);
  shapeCache[d.tune] = shape.slice();
  const done = marked ? splitMap[d.tune].length > 0 : (!isVariant && Boolean(d.stanzas && d.stanzas.length > 1));
  const doubted = Boolean(doubtMap[d.tune]);
  if (doubted) el.classList.add('doubted');
  meta.innerHTML = \`<div class="tuneline"><h2 class="tune">\${d.tune}</h2>\` +
    (d.variants.length > 1 ? '<button class="swap" title="换一首同词牌">⟳</button>' : '') +
    \`<button class="doubt\${doubted ? ' on' : ''}" title="这首拿不准，标为疑难，回头复核">\${doubted ? '已疑难' : '疑难'}</button>\` +
    \`</div><div class="sub">样本 \${d.samples} 首 · 主模板 \${d.ratio}%<br>\${tplView ? blocks + ' 行（模板 ' + d.rows + ' 短行）' : d.rows + ' 行'} / \${d.chars} 字\` +
    (d.variants.length > 1 ? \`<br>此例 \${vi + 1}/\${d.variants.length}\` : '') +
    (isVariant ? \`<br><span class="vtag">变体：与确认断句对不上（\${sampleChars}/\${wplSum} 字 · 行末吻合 \${fit.ok}/\${fit.total}），不套用模板</span>\` : '') +
    (wplMap[d.tune] ? \`<br>断句：\${wplMap[d.tune].chars.join('/')}\` : '') + \`</div>\` +
    \`<div class="shape\${done ? ' done' : ''}">\${isVariant ? '变体·不分阕' : (done ? '分阕：' + shape.join(' + ') : (marked ? '确认不分阕' : '未标分阕'))}\${fixed || isVariant ? '' : '<span class="wplhint">先确认断句，再分阕更准</span>'}</div>\`;
  const doubtBtn = meta.querySelector('.doubt');
  if (doubtBtn) doubtBtn.onclick = () => {
    if (doubtMap[d.tune]) delete doubtMap[d.tune]; else doubtMap[d.tune] = 1;
    save(d.tune + " 疑难"); render();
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
        it.onclick = () => { variantIndex[d.tune] = i; localStorage.setItem(SKEY, JSON.stringify(variantIndex)); panel.style.display = 'none'; render(); };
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
    const tl = meta.querySelector('.tuneline');
    if (tl && tl.nextSibling) meta.insertBefore(wrap, tl.nextSibling);
    else if (tl) meta.appendChild(wrap);
    else meta.prepend(wrap);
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
    localStorage.setItem(SKEY, JSON.stringify(variantIndex));
    seen.add(next);
    render();
  };
  el.appendChild(meta);

  const poem = document.createElement('div');
  poem.className = 'poem';
  const head = document.createElement('div');
  head.className = 'phead';
  head.innerHTML = \`<span class="pt\"><b>\${v.title}</b>　\${v.author || ''}\${v.author ? '·' : ''}\${v.dynasty || ''}\` +
    (v.refit ? ' <span class="soft">（按词谱对齐，切点随标点）</span>' : '') + '</span>' +
    \`<button class="b1\${editing ? ' on' : ''}" title="点行里任意标点决定断不断行；行末的「删除换行」可把下一行合并上来">\${editing ? '完成' : '编辑'}</button>\` +
    \`<button class="b2" title="清除这个词牌的所有手动换行">还原</button>\` +
    \`<button class="wpl\${wplMap[d.tune] ? ' on' : ''}" title="把这套现在显示的断句（每行字数）存成这个词牌的版式">\${wplMap[d.tune] ? '已确认断句' : '确认断句'}</button>\`;
  // 样本原始断句与已确认的模板对不上时，在标题右上角点个红点。
  // 比较时把以逗号/顿号等收尾的行并成一句（逗号处断不断不算差异），只看句号级别的断点
  const sentLens = arr => {
    const out = [];
    let open = false;
    for (const { n, e } of arr) {
      if (!n) continue;
      if (open && out.length) out[out.length - 1] += n;
      else out.push(n);
      open = (e === 'C');
    }
    return out;
  };
  const rawSent = sentLens(v.lines.map(l => ({ n: cleanLen(l), e: endOf(l) })));
  const tplSent = tplSegs ? sentLens(tplSegs.map(s => ({ n: cleanLen(s.t), e: endOf(s.t) }))) : null;
  const rawDiff = Boolean(tplSent) && tplSent.length
    && (rawSent.length !== tplSent.length || rawSent.some((x, i2) => x !== tplSent[i2]));
  if (rawDiff) {
    const pt = head.querySelector('.pt');
    const dot = document.createElement('i');
    dot.className = 'rawd';
    dot.title = '样本原始断句 ' + rawSent.join('/') + ' 与确认的模板 ' + tplSent.join('/') + ' 不一致（按句比较，逗号不计）';
    pt.appendChild(dot);
  }
  const wplBtn = head.querySelector('.wpl');
  if (wplBtn) wplBtn.onclick = () => {
    if (!shownRows.length) return;
    // 先断句、后分阕：确认断句把行结构改掉以后，已有的分阕点要按字数搬到新行的边界上
    const oldCuts = Array.isArray(splitMap[d.tune]) ? splitMap[d.tune].slice() : null;
    const oldAcc = [];
    {
      let s = 0;
      for (const r of rows) { s += r.n; oldAcc.push(s); }
    }
    const newAcc = [];
    {
      let s = 0;
      for (const c of shownRows) { s += c; newAcc.push(s); }
    }
    wplMap[d.tune] = { chars: shownRows.slice(), title: v.title || '', author: v.author || '', at: Date.now() };
    // 版式一旦确认，之前的手动换行/删除换行/行内断点就都过期了
    dropMarks(d.tune);
    delete shapeCache[d.tune];
    for (const k of Object.keys(inlineMap)) if (k.startsWith(d.tune + '#')) delete inlineMap[k];
    if (oldCuts && oldCuts.length) {
      const moved = oldCuts.map(c => {
        const target = oldAcc[c - 1] ?? 0;
        let best = 0;
        let bestD = Infinity;
        newAcc.forEach((v2, i2) => {
          const dd = Math.abs(v2 - target);
          if (dd < bestD) { bestD = dd; best = i2 + 1; }
        });
        return best;
      }).filter(x => x > 0 && x < shownRows.length);
      splitMap[d.tune] = [...new Set(moved)].sort((a, b) => a - b);
    }
    save(d.tune + " 断句"); render();
  };
  // 已确认断句的词牌，给一个「原换行」对照：右侧拉出一层，按数据源原本的断行显示
  // （逗号处断开的行并成一句），方便看模板到底改了什么
  if (wplChars && wplChars.length) {
    const b3 = document.createElement('button');
    b3.className = 'b3';
    b3.textContent = '原换行';
    b3.title = '对照：不套模板，按数据源的断行显示（逗号处并成一句）';
    b3.onclick = () => {
      const old = el.querySelector('.drawer');
      if (old) {
        old.classList.remove('on');
        setTimeout(() => old.remove(), 240);
        return;
      }
      const dr = document.createElement('div');
      dr.className = 'drawer';
      const dh = document.createElement('div');
      dh.className = 'dh';
      dh.innerHTML = '<b>原换行</b><button class="dclose" title="关闭">×</button>';
      dh.querySelector('.dclose').onclick = () => {
        dr.classList.remove('on');
        setTimeout(() => dr.remove(), 240);
      };
      dr.appendChild(dh);
      const ds = document.createElement('div');
      ds.className = 'dsub';
      ds.textContent = d.tune + ' · ' + (v.title || '') + ' · ' + (v.author || '');
      dr.appendChild(ds);
      // 把数据源原有的换行按句合并：以逗号收尾的行与下一行连成一句
      let cur = null;
      const parts = [];
      v.lines.forEach((l, idx) => {
        const nn = cleanLen(l);
        if (!nn) return;
        if (cur && cur.e === 'C') {
          cur.t += l; cur.to = idx + 1; cur.n += nn; cur.e = endOf(l);
        } else {
          cur = { from: idx + 1, to: idx + 1, t: l, n: nn, e: endOf(l) };
          parts.push(cur);
        }
      });
      for (const p of parts) {
        const row = document.createElement('div');
        row.className = 'drow';
        const no = document.createElement('span');
        no.className = 'dno';
        no.textContent = p.from === p.to ? String(p.from) : p.from + '-' + p.to;
        const tx = document.createElement('span');
        tx.textContent = p.t;
        const num = document.createElement('span');
        num.className = 'dnum';
        num.textContent = p.n;
        row.append(no, tx, num);
        dr.appendChild(row);
      }
      el.appendChild(dr);
      requestAnimationFrame(() => dr.classList.add('on'));
    };
    wplBtn.after(b3);
  }

  poem.appendChild(head);
  head.querySelector('.b1').onclick = () => {
    editMap[d.tune] = !editMap[d.tune];
    // 编辑只能在普通视图里点标点，进编辑时自动切回去
    if (editMap[d.tune] && tplView) {
      tplView = false;
      localStorage.setItem(TKEY, '0');
      syncTplBtn();
    }
    save(d.tune + (editMap[d.tune] ? " 进入编辑" : " 退出编辑")); render();
  };
  head.querySelector('.b2').onclick = () => {
    const hasInl = Object.keys(inlineMap).some(k => k.startsWith(d.tune + '#'));
    if (!brkOf(d.tune).length && !mrgOf(d.tune).length && !wplMap[d.tune] && !editMap[d.tune] && !hasInl) return;
    dropSampleMarks(d.tune);
    delete wplMap[d.tune];
    for (const k of Object.keys(inlineMap)) if (k.startsWith(d.tune + '#')) delete inlineMap[k];
    editMap[d.tune] = false;
    save(d.tune + " 重置"); render();
  };

  const toggleCut = k => {
    const cur = cuts.slice();
    // 标成“不分阕”要留个空数组，别删——删了会被当成“没标过”，元数据的默认分阕又会冒出来
    splitMap[d.tune] = cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k].sort((a, b) => a - b);
    save(d.tune + " 分阕"); render();
  };

  // 没标过的词牌：按句数一半、落在最近的句号后，给一个虚线预分阕
  let guess = null;
  if (canMark && !cuts.length) {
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

  const shownRows = [];
  let blockNo = 0;
  // 行内断点：按当前样本全文的字符位置记录（只影响这一首的显示），
  // 让数据源把两句话并在一行时，也能在中间的句号处断开
  const vkey = d.tune + '#' + vi;
  const PUNCT = /[，。；：？！、…·—""''《》（）]/;
  const offs = [];
  {
    let o = 0;
    for (const r of rows) { offs.push(o); o += r.t.length; }
  }
  const text = rows.map(r => r.t).join('');
  const rowEndAt = k => offs[k] + rows[k].t.length;
  const shortOfAt = at => {
    for (let k = rows.length - 1; k >= 0; k--) if (offs[k] < at) return k;
    return 0;
  };
  const inl = () => inlineMap[vkey] || [];
  const activeAt = at => {
    if (inl().includes(at)) return true;
    for (let k = 0; k < rows.length; k++) if (rowEndAt(k) === at) return isBroken(d.tune, k);
    return false;
  };
  const toggleInline = at => {
    inlineMap[vkey] = inl().includes(at) ? inl().filter(x => x !== at) : [...inl(), at];
    if (!inlineMap[vkey].length) delete inlineMap[vkey];
    save(d.tune + " 行内断"); render();
  };
  // 点标点：正好是某个短行的行末时沿用原来的换行/合并语义，否则记一条行内断点
  const clickPunct = at => {
    let hit = -1;
    for (let k = 0; k < rows.length; k++) if (rowEndAt(k) === at) { hit = k; break; }
    if (hit < 0) return toggleInline(at);
    if (rows[hit].e === 'C') return toggleBreak(d.tune, hit);
    // 句号行：默认就是换行；只有被「删除换行」并掉了才需要点回来
    if (isMerged(d.tune, hit)) toggleMerge(d.tune, hit);
  };
  const shortEndAt = at => {
    for (let k = 0; k < rows.length; k++) if (rowEndAt(k) === at) return k;
    return -1;
  };
  const mkPunct = (ch, active, tipOn, tipOff, fn) => {
    const sp = document.createElement('span');
    sp.className = 'hotcomma' + (active ? ' on' : '') + (fn ? '' : ' fixed');
    sp.textContent = ch;
    sp.dataset.tip = active ? tipOn : tipOff;
    if (fn) sp.onclick = fn;
    return sp;
  };
  const mkTxt = s => {
    const sp = document.createElement('span');
    sp.className = 'txt';
    sp.textContent = s;
    return sp;
  };

  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].t) continue;
    // 两种视图都按"句"合并显示；模板视图的行号取该句起始的模板行号
    let end = i;
    while (end < rows.length - 1 && joinsAt(end, endsArr)) end++;
    const noText = tplView
      ? String(++blockNo)
      : (end > i ? (i + 1) + '-' + (end + 1) : String(i + 1));

    // 块内的行内断点：块在全文的位置区间里，每个断点把这一块再切成几段，一段显示一行
    const bs = offs[i];
    const be = rowEndAt(end);
    const cutsIn = tplView ? [] : inl().filter(p => p > bs && p < be).sort((a, b) => a - b);
    const segs = [];
    {
      let from = bs;
      for (const p of cutsIn) { segs.push([from, p]); from = p; }
      segs.push([from, be]);
    }

    segs.forEach(([s0, s1], si) => {
      const row = document.createElement('div');
      row.className = 'row';
      const no = document.createElement('span');
      no.className = 'no';
      no.textContent = si === 0 ? noText : noText + '·' + (si + 1);
      row.appendChild(no);
      const seg = text.slice(s0, s1);
      const isLast = si === segs.length - 1;

      if (editing && !tplView) {
        // 编辑：这一行里的标点都点得动，点一下就在此处断行，再点取消
        let buf = '';
        for (let ci = 0; ci < seg.length; ci++) {
          buf += seg[ci];
          if (PUNCT.test(seg[ci]) && ci < seg.length - 1) {
            row.appendChild(mkTxt(buf.slice(0, -1)));
            const at = s0 + ci + 1;
            const act = activeAt(at);
            const se = shortEndAt(at);
            const tipOff = (se >= 0 && rows[se].e === 'S' && !isMerged(d.tune, se))
              ? '句号后本来换行' : '在此换行';
            row.appendChild(mkPunct(seg[ci], act, '取消换行', tipOff, () => clickPunct(at)));
            buf = '';
          }
        }
        if (buf) row.appendChild(mkTxt(buf));
      } else if (canMark && !tplView && !isLast) {
        // 非编辑：块内标点可点，点一下在这里分阕
        let buf = '';
        for (let ci = 0; ci < seg.length; ci++) {
          buf += seg[ci];
          if (PUNCT.test(seg[ci]) && ci < seg.length - 1) {
            row.appendChild(mkTxt(buf.slice(0, -1)));
            const at = s0 + ci + 1;
            const k = shortOfAt(at);
            const cut = cuts.includes(k + 1);
            row.appendChild(mkPunct(seg[ci], cut, '取消分阕', '分阕', () => toggleCut(k + 1)));
            buf = '';
          }
        }
        if (buf) row.appendChild(mkTxt(buf));
      } else if (tplSegs) {
        // 按模板行显示时，在每段文字（原始行）的左上角标原始行号
        const pts = [];
        for (let j = 0; j < srcOffs.length; j++) {
          const b = srcOffs[j][1];
          if (b > s0 && b < s1) pts.push([b, j + 1]);
        }
        let lastJ = 0;
        for (let j = 0; j < srcOffs.length; j++) {
          if (s0 < srcOffs[j][1] && s1 > srcOffs[j][0]) lastJ = j + 1;
        }
        pts.push([s1, lastJ]);
        let prev = s0;
        for (const [b, n] of pts) {
          if (n) {
            const sup = document.createElement('span');
            sup.className = 'origsup';
            sup.textContent = String(n);
            sup.title = '这段文字来自原始数据第 ' + n + ' 行';
            row.appendChild(sup);
          }
          if (b > prev) row.appendChild(mkTxt(text.slice(prev, b)));
          prev = b;
        }
        if (prev < s1) row.appendChild(mkTxt(text.slice(prev, s1)));
      } else {
        row.appendChild(mkTxt(seg));
      }

      if (isLast && canMark && end < rows.length - 1) {
        const mk = document.createElement('button');
        const cut = cuts.includes(end + 1);
        mk.className = 'mark' + (cut ? ' on' : '');
        mk.textContent = cut ? '取消分阕' : '分阕';
        mk.onclick = () => toggleCut(end + 1);
        row.appendChild(mk);
      }
      // 人工「删除换行」留下的记录：用红方块标出来，方便排查合并为什么没生效
      if (isLast && isMerged(d.tune, end)) {
        const sq = document.createElement('span');
        sq.className = 'mergetag';
        sq.title = '删除换行记录：此处应与下一行合并' + (editing ? '' : '（非编辑态不生效）');
        row.appendChild(sq);
      }
      if (isLast && editing && end < rows.length - 1) {
        // 删除换行：把下一行并到这一行（对句号结尾的行也有效）
        const mg = document.createElement('button');
        const merged = isMerged(d.tune, end);
        mg.className = 'merge' + (merged ? ' on' : '');
        mg.textContent = merged ? '已合并' : '删除换行';
        mg.title = merged ? '恢复这里的换行' : '删掉这一行的换行，把下一行合并上来';
        mg.onclick = () => toggleMerge(d.tune, end);
        row.appendChild(mg);
      }
      if (isLast && tplView) {
        // 合并显示的整句：实际字数 / 这几行模板要求的总字数
        let got = 0;
        let want = 0;
        for (let k = i; k <= end; k++) {
          got += rows[k].n;
          want += (fixedChars || [])[k] || 0;
        }
        const bad = want && got !== want;
        const rc = document.createElement('span');
        rc.className = 'rc' + (bad ? ' bad' : '');
        rc.textContent = bad ? got + '/' + want : String(got);
        row.appendChild(rc);
      }
      poem.appendChild(row);
      const n = cleanLen(seg);
      if (n > 0) shownRows.push(n);

      if (isLast && end < rows.length - 1 && cuts.includes(end + 1)) {
        const sp = document.createElement('div');
        sp.className = 'split';
        sp.innerHTML = '<div class="line"></div><span>分 阕</span><div class="line"></div>';
        poem.appendChild(sp);
      } else if (isLast && !tplView && end + 1 === guess) {
        const sp = document.createElement('div');
        sp.className = 'split guess';
        const html = '<div class="line"></div><span>预分阕</span><button class="ok" title="确认按此处分阕">确认</button><div class="line"></div>';
        sp.innerHTML = html;
        sp.querySelector('.ok').onclick = () => toggleCut(guess);
        poem.appendChild(sp);
      }
    });
    i = end;
  }

  el.appendChild(poem);
  return el;
}

$('#q').addEventListener('input', render);

/* ---------- 浮动箭头：跳到上一首 / 下一首还没做完的词（未确认断句，或还没分阕） ---------- */
function jumpUnmarked(dir) {
  const cards = [...document.querySelectorAll('#list .card')];
  if (!cards.length) return;
  const dataOf = t => DATA.find(x => x.tune === t);
  const finished = t => {
    const d = dataOf(t);
    if (!d) return false;
    return isSplitDone(d) && Boolean(wplMap[t]);
  };
  let cur = cards.findIndex(c => c.getBoundingClientRect().bottom > 96);
  if (cur < 0) cur = cards.length - 1;
  for (let step = 1; step <= cards.length; step++) {
    const idx = (cur + dir * step + cards.length * 2) % cards.length;
    if (finished(cards[idx].dataset.tune)) continue;
    const y = cards[idx].getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    cards[idx].animate?.([{ opacity: .55 }, { opacity: 1 }], { duration: 420 });
    return;
  }
  setState('没有未断句、未分阕的词了');
}
$('#jumpUp').addEventListener('click', () => jumpUnmarked(-1));
$('#jumpDown').addEventListener('click', () => jumpUnmarked(1));
/* 三个筛选互斥：只有一个生效 */
const FILTERS = [
  { id: '#onlyEmpty', label: '只看未标', get: () => onlyEmpty, set: v => { onlyEmpty = v; } },
  { id: '#onlyDone', label: '只看已标', get: () => onlyDone, set: v => { onlyDone = v; } },
  { id: '#onlyDoubt', label: '只看疑难', get: () => onlyDoubt, set: v => { onlyDoubt = v; } },
  { id: '#onlyNoWpl', label: '未确认断句', get: () => onlyNoWpl, set: v => { onlyNoWpl = v; } },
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
function syncTplBtn() { $('#tplView').textContent = tplView ? '按原始行' : '按模板行'; }
$('#tplView').addEventListener('click', () => {
  tplView = !tplView;
  localStorage.setItem(TKEY, tplView ? '1' : '0');
  syncTplBtn();
  render();
});
syncTplBtn();
$('#reset').addEventListener('click', () => {
  if (!confirm('清空所有标注（含疑难标记）？')) return;
  splitMap = {}; doubtMap = {}; save("已清空全部标注"); render();
});

/* ---------- 一键写入词牌数据：等价于 apply-wpl → apply-stanza-lines → build-tune-layout ---------- */
let jsonHandle = null;
/** 模板行（块）：连续 C 结尾的短行合并为一行，人工断行处不合并。返回每块占用的短行数 */
function defBlocks(def) {
  const rows = String(def.patterns[0].p).split('/').filter(Boolean);
  const brk = new Set((Array.isArray(def.breaks) ? def.breaks : []).map(n => n - 1));
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    let used = 1;
    while (i < rows.length - 1 && /C$/.test(rows[i]) && !brk.has(i)) { i++; used++; }
    out.push(used);
  }
  return out;
}

/** 把标注结果写进 tune-patterns.json 的内存对象（TSV 为准，全量覆盖），返回统计 */
function applyToJson(data, tsv) {
  const skipWpl = [];
  const skipSt = [];
  const stray = [];
  let wplCount = 0;
  let stCount = 0;
  let wplCleared = 0;
  let stCleared = 0;
  const bodies = tsv.split(/\\r?\\n/).filter(l => l && !l.startsWith('#'));

  // 1) 确认断句 → def.wordsPerLine（TSV 全量覆盖：有值就写，空值就清空）
  for (const line of bodies) {
    const c = line.split('\t');
    const tune = (c[0] || '').trim();
    if (!tune) continue;
    const def = data.tunes[tune];
    if (!def) { skipWpl.push(tune + '：词牌不存在'); continue; }
    const raw = (c[5] || '').trim();
    const arr = raw ? raw.split(',').map(s => parseInt(s, 10)).filter(n => Number.isFinite(n) && n > 0) : [];
    if (!arr.length) {
      if (def.wordsPerLine) { delete def.wordsPerLine; wplCleared++; }
      continue;
    }
    const sum = arr.reduce((a, b) => a + b, 0);
    const oldWords = def.layout ? def.layout.words : null;
    // 字数不一致不再拦：TSV 是唯一权威，总字数随断句合计重算
    if (oldWords && sum !== oldWords) stray.push(tune + '：断句合计 ' + sum + ' ≠ 旧总字数 ' + oldWords + '（以 TSV 重算）');
    def.wordsPerLine = arr;
    wplCount++;
  }

  // 2) 各阕行数 → def.stanzas（行口径；旧短行口径的就地换算）
  for (const line of bodies) {
    const c = line.split('\t');
    const tune = (c[0] || '').trim();
    const txt = (c[1] || '').trim();
    if (!tune) continue;
    const def = data.tunes[tune];
    if (!def || !def.patterns || !def.patterns[0]) continue;
    // TSV 全量覆盖：这一格空着就把 json 的 def.stanzas 清掉
    if (!txt) {
      if (def.stanzas) { delete def.stanzas; stCleared++; }
      continue;
    }
    const blocks = defBlocks(def);
    const shortRows = String(def.patterns[0].p).split('/').filter(Boolean).length;
    let parts = txt.split(',').map(s => parseInt(s, 10));
    if (parts.some(n => !Number.isFinite(n) || n <= 0)) { skipSt.push(tune + '（行数解析失败：' + txt + '）'); continue; }
    const sum0 = parts.reduce((a, b) => a + b, 0);
    // 已确认断句的词牌，TSV 第 2 列就是行口径，不能当成短行再换算一遍
    const hasWpl = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length > 0;
    if (!hasWpl && sum0 === shortRows && sum0 !== blocks.length) {
      const out = [];
      let rowFrom = 0;
      let blockFrom = 0;
      for (const n of parts) {
        const rowTo = rowFrom + n;
        let blockTo = blockFrom;
        let acc = rowFrom;
        while (blockTo < blocks.length && acc < rowTo) { acc += blocks[blockTo]; blockTo++; }
        if (acc !== rowTo && blockTo > blockFrom + 1) {
          const prevAcc = acc - blocks[blockTo - 1];
          if (rowTo - prevAcc < acc - rowTo) blockTo--;
        }
        out.push(blockTo - blockFrom);
        rowFrom = rowTo;
        blockFrom = blockTo;
      }
      parts = out;
    }
    const sum = parts.reduce((a, b) => a + b, 0);
    const expected = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length ? def.wordsPerLine.length : blocks.length;
    if (sum !== expected) { skipSt.push(tune + '：各阕合计 ' + sum + ' 行，当前行数 ' + expected); continue; }
    if (parts.length < 2) { skipSt.push(tune + '（只有一阕）'); continue; }
    def.stanzas = parts;
    stCount++;
  }

  // 3) 生成 layout：有 wordsPerLine 就以它定版式，否则按标点合并（breaks 优先）
  for (const tune of Object.keys(data.tunes)) {
    const def = data.tunes[tune];
    if (!def.patterns || !def.patterns[0]) continue;
    const fixed = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length
      && def.wordsPerLine.every(n => Number.isFinite(n) && n > 0) ? def.wordsPerLine.slice() : null;
    if (fixed) {
      const lines = fixed.length;
      const words = fixed.reduce((a, b) => a + b, 0);
      let stanzas = null;
      if (Array.isArray(def.stanzas) && def.stanzas.length > 1
          && def.stanzas.reduce((a, b) => a + b, 0) === lines) {
        stanzas = def.stanzas.slice();
      } else if (Array.isArray(def.stanzas) && def.stanzas.length > 1) {
        stray.push(tune + '：各阕合计 ' + def.stanzas.reduce((a, b) => a + b, 0) + ' ≠ 行数 ' + lines);
      } else {
        stray.push(tune + '：已确认断句，但分阕数对不上行数 ' + lines);
      }
      def.layout = { lines, words, wordsPerLine: fixed, stanzas };
      continue;
    }
    const rows = String(def.patterns[0].p).split('/').filter(Boolean);
    const detail = rows.map(r => ({ chars: parseInt(r, 10) || 0, e: /C$/.test(r) ? 'C' : 'S' }));
    const brk = new Set((Array.isArray(def.breaks) ? def.breaks : []).map(n => n - 1));
    const mrg = new Set((Array.isArray(def.merges) ? def.merges : []).map(n => n - 1));
    const joinsAt = i => mrg.has(i) || (detail[i].e === 'C' && !brk.has(i));
    const blocks = [];
    for (let i = 0; i < detail.length; i++) {
      let chars = detail[i].chars;
      let rowsUsed = 1;
      while (i < detail.length - 1 && joinsAt(i)) { i++; chars += detail[i].chars; rowsUsed++; }
      blocks.push({ chars, rows: rowsUsed });
    }
    const lines = blocks.length;
    const words = blocks.reduce((a, b) => a + b.chars, 0);
    let stanzas = null;
    if (Array.isArray(def.stanzas) && def.stanzas.length > 1
        && def.stanzas.reduce((a, b) => a + b, 0) === lines) {
      stanzas = def.stanzas.slice();
    } else if (Array.isArray(def.stanzas) && def.stanzas.length > 1) {
      stray.push(tune + '：各阕合计 ' + def.stanzas.reduce((a, b) => a + b, 0) + ' ≠ 行数 ' + lines);
    } else {
      const sl = def.stanzaLines;
      if (Array.isArray(sl) && sl.length > 1 && sl.reduce((a, b) => a + b, 0) === detail.length) {
        const out = [];
        let rowFrom = 0;
        let blockFrom = 0;
        let ok = true;
        for (const n of sl) {
          const rowTo = rowFrom + n;
          let blockTo = blockFrom;
          let acc = rowFrom;
          while (blockTo < blocks.length && acc < rowTo) { acc += blocks[blockTo].rows; blockTo++; }
          if (acc !== rowTo) { ok = false; break; }
          out.push(blockTo - blockFrom);
          rowFrom = rowTo;
          blockFrom = blockTo;
        }
        if (ok && out.reduce((a, b) => a + b, 0) === lines) stanzas = out;
        else stray.push(tune + '：分阕落在句中间，无法换算成行');
      }
    }
    def.layout = { lines, words, wordsPerLine: blocks.map(b => b.chars), stanzas };
  }

  // 别名继承：名字带 ・/· 的词牌自身没分阕时，从末段正名继承（要求每行字数结构完全一致）
  for (let pass = 0; pass < 3; pass++) {
    for (const tune of Object.keys(data.tunes)) {
      const def = data.tunes[tune];
      if (!/[・·]/.test(tune)) continue;
      if (!def.layout || def.layout.stanzas) continue;
      const base = tune.split(/[・·]/).pop().trim();
      const src = data.tunes[base];
      if (!src || !src.layout || !src.layout.stanzas) continue;
      if (JSON.stringify(src.layout.wordsPerLine) !== JSON.stringify(def.layout.wordsPerLine)) continue;
      def.layout.stanzas = src.layout.stanzas.slice();
      def.stanzas = src.layout.stanzas.slice();
    }
  }

  return { wplCount, stCount, wplCleared, stCleared, skipWpl, skipSt, stray };
}

$('#syncJson').addEventListener('click', async () => {
  if (!window.showOpenFilePicker) { setState('此浏览器不支持直接写文件，请用 node 跑脚本', true); return; }
  try {
    let h = jsonHandle;
    if (!h) { try { h = await idbGet('json'); } catch (e2) { h = null; } }
    if (h) {
      const p = await h.queryPermission({ mode: 'readwrite' });
      if (p !== 'granted') {
        const g = await h.requestPermission({ mode: 'readwrite' });
        if (g !== 'granted') h = null;
      }
    }
    if (!h) {
      const pick = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: '词牌数据', accept: { 'application/json': ['.json'] } }],
      });
      h = pick[0];
      try { await idbPut(h, 'json'); } catch (e2) {}
    }
    jsonHandle = h;
    // 先把当前标注落进 tsv，再从 tsv 文件读回内容：json 永远以 tsv 为准做全量覆盖
    let tsvSource = null;
    let srcNote = '';
    if (fileHandle) {
      const had = fileHandle;
      await flushFile();
      if (!fileHandle || fileHandle !== had) {
        setState('TSV 写入失败，未写 json；请重新绑定 tsv 后重试', true);
        return;
      }
      try {
        tsvSource = await (await had.getFile()).text();
      } catch (e3) {
        setState('TSV 读取失败（' + ((e3 && e3.name) || '未知') + '），未写 json', true);
        return;
      }
      srcNote = '（源：' + (had.name || 'tsv') + '）';
    } else {
      tsvSource = tsvText();
      srcNote = '（tsv 未绑定，用页面当前内容）';
    }
    const text = await (await h.getFile()).text();
    const data = JSON.parse(text);
    const rep = applyToJson(data, tsvSource);
    const w = await h.createWritable();
    await w.write(JSON.stringify(data, null, 2) + '\\n');
    await w.close();
    const bad = rep.skipWpl.concat(rep.skipSt).concat(rep.stray);
    let msg = '已写入 ' + (h.name || 'json') + srcNote + '：断句 ' + rep.wplCount + ' 个（清空 ' + rep.wplCleared
      + '）、分阕 ' + rep.stCount + ' 个（清空 ' + rep.stCleared + '）';
    if (bad.length) msg += '，待核对 ' + bad.length + ' 处（详情见控制台）';
    setState(msg, false);
    if (bad.length) console.log('待核对：\\n' + bad.join('\\n'));
    $('#syncJson').textContent = bad.length ? '写入词牌数据（' + bad.length + ' 处待核）' : '已写入词牌数据';
  } catch (e) {
    const name = (e && e.name) || '未知';
    // 记住的句柄过期（文件被移动、另存、被编辑器占用）：清掉记录，下次点的时候重新选一次
    if (name === 'NotFoundError' || name === 'InvalidStateError' || name === 'NotReadableError') {
      jsonHandle = null;
      try { await idbRemove('json'); } catch (e2) {}
      $('#syncJson').title = '记住的词牌数据文件已失效，点一下重新选 extension/data/tune-patterns.json';
      setState('记住的 tune-patterns.json 已失效，请再点一次选择该文件', true);
      return;
    }
    setState(name === 'AbortError' ? '写入被取消（没选文件或没确认覆盖）'
      : '写入失败：' + name + ' ' + String((e && e.message) || '').slice(0, 70), true);
  }
});

/* ---------- 记住词牌数据文件：选过一次后，下次点按钮直接用它，不再弹选择框 ---------- */
async function restoreJsonHandle() {
  const btn = $('#syncJson');
  try {
    const h = await idbGet('json');
    if (!h) {
      btn.title = '第一次要先选 extension/data/tune-patterns.json，选一次之后会记住，不用再选';
      return;
    }
    const p = await h.queryPermission({ mode: 'readwrite' });
    jsonHandle = h;
    btn.title = '已记住 ' + h.name + (p === 'granted' ? '，点一下直接写入' : '，点一下会请求一次写入权限，不用重新选文件');
    btn.textContent = '写入词牌数据';
  } catch (e) { /* 没有记录就按首次处理 */ }
}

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
restoreJsonHandle();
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
