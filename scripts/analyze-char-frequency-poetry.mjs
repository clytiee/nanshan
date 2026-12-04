// 字频分析（诗词歌赋卷）：排除文章，只统计诗 / 词 / 曲 / 楚辞 / 赋
// 旧版 char-frequency.json / .html 保留不动，本脚本另存 v2
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'extension/data';
const OUT = 'analysis/char-frequency-poetry.v2.json';

const KEEP_GENRE = new Set(['诗', '词', '曲', '楚辞', '赋', '七言绝句', '七言律诗', '五言绝句', '五言律诗']);
// 文章过滤：被误标成「诗」的论、记、书、序等，往往一行就是几百字
const MAX_LINE = 60;


const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ndjson')) files.push(p);
  }
})(ROOT);

const stat = new Map();
const genreCount = new Map();
const dropped = { genre: 0, prose: 0 };
const droppedSamples = [];
let poems = 0, totalChars = 0;
const lens = [];

for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const line of txt.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const genre = o.genre || '';
    if (genre && !KEEP_GENRE.has(genre)) { dropped.genre++; continue; }
    const lines = o.lines || [];
    if (!lines.length) { dropped.prose++; continue; }
    const maxLine = Math.max(...lines.map(s => s.length));
    const mean = lines.join('').length / lines.length;
    if (maxLine > MAX_LINE) {
      dropped.prose++;
      if (droppedSamples.length < 12) droppedSamples.push(`${genre}|${o.collection}|${o.title}|最长行${maxLine}`);
      continue;
    }
    const body = [o.preface || '', ...lines].join('');
    if (!body) continue;
    poems++;
    totalChars += body.length;
    genreCount.set(genre || '诗', (genreCount.get(genre || '诗') || 0) + 1);
    const local = new Map();
    for (const ch of body) {
      const c = ch.codePointAt(0);
      if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) local.set(ch, (local.get(ch) || 0) + 1);
    }
    lens.push(local.size);
    for (const [ch, n] of local) {
      let s = stat.get(ch);
      if (!s) { s = { docs: 0, total: 0, max: 0, title: '' }; stat.set(ch, s); }
      s.docs++; s.total += n;
      if (n > s.max) { s.max = n; s.title = o.title || ''; }
    }
  }
}

const rows = [...stat.entries()]
  .filter(([, s]) => s.docs >= 2)
  .map(([ch, s]) => [ch, s.docs, s.total, s.max, s.title])
  .sort((a, b) => b[2] - a[2]);

lens.sort((a, b) => a - b);
const data = {
  builtAt: new Date().toISOString().slice(0, 10),
  scope: '诗词歌赋（排除文章）',
  poems,
  charKinds: stat.size,
  totalChars,
  avgDistinct: +(lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(1),
  medianDistinct: lens[Math.floor(lens.length / 2)],
  genres: [...genreCount].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v]),
  dropped,
  rows
};
fs.mkdirSync('analysis', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(data));

console.log(`作品 ${poems} 首，字数 ${totalChars}，字种 ${stat.size}`);
console.log(`每首平均 ${data.avgDistinct} 个不同字，中位 ${data.medianDistinct}`);
console.log(`剔除：非诗词体裁 ${dropped.genre} 条，长行疑似文章 ${dropped.prose} 条`);
console.log('剔除样例：'); droppedSamples.forEach(s => console.log('  ' + s));
console.log('体裁分布：', data.genres.map(([k, v]) => `${k} ${v}`).join(' / '));
console.log(`JSON ${(fs.statSync(OUT).size / 1024).toFixed(0)}KB，表 ${rows.length} 行`);
const byDup = [...rows].filter(r => r[1] >= 200).sort((a, b) => b[2] / b[1] - a[2] / a[1]);
console.log('\n总次数前 10：', rows.slice(0, 10).map(r => `${r[0]}(${r[2]})`).join(' '));
console.log('篇内重复度前 10：', byDup.slice(0, 10).map(r => `${r[0]}(${(r[2] / r[1]).toFixed(1)}×)`).join(' '));
