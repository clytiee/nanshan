#!/usr/bin/env node
// 解析 fetch-guwendao.mjs 抓到的列表页，输出统一 NDJSON 源数据。
// 用法：node scripts/parse-guwendao.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'sources/guwendao-xianqin';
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
  // 每条从 zhengwen<ID> 开始，到工具条结束；标签块在工具条之后、下一条之前
  const re = /<div id="zhengwen([0-9a-f]+)">([\s\S]*?)<div class="tool">/g;
  let m;
  while ((m = re.exec(html))) {
    const [, id, block] = m;
    const title = strip((block.match(/<b>([\s\S]*?)<\/b>/) || [])[1] || '');
    const src = (block.match(/<p class="source">([\s\S]*?)<\/p>/) || [])[1] || '';
    const author = strip((src.match(/<a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '');
    const dynasty = strip((src.match(/〔([^〕]*)〕/) || [])[1] || '') || '先秦';
    const contson = (block.match(/<div class="contson"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
    const lines = htmlToLines(contson);

    // tags 位于本条目的工具条之后，取到下一条 zhengwen 或分页表单为止
    const tail = html.slice(m.index + m[0].length);
    const seg = tail.split(/<div id="zhengwen|id="FromPage"/)[0];
    const tagBlock = (seg.match(/<div class="tag">([\s\S]*?)<\/div>/) || [])[1] || '';
    const tags = [...tagBlock.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g)]
      .map(x => strip(x[1])).filter(Boolean);

    if (!title || !lines.length) { bad++; continue; }
    if (seen.has(id)) continue;
    seen.add(id);

    // 体裁：站方标签优先，换行标签兜底。长篇诗经用 <p> 分段、部分散文反用 <br>，
    // 只看换行会把《七月》《正月》误判成散文、把《兼爱》误判成诗。
    const hasTag = re => tags.some(t => re.test(t));
    let genre;
    if (hasTag(/楚辞/) || /屈原|宋玉|离骚|九歌|九章|天问|招魂|九辩|远游|大招/.test([title, author].join(''))) genre = '楚辞';
    else if (hasTag(/诗经|古诗|诗词大会|辞赋|歌谣|民谣|民歌|乐歌|祝辞|颂歌|哀歌|长诗|古体/)) genre = '诗';
    else if (hasTag(/文言文|古文观止|史传文|论说文|议论文|公文|说理|论述|理论/)) genre = '文';
    else {
      // 兜底：诗词单行短，散文即使按 <br> 分行也是整段长句
      const avg = lines.reduce((s, x) => s + x.length, 0) / lines.length;
      genre = /<br/i.test(contson) && avg <= 30 ? '诗' : '文';
    }

    items.push({
      id,
      title,
      author,
      dynasty,
      genre,
      collection: '先秦诗文',
      ...(tags.length ? { tags } : {}),
      url: `https://www.gushiwen.cn/shiwenv_${id}.aspx`,
      lines,
    });
  }
}

fs.writeFileSync(OUT, items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');

const byGenre = {}, byLines = { over: 0, kept: 0 };
const tagCount = {};
const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);
for (const it of items) {
  byGenre[it.genre] = (byGenre[it.genre] || 0) + 1;
  // 与 build.mjs 一致：正文按句读切句后再看是否超过 maxLines 80
  if (it.lines.flatMap(splitClauses).length > 80) byLines.over++; else byLines.kept++;
  for (const t of it.tags || []) tagCount[t] = (tagCount[t] || 0) + 1;
}
console.log(`页面 ${files.length} 个，解析 ${items.length} 篇（解析失败 ${bad}）→ ${OUT}`);
console.log('体裁', JSON.stringify(byGenre));
console.log('切句后 >80 行（构建时按 rules.maxLines 剔除）', byLines.over, '首；可入库', byLines.kept, '首');
console.log('常见标签', Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 15));
console.log('样例', JSON.stringify(items[0], null, 2).slice(0, 700));
