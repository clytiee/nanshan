#!/usr/bin/env node
// 精选集「宋词三百首」 vs 古文岛版 差异表
// 用法：node scripts/diff-songsan.mjs
import fs from 'node:fs';
import path from 'node:path';

const CORE_DIR = 'extension/data/core';
const GWD = 'sources/guwendao-songsan/items.json';
const OUT_DIR = 'sources/guwendao-songsan';
const COLLECTION = '宋词三百首';

const isCJK = ch => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
const cjk = s => [...s].filter(isCJK).join('');
const normTitle = t => t.replace(/[·・].*$/, '').replace(/[（(].*?[）)]/g, '').trim();

const core = [];
for (const f of fs.readdirSync(CORE_DIR).filter(f => f.endsWith('.ndjson'))) {
  for (const line of fs.readFileSync(path.join(CORE_DIR, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    if (o.collection === COLLECTION) core.push(o);
  }
}
const gwd = JSON.parse(fs.readFileSync(GWD, 'utf8'));
console.log(`core 篇目 ${core.length}，古文岛 ${gwd.length}`);

const byAuthor = new Map();
for (const it of gwd) {
  if (!byAuthor.has(it.author)) byAuthor.set(it.author, []);
  byAuthor.get(it.author).push(it);
}

function pick(c) {
  const cands = byAuthor.get(c.author) || [];
  const t = normTitle(c.title);
  const exact = cands.filter(x => normTitle(x.title) === t);
  if (exact.length) return exact[0];
  const pre = cands.filter(x => normTitle(x.title).startsWith(t) || t.startsWith(normTitle(x.title)));
  if (pre.length) return pre.sort((a, b) => normTitle(b.title).length - normTitle(a.title).length)[0];
  // 同作者、正文高度重合的兜底
  const a = cjk(c.lines.join(''));
  let best = null, bestScore = 0;
  for (const x of cands) {
    const b = cjk(x.text);
    let hit = 0;
    for (let i = 0; i + 6 <= a.length; i += 3) if (b.includes(a.slice(i, i + 6))) hit++;
    if (hit > bestScore) { bestScore = hit; best = x; }
  }
  return bestScore >= 3 ? best : null;
}

// LCS 级差异
function diff(a, b) {
  const A = [...a], B = [...b];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push({ type: 'del', i, j });
    else ops.push({ type: 'ins', i, j });
    if (ops.length > 60) break;
  }
  while (i < n) { ops.push({ type: 'del', i, j }); i++; }
  while (j < m) { ops.push({ type: 'ins', i, j }); j++; }
  return { ops, A, B };
}

const rows = [];
const matched = new Set();
let same = 0, diffCount = 0, missing = 0;

for (const c of core) {
  const g = pick(c);
  if (!g) { missing++; rows.push({ type: '古文岛缺此篇', title: c.title, author: c.author, ctx: '', coreTxt: c.lines.join(''), gwdTxt: '', id: c.id }); continue; }
  matched.add(g.id);
  const a = cjk(c.lines.join(''));
  const b = cjk(g.text);
  if (a === b) { same++; continue; }
  diffCount++;
  const { ops, A, B } = diff(a, b);
  for (const op of ops) {
    const ctxC = A.slice(Math.max(0, op.i - 7), op.i).join('') + '【' + (A[op.i] || '∅') + '】' + A.slice(op.i + 1, op.i + 8).join('');
    if (op.type === 'del') {
      rows.push({ type: 'core多字', title: c.title, author: c.author, ctx: ctxC, coreTxt: A[op.i], gwdTxt: '（无）', id: c.id, gwdId: g.id });
    } else {
      const ch = B[op.j] || '∅';
      rows.push({ type: 'core少字', title: c.title, author: c.author, ctx: B.slice(Math.max(0, op.j - 7), op.j).join('') + '【' + ch + '】' + B.slice(op.j + 1, op.j + 8).join(''), coreTxt: '（无）', gwdTxt: ch, id: c.id, gwdId: g.id });
    }
  }
}

const gwdOnly = gwd.filter(x => !matched.has(x.id));
const extra = [...new Set(rows.map(r => r.type))];

// TSV
const tsv = ['篇目\t作者\t差异类型\t上下文（【】为差异字）\tcore\t古文岛\tcore_id']
  .concat(rows.map(r => [r.title, r.author, r.type, r.ctx, r.coreTxt, r.gwdTxt, r.id].join('\t')))
  .join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'diff.tsv'), tsv);

// 按篇汇总
const perPoem = new Map();
for (const r of rows) {
  const k = r.title + ' / ' + r.author;
  if (!perPoem.has(k)) perPoem.set(k, []);
  perPoem.get(k).push(r);
}
const html = `<!doctype html><meta charset="utf-8"><title>宋词三百首 勘校差异表</title>
<style>
body{font:15px/1.7 -apple-system,"Songti SC",serif;max-width:1080px;margin:32px auto;padding:0 20px;background:#fbfaf6;color:#222}
h1{font-size:22px} .sum{color:#666;margin-bottom:20px}
h2{font-size:17px;margin:28px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin-bottom:8px;font-size:14px}
td,th{border:1px solid #e2e0d8;padding:5px 8px;vertical-align:top;text-align:left}
th{background:#f2f0e8} .t{color:#a33} .ctx{font-family:ui-monospace,monospace;font-size:13px}
</style>
<h1>宋词三百首：本地版 vs 古文岛</h1>
<div class="sum">core ${core.length} 篇｜完全一致 ${same} 篇｜有差异 ${diffCount} 篇｜古文岛未匹配 ${missing} 篇｜共 ${rows.length} 处差异</div>
${[...perPoem.entries()].map(([k, rs]) => `<h2>${k}${rs[0].gwdId ? ` <a href="https://www.gushiwen.cn/shiwenv_${rs[0].gwdId}.aspx" target="_blank" style="font-size:12px;color:#888">原文</a>` : ''}</h2>
<table><tr><th style="width:80px">类型</th><th>上下文</th><th style="width:110px">core</th><th style="width:110px">古文岛</th></tr>
${rs.map(r => `<tr><td>${r.type}</td><td class="ctx">${r.ctx.replace(/【([^】]*)】/, '<b class="t">【$1】</b>')}</td><td>${r.coreTxt}</td><td>${r.gwdTxt}</td></tr>`).join('')}
</table>`).join('')}
${gwdOnly.length ? `<h2>古文岛有、本地三百首无（${gwdOnly.length} 篇）</h2><div class="sum">${gwdOnly.map(x => x.title + '/' + x.author).join('、')}</div>` : ''}
`;
fs.writeFileSync(path.join(OUT_DIR, 'diff.html'), html);

console.log(`一致 ${same}｜有差异 ${diffCount} 篇 / ${rows.length} 处｜古文岛缺 ${missing}｜古文岛多 ${gwdOnly.length}`);
console.log('差异类型：', extra.join('、'));
console.log(`输出：${OUT_DIR}/diff.tsv 与 diff.html`);
