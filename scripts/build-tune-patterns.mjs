#!/usr/bin/env node
// 从全宋词语料统计词牌句读模板，产出 extension/data/tune-patterns.json 与回测报告
// 用法：node scripts/build-tune-patterns.mjs
// 阕边界靠 scripts/tune-stanzas.tsv 手工填（词牌<TAB>各阕行数，如 "4,5"），本脚本只做行数校验
import fs from 'node:fs';

const SRC = 'extension/data/songci';
const OUT_JSON = 'extension/data/tune-patterns.json';
const OUT_REPORT = 'scripts/tune-patterns-report.md';
const OUT_TSV = 'scripts/tune-stanzas.tsv';
const MAX_PATTERNS = 6;

const cleanLen = s => s.replace(/[，。；：？！、…·—""''《》（）]/g, '').length;
const endOf = s => (/[。！？]$/.test(s) ? 'S' : /[，、；：]$/.test(s) ? 'C' : 'S');

const items = fs.readdirSync(SRC).filter(f => f.endsWith('.ndjson')).sort()
  .flatMap(f => fs.readFileSync(`${SRC}/${f}`, 'utf8').split('\n').filter(Boolean).map(JSON.parse));

const tunes = new Map();
for (const it of items) {
  const tune = it.rhythmic;
  if (!tune || tune === '失调名') continue;
  const sig = it.lines.map(l => cleanLen(l) + endOf(l)).join('/');
  if (!/^[0-9SC/]+$/.test(sig)) continue;
  if (!tunes.has(tune)) tunes.set(tune, new Map());
  const m = tunes.get(tune);
  m.set(sig, (m.get(sig) || 0) + 1);
}

// 手工阕结构（可选文件）
const stanzaMap = new Map();
if (fs.existsSync(OUT_TSV)) {
  for (const line of fs.readFileSync(OUT_TSV, 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [tune, shape] = line.split('\t');
    if (!tune || !shape || !shape.trim()) continue;
    const parts = shape.split(/[,，\s]+/).filter(Boolean).map(Number);
    if (parts.every(n => Number.isInteger(n) && n > 0)) stanzaMap.set(tune.trim(), parts);
  }
}

const out = { version: 1, source: SRC, builtAt: new Date().toISOString(), tuneCount: 0, tunes: {} };
const rows = [];
const warns = [];

for (const [tune, m] of [...tunes].sort((a, b) => {
  const ta = [...a[1].values()].reduce((x, y) => x + y, 0);
  const tb = [...b[1].values()].reduce((x, y) => x + y, 0);
  return tb - ta;
})) {
  const samples = [...m.values()].reduce((a, b) => a + b, 0);
  const patterns = [...m].sort((a, b) => b[1] - a[1]).slice(0, MAX_PATTERNS)
    .filter(([, n]) => n >= 2 || m.size === 1)
    .map(([p, n]) => ({ p, n }));
  if (!patterns.length) continue;

  const main = patterns[0];
  const lines = main.p.split('/').length;
  const chars = main.p.split('/').reduce((a, seg) => a + parseInt(seg, 10), 0);
  const shape = stanzaMap.get(tune) || null;

  if (shape) {
    const sum = shape.reduce((a, b) => a + b, 0);
    if (sum !== lines) warns.push(`${tune}: 手工阕结构 ${shape.join('+')}=${sum} 行，主模板 ${lines} 行，不吻合，已忽略`);
  }

  out.tunes[tune] = {
    samples,
    patterns,
    stanzaLines: shape && shape.reduce((a, b) => a + b, 0) === lines ? shape : null,
  };
  rows.push({ tune, samples, ratio: main.n / samples, lines, chars, patterns: patterns.length, shape: out.tunes[tune].stanzaLines });
}
out.tuneCount = Object.keys(out.tunes).length;
fs.mkdirSync('extension/data', { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(out), 'utf8');

/* ---------- 报告 ---------- */
const covered = rows.reduce((a, r) => a + r.samples, 0);
const sum = rows.reduce((a, r) => a + r.samples, 0);
const ratioBuckets = [0.95, 0.9, 0.8, 0.6, 0.3];
const md = [];
md.push('# 词牌断句模板回测\n');
md.push(`- 语料：全宋词 ${items.length} 首，统计词牌 ${out.tuneCount} 个，可用条目 ${sum} 首`);
md.push(`- 输出：\`${OUT_JSON}\`（每词牌最多 ${MAX_PATTERNS} 个模板，n=2 起保留）`);
md.push('');
md.push('## 主模板一致率分档\n');
md.push('| 阈值 | 词牌数 | 覆盖条目 | 覆盖率 |');
md.push('| --- | --- | --- | --- |');
for (const th of ratioBuckets) {
  const sel = rows.filter(r => r.ratio >= th);
  md.push(`| ≥${Math.round(th * 100)}% | ${sel.length} | ${sel.reduce((a, r) => a + r.samples, 0)} | ${Math.round(sel.reduce((a, r) => a + r.samples, 0) / sum * 100)}% |`);
}
md.push('');
md.push('## Top 60 词牌\n');
md.push('| 词牌 | 样本 | 主模板占比 | 行数 | 总字数 | 候选模板 | 主模板 | 阕结构 |');
md.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of rows.slice(0, 60)) {
  md.push(`| ${r.tune} | ${r.samples} | ${Math.round(r.ratio * 100)}% | ${r.lines} | ${r.chars} | ${r.patterns} | ${out.tunes[r.tune].patterns[0].p} | ${r.shape ? r.shape.join('+') : ''} |`);
}
const noFit = [];
for (const [tune, m] of tunes) {
  const def = out.tunes[tune];
  if (!def) continue;
  for (const p of m.keys()) {
    if (!def.patterns.some(x => x.p === p)) { noFit.push(tune + ' ' + p); break; }
  }
}
md.push('');
md.push(`## 另有 ${noFit.length} 个词牌存在未进入候选的少数模板（多为异体/添字），这些作品会退回原文标点\n`);
md.push(noFit.slice(0, 40).map(s => '- ' + s).join('\n'));
if (warns.length) {
  md.push('\n## 阕结构校验警告\n');
  md.push(warns.map(w => '- ' + w).join('\n'));
}
fs.writeFileSync(OUT_REPORT, md.join('\n'), 'utf8');

/* ---------- 待填 TSV ---------- */
if (!fs.existsSync(OUT_TSV)) {
  const lines = ['# 词牌\t各阕行数（逗号分隔，如 4,5）\t主模板行数\t样本数'];
  for (const r of rows.slice(0, 120)) lines.push(`${r.tune}\t\t${r.lines}\t${r.samples}`);
  fs.writeFileSync(OUT_TSV, lines.join('\n') + '\n', 'utf8');
}

console.log(`词牌 ${out.tuneCount} 个，覆盖条目 ${sum} 首`);
console.log(rows.slice(0, 12).map(r => `${r.tune} ${r.samples}首 主模板${Math.round(r.ratio * 100)}% ${r.lines}行/${r.chars}字`).join('\n'));
console.log(`报告：${OUT_REPORT}`);
console.log(`待填阕结构：${OUT_TSV}`);
if (warns.length) console.log('警告：\n' + warns.join('\n'));
