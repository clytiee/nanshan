#!/usr/bin/env node
// 解析 fetch-yuanqu300.mjs 抓到的列表页，输出统一 NDJSON 源数据。
// 用法：node scripts/parse-yuanqu300.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'sources/yuanqu300';
const RAW = path.join(ROOT, 'raw');
const OUT = path.join(ROOT, 'poems.ndjson');

const NAMED = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…',
  middot: '·', mdash: '—', ndash: '–', times: '×', divide: '÷',
};
function decode(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m; }
      catch { return m; }
    }
    return NAMED[e] ?? m;
  });
}
const strip = s => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** contson 内的正文：<br> 与 <p> 都是分段边界，其余标签一律丢弃 */
function htmlToLines(html) {
  return decode(html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);
}

const files = fs.readdirSync(RAW).filter(f => /^list-\d{3}\.html$/.test(f)).sort();
const items = [];
const seen = new Set();
let bad = 0;

for (const f of files) {
  const html = fs.readFileSync(path.join(RAW, f), 'utf8');
  const re = /<div id="zhengwen([0-9a-f]+)">([\s\S]*?)<div class="tool">/g;
  let m;
  while ((m = re.exec(html))) {
    const [, id, block] = m;
    const title = strip((block.match(/<b>([\s\S]*?)<\/b>/) || [])[1] || '');
    const src = (block.match(/<p class="source">([\s\S]*?)<\/p>/) || [])[1] || '';
    const author = strip((src.match(/<a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '');
    const dynasty = strip((src.match(/〔([^〕]*)〕/) || [])[1] || '') || '元';
    const contson = (block.match(/<div class="contson"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
    const lines = htmlToLines(contson);

    const tail = html.slice(m.index + m[0].length);
    const seg = tail.split(/<div id="zhengwen|id="FromPage"/)[0];
    const tagBlock = (seg.match(/<div class="tag">([\s\S]*?)<\/div>/) || [])[1] || '';
    const tags = [...tagBlock.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g)]
      .map(x => strip(x[1])).filter(Boolean);

    if (!title || !lines.length) { bad++; continue; }
    if (seen.has(id)) continue;
    seen.add(id);

    items.push({
      id,
      title,
      author,
      dynasty,
      genre: '曲',
      collection: '元曲三百首',
      ...(tags.length ? { tags } : {}),
      url: `https://www.gushiwen.cn/shiwenv_${id}.aspx`,
      lines,
    });
  }
}

fs.writeFileSync(OUT, items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');

const byAuthor = {}, tagCount = {};
const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);
let over = 0;
for (const it of items) {
  byAuthor[it.author] = (byAuthor[it.author] || 0) + 1;
  if (it.lines.flatMap(splitClauses).length > 80) over++;
  for (const t of it.tags || []) tagCount[t] = (tagCount[t] || 0) + 1;
}
console.log(`页面 ${files.length} 个，解析 ${items.length} 篇（失败 ${bad}）→ ${OUT}`);
console.log('作者分布', JSON.stringify(Object.entries(byAuthor).sort((a, b) => b[1] - a[1]).slice(0, 12)));
console.log('切句后 >80 行（构建剔除）', over, '首；可入库', items.length - over, '首');
console.log('样例', JSON.stringify(items.slice(0, 2), null, 1).slice(0, 900));
