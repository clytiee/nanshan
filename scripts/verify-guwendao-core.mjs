#!/usr/bin/env node
// 按作者抓古文岛作品列表（列表页自带全文），为精选集每一篇找对应版本，并生成差异表
// 输出：sources/guwendao-core/{pairs.json, diff.tsv, diff.html, missing.tsv}
import fs from 'node:fs';
import path from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const OUT = 'sources/guwendao-core';
const CACHE = path.join(OUT, 'raw');
fs.mkdirSync(CACHE, { recursive: true });
const CORE = 'extension/data/core';
const COLLECTION = process.env.COLLECTION || '宋词三百首';
const MAX_PAGES = Number(process.env.MAX_PAGES || 40);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (r.status === 200) return await r.text();
      await sleep(4000 * (i + 1));
    } catch { await sleep(1500 * (i + 1)); }
  }
  return null;
}

const isCJK = ch => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
const cjk = s => [...s].filter(isCJK).join('');
const normTitle = t => t.replace(/[·・].*$/, '').replace(/[（(].*?[）)]/g, '').replace(/[^\u3400-\u9fff]/g, '').trim();
// 标题可能写作「玉胡蝶・玉蝴蝶」这类「本名・别名」，两边都算有效键
const titleKeys = t => [...new Set(t.split(/[·・]/).map(normTitle).filter(Boolean))];
const titleMatch = (a, b) => {
  const ka = titleKeys(a), kb = titleKeys(b);
  return ka.some(x => kb.some(y => x === y || x.startsWith(y) || y.startsWith(x)));
};
const clean = s => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/[（(][^（）()]*一作[^（）()]*[）)]/g, '')
  .replace(/[ \t\u3000]+/g, '').replace(/\n{2,}/g, '\n').trim();

// ---------- 读 core ----------
const core = [];
for (const f of fs.readdirSync(CORE).filter(f => f.endsWith('.ndjson'))) {
  for (const line of fs.readFileSync(path.join(CORE, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    if (o.collection === COLLECTION) core.push(o);
  }
}
console.log(`core「${COLLECTION}」${core.length} 篇`);

// ---------- 解析古文岛列表页 ----------
function parseList(html) {
  const out = [];
  for (const m of html.matchAll(/<div id="zhengwen([0-9a-z]+)">([\s\S]*?)<div class="contson"[^>]*>([\s\S]*?)<\/div>/g)) {
    const id = m[1], head = m[2], body = m[3];
    const title = (head.match(/<b>([\s\S]*?)<\/b>/) || [])[1];
    if (!title) continue;
    const text = clean(body);
    if (!text) continue;
    out.push({ id, title: title.replace(/<[^>]+>/g, '').trim(), text, lines: text.split('\n').filter(Boolean) });
  }
  return out;
}

// ---------- 按作者抓取 ----------
const byAuthor = new Map();
for (const c of core) {
  if (!byAuthor.has(c.author)) byAuthor.set(c.author, []);
  byAuthor.get(c.author).push(c);
}

const pool = [];
const candPool = new Map();
const allItems = new Map();
const coveredAuthors = new Set();
let authorIdx = 0;
const authors = [...byAuthor.keys()];
console.log(`作者 ${authors.length} 位，开始抓取`);

for (const author of authors) {
  const need = new Set(byAuthor.get(author).map(c => normTitle(c.title)));  const found = new Map();
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const file = path.join(CACHE, `${author.replace(/[\\/:*?"<>|]/g, '_')}-p${page}.html`);
    let html;
    if (fs.existsSync(file) && fs.statSync(file).size > 3000) html = fs.readFileSync(file, 'utf8');
    else {
      const url = `https://www.gushiwen.cn/shiwens/default.aspx?xstr=&tstr=&astr=${encodeURIComponent(author)}&cstr=&type=&page=${page}`;
      html = await get(url);
      if (!html) { console.log('  抓取失败', author, page); break; }
      fs.writeFileSync(file, html);
      await sleep(300);
    }
    const got = parseList(html);
    if (!got.length) break;
    items.push(...got);
    for (const it of got) {
      for (const k of titleKeys(it.title)) if (need.has(k) && !found.has(k)) found.set(k, it);
    }
    // 全部命中且只差一页即可停
    if ([...need].every(k => found.has(k))) break;
    if (!/class="pagesright"|下页|amore/.test(html) && page > 1) break;
  }
  allItems.set(author, items);
  for (const c of byAuthor.get(author)) {
    const cands = (allItems.get(author) || []).filter(it => titleMatch(it.title, c.title));
    if (cands.length) candPool.set(c.id, cands);
  }
  authorIdx++;
  if (authorIdx % 10 === 0) console.log(`  作者 ${authorIdx}/${authors.length}`);
}
console.log(`抓取完成`);

// 按正文相似度选最佳候选（同调名可能有多首）
function lcsLen(A, B) {
  const n = A.length, m = B.length;
  let prev = new Int32Array(m + 1), cur = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
    cur.fill(0);
  }
  return prev[m];
}

const weak = [];
const doneCore = new Set();
for (const c of core) {
  const cands = candPool.get(c.id);
  if (!cands || !cands.length) continue;
  const a = [...cjk(c.lines.join(''))];
  let best = null, bestScore = 0;
  for (const g of cands) {
    const b = [...cjk(g.text)];
    const score = lcsLen(a, b) / Math.max(1, Math.min(a.length, b.length));
    if (score > bestScore) { bestScore = score; best = g; }
  }
  if (best && bestScore >= 0.5) { pool.push({ core: c, gwd: best, score: +bestScore.toFixed(3) }); doneCore.add(c.id); }
  else weak.push({ c, cands: cands.length, bestScore: +bestScore.toFixed(3) });
}

// 兜底：作者名在上游被截断（如「韩」「张」「赵令」）时，跨作者按调名+正文相似度匹配
const titleIndex = new Map();
for (const items of allItems.values()) {
  for (const it of items) {
    const k = normTitle(it.title);
    if (!titleIndex.has(k)) titleIndex.set(k, []);
    titleIndex.get(k).push(it);
  }
}
for (const c of core) {
  if (doneCore.has(c.id)) continue;
  const key = normTitle(c.title);
  const cands = [];
  for (const it of [...titleIndex.values()].flat()) if (titleMatch(it.title, c.title)) cands.push(it);
  if (!cands.length) continue;
  const a = [...cjk(c.lines.join(''))];
  let best = null, bestScore = 0;
  for (const g of cands) {
    const b = [...cjk(g.text)];
    const score = lcsLen(a, b) / Math.max(1, Math.min(a.length, b.length));
    if (score > bestScore) { bestScore = score; best = g; }
  }
  if (best && bestScore >= 0.7) { pool.push({ core: c, gwd: best, score: +bestScore.toFixed(3) }); doneCore.add(c.id); }
}

// ---------- LCS 差异 ----------
function diff(a, b) {
  const A = [...a], B = [...b];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: 'del', i, j }); i++; }
    else { ops.push({ type: 'ins', i, j }); j++; }
  }
  while (i < n) { ops.push({ type: 'del', i, j }); i++; }
  while (j < m) { ops.push({ type: 'ins', i, j }); j++; }
  return { ops, A, B };
}

const rows = [];
let sameCount = 0;
const perPoem = new Map();
for (const { core: c, gwd: g } of pool) {
  const a = cjk(c.lines.join(''));
  const b = cjk(g.text);
  if (a === b) { sameCount++; continue; }
  const { ops, A, B } = diff(a, b);
  const fmt = (S, k, n) => {
    n = n || 1;
    return S.slice(Math.max(0, k - 6), k).join('') + '【' + S.slice(k, k + n).join('') + '】' + S.slice(k + n, k + n + 6).join('');
  };
  // 把相邻的「删+增」合并成一处异文，便于人工阅读
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    let di = 0, jj = 0;
    while (k < ops.length && ops[k].type === 'del') { di++; k++; }
    while (k < ops.length && ops[k].type === 'ins') { jj++; k++; }
    if (!di && !jj) { k++; continue; }
    const i0 = op.i, j0 = op.j;
    const coreCh = A.slice(i0, i0 + di).join('') || '（无）';
    const gwdCh = B.slice(j0, j0 + jj).join('') || '（无）';
    let type = di && jj ? '异文' : (di ? 'core多字' : 'core少字');
    // 开篇位置的整段插入，基本都是古文岛把「题记/小序」写进了正文
    if (!di && jj >= 3 && j0 <= 2) type = '题记缺失';
    else if (type === 'core少字' && jj >= 12) type = '题记缺失';
    const note = /^.{1,2}(同|通).{1,2}$/.test(gwdCh) ? '古文岛夹注混入' : (type === 'core少字' && jj >= 2 ? '多字整块，需人工拆看' : '');
    if (type === 'core少字') type = note === '古文岛夹注混入' ? '夹注（伪差异）' : (jj === 1 ? '漏字' : '多字差异');
    rows.push({
      title: c.title, author: c.author, coreId: c.id, gwdId: g.id, type,
      ctx: di ? fmt(A, i0, di) : fmt(B, j0, jj),
      coreCh, gwdCh,
      note,
      coreLine: c.lines.join(''),
      gwdLine: g.text.replace(/\n/g, ''),
    });
  }
}

// 未覆盖
const missing = core.filter(c => !pool.some(p => p.core.id === c.id));

// ---------- 输出 ----------
fs.writeFileSync(path.join(OUT, 'pairs.json'), JSON.stringify(pool.map(p => ({ coreId: p.core.id, title: p.core.title, author: p.core.author, gwdId: p.gwd.id, gwdTitle: p.gwd.title })), null, 1));
fs.writeFileSync(path.join(OUT, 'missing.tsv'),
  ['篇目\t作者\tcore_id'].concat(missing.map(c => [c.title, c.author, c.id].join('\t'))).join('\n'));

const tsv = ['篇目\t作者\t类型\t上下文（【】为差异字）\tcore\t古文岛\t备注\tcore_id\t古文岛_id']
  .concat(rows.map(r => [r.title, r.author, r.type, r.ctx, r.coreCh, r.gwdCh, r.note, r.coreId, r.gwdId].join('\t'))).join('\n');
fs.writeFileSync(path.join(OUT, 'diff.tsv'), tsv);

for (const r of rows) {
  const k = r.title + ' / ' + r.author;
  if (!perPoem.has(k)) perPoem.set(k, []);
  perPoem.get(k).push(r);
}

const frag = (r) => `${r.title}／${r.author}｜${r.ctx.replace(/【([^】]*)】/, '<b class="hl">【$1】</b>')}｜古：${r.gwdCh}`;
const pick = t => rows.filter(r => r.type === t);
const order = ['漏字', '多字差异', 'core多字', '题记缺失', '异文', '夹注（伪差异）'];
const html = `<!doctype html><meta charset="utf-8"><title>${COLLECTION} 古文岛勘校差异表</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{font:15px/1.75 -apple-system,"Songti SC",Georgia,serif;max-width:1000px;margin:28px auto;padding:0 18px;background:#fbfaf5;color:#222}
h1{font-size:21px;margin-bottom:6px} .sum{color:#666;font-size:13px;margin-bottom:18px}
h2{font-size:16px;margin:26px 0 4px;padding-bottom:4px;border-bottom:1px solid #e4e1d6}
h2 a{font-size:11px;color:#9a9a9a;font-weight:400;text-decoration:none}
table{border-collapse:collapse;width:100%;font-size:13.5px}
td,th{border:1px solid #e6e3d9;padding:4px 8px;text-align:left;vertical-align:top}
th{background:#f3f1e9;font-weight:500} .ctx{font-family:ui-monospace,"Songti SC",monospace}
.hl{color:#b3261e;font-weight:600}
.box{background:#fff7f2;border:1px solid #f0d8c8;border-radius:6px;padding:10px 14px;margin:12px 0 24px}
.box ul{margin:6px 0;padding-left:20px}
</style>
<h1>${COLLECTION}：本地版 vs 古文岛</h1>
<div class="sum">本地 ${core.length} 篇｜古文岛配对到 ${pool.length} 篇｜完全一致 ${sameCount} 篇｜有差异 ${perPoem.size} 篇 / ${rows.length} 处｜未覆盖 ${missing.length} 篇<br>
类型统计：${order.filter(t => pick(t).length).map(t => `${t} ${pick(t).length}`).join('｜')}</div>
${pick('漏字').length ? `<div class="box"><b>一、大概率是漏字（单字缺失，共 ${pick('漏字').length} 处）</b><ul>${pick('漏字').map(r => `<li>${frag(r)}</li>`).join('')}</ul></div>` : ''}
${pick('多字差异').length ? `<div class="box" style="background:#fdfaf0;border-color:#eee0b8"><b>二、多字差异（需人工拆看，共 ${pick('多字差异').length} 处）</b><ul>${pick('多字差异').map(r => `<li>${frag(r)}</li>`).join('')}</ul></div>` : ''}
${pick('题记缺失').length ? `<div class="box" style="background:#f6f8fb;border-color:#d9e2ef"><b>三、题记／小序缺失（共 ${pick('题记缺失').length} 处，古文岛把词序写进正文，本地没收）</b><ul>${pick('题记缺失').map(r => `<li>${frag(r)}</li>`).join('')}</ul></div>` : ''}
${[...perPoem.entries()].map(([k, rs]) => `<h2>${k} <a href="https://www.gushiwen.cn/shiwenv_${rs[0].gwdId}.aspx" target="_blank">古文岛原文</a></h2>
<table><tr><th style="width:96px">类型</th><th>上下文（【】＝差异处）</th><th style="width:80px">core</th><th style="width:80px">古文岛</th><th style="width:110px">备注</th></tr>
${rs.map(r => `<tr><td>${r.type}</td><td class="ctx">${r.ctx.replace(/【([^】]*)】/, '<b class="hl">【$1】</b>')}</td><td>${r.coreCh}</td><td>${r.gwdCh}</td><td style="color:#8a6d3b">${r.note}</td></tr>`).join('')}</table>`).join('')}
${missing.length ? `<h2>古文岛未覆盖（${missing.length} 篇）</h2><div class="sum">${missing.map(c => c.title + '／' + c.author).join('、')}</div>` : ''}
`;
fs.writeFileSync(path.join(OUT, 'diff.html'), html);

console.log(`一致 ${sameCount}｜有差异 ${perPoem.size} 篇 / ${rows.length} 处｜未覆盖 ${missing.length}`);
console.log(`输出目录 ${OUT}`);
