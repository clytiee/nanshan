// v3：修正数据口径后重做字频 + 篇幅分析
// 修正项：
//   1. 标题以 ">>" 开头的条目（生平概略等散文）丢弃
//   2. 正文夹带赏析/注释的条目（行首 数字+《 或 注释|赏析|译文）剔除，不参与统计
//   3. 曲只算小令：行数 > 30 判为套数，排除
//   4. 诗按「每句字数 × 句数」分体：乐府 / 绝句 / 律诗 / 排律(≤20句) / 四言 / 杂言古诗 / 长诗(13–40句) / 组诗(>40句)
// 输出 analysis/char-frequency-poetry.v3.json，旧文件不动
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'extension/data';
const OUT = 'analysis/char-frequency-poetry.v3.json';
const KEEP_GENRE = new Set(['诗', '词', '曲', '楚辞', '赋', '七言绝句', '七言律诗', '五言绝句', '五言律诗']);
const MAX_LINE = 60;      // 单行超过 60 字视为文章/夹带注释
const TAO = 30;           // 曲：>30 行判套数
const PAI_LU_MAX = 20;    // 排律上限句数

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ndjson')) files.push(p);
  }
})(ROOT);

const strip = s => s.replace(/[，。、；：？！…—“”‘’（）《》〈〉·「」『』,.;:?!()\[\]"]/g, '');
// 只判「有没有夹带赏析/注释」：行首 数字+《 或 注释/赏析/译文 等标题
const isPoemBody = lines => !lines.some(s => /^\d+[《（(]/.test(s) || /^(注释|赏析|译文|简析|评解|集评|校注)[：:]/.test(s));

function classifyShi(lines, collection, tags) {
  const n = lines.length;
  const lens = lines.map(s => strip(s).length).filter(x => x > 0);
  if (!lens.length) return '待判';
  const c = new Map();
  for (const x of lens) c.set(x, (c.get(x) || 0) + 1);
  let best = 0, bn = 0;
  for (const [x, v] of c) if (v > bn) { bn = v; best = x; }
  const uniform = bn / lens.length >= 0.8;
  const join = (collection || '') + (tags || []).join('');
  if (/乐府/.test(join)) return '乐府诗';
  if (!uniform) return n > 40 ? '组诗' : n >= 13 ? '长诗' : '杂言古诗';
  if (n === 4 && (best === 5 || best === 7)) return `${best === 5 ? '五' : '七'}言绝句`;
  if (n === 8 && (best === 5 || best === 7)) return `${best === 5 ? '五' : '七'}言律诗`;
  if (n > 8 && n % 2 === 0 && (best === 5 || best === 7) && n <= PAI_LU_MAX) return `${best === 5 ? '五' : '七'}言排律`;
  if (best === 4) return '四言诗';
  if (n > 40) return '组诗';
  if (n >= 13) return '长诗';
  return '杂言古诗';
}

const stat = new Map();
const genreCount = new Map();
const formCount = new Map();
const dropped = { mark: 0, genre: 0, longline: 0, annotation: 0, taoqu: 0 };
const samples = { mark: [], annotation: [], taoqu: [] };
const works = [];   // 每首的篇幅信息

for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const line of txt.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const title = o.title || '';
    const genre = o.genre || '';
    const lines = o.lines || [];

    if (title.startsWith('>>')) { dropped.mark++; if (samples.mark.length < 5) samples.mark.push(title); continue; }
    if (genre && !KEEP_GENRE.has(genre)) { dropped.genre++; continue; }
    if (!lines.length) { dropped.longline++; continue; }
    const maxLine = Math.max(...lines.map(s => s.length));
    if (maxLine > MAX_LINE) { dropped.longline++; continue; }

    if (genre === '曲' && lines.length > TAO) {
      dropped.taoqu++;
      if (samples.taoqu.length < 8) samples.taoqu.push(`${lines.length}行 ${title}`);
      continue;
    }
    if (!isPoemBody(lines)) {
      dropped.annotation++;
      if (samples.annotation.length < 5) samples.annotation.push(`${o.collection}|${title}`);
      continue;
    }

    const body = [o.preface || '', ...lines].join('');
    if (!body) continue;
    const bodyChars = strip(body).length;
    if (bodyChars < 8) { dropped.longline++; continue; }

    let form = genre || '诗';
    if (genre === '诗' || /绝句|律诗/.test(genre)) form = classifyShi(lines, o.collection, o.tags);
    else if (genre === '曲') form = '小令';
    else if (genre === '词') form = '词';
    else if (genre === '楚辞') form = '楚辞';
    else if (genre === '赋') form = '赋';

    genreCount.set(genre || '诗', (genreCount.get(genre || '诗') || 0) + 1);
    formCount.set(form, (formCount.get(form) || 0) + 1);
    works.push({ id: o.id, title, author: o.author || '', collection: o.collection || '', form, lines: lines.length, chars: bodyChars });

    const local = new Map();
    for (const ch of body) {
      const c = ch.codePointAt(0);
      if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) local.set(ch, (local.get(ch) || 0) + 1);
    }
    for (const [ch, n] of local) {
      let s = stat.get(ch);
      if (!s) { s = { docs: 0, total: 0, max: 0, title: '' }; stat.set(ch, s); }
      s.docs++; s.total += n;
      if (n > s.max) { s.max = n; s.title = title; }
    }
  }
}

// ---------- 篇幅分析 ----------
const chars = works.map(w => w.chars).sort((a, b) => a - b);
const q = p => chars[Math.min(chars.length - 1, Math.floor(chars.length * p))];
const mean = chars.reduce((a, b) => a + b, 0) / chars.length;

// 直方图：对数分箱，从 8 字到 4000 字
const HIST_MIN = Math.log10(8), HIST_MAX = Math.log10(4000), BINS = 26;
const hist = Array.from({ length: BINS }, (_, i) => ({
  from: Math.round(10 ** (HIST_MIN + i * (HIST_MAX - HIST_MIN) / BINS)),
  to: Math.round(10 ** (HIST_MIN + (i + 1) * (HIST_MAX - HIST_MIN) / BINS)),
  count: 0
}));
for (const w of works) {
  const v = Math.log10(Math.min(4000, Math.max(8, w.chars)));
  const i = Math.min(BINS - 1, Math.floor((v - HIST_MIN) / (HIST_MAX - HIST_MIN) * BINS));
  hist[i].count++;
}

// 1D k-means（在对数长度上），k=5，分位数初始化
function kmeans(values, k, iters = 60) {
  const sorted = [...values].sort((a, b) => a - b);
  let cen = Array.from({ length: k }, (_, i) => sorted[Math.floor((i + 0.5) / k * sorted.length)]);
  const assign = new Array(values.length).fill(0);
  for (let t = 0; t < iters; t++) {
    let moved = 0;
    for (let i = 0; i < values.length; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) { const d = Math.abs(values[i] - cen[j]); if (d < bd) { bd = d; best = j; } }
      if (assign[i] !== best) { assign[i] = best; moved++; }
    }
    const sum = new Array(k).fill(0), cnt = new Array(k).fill(0);
    for (let i = 0; i < values.length; i++) { sum[assign[i]] += values[i]; cnt[assign[i]]++; }
    for (let j = 0; j < k; j++) if (cnt[j]) cen[j] = sum[j] / cnt[j];
    if (!moved) break;
  }
  return { cen, assign };
}
const logs = works.map(w => Math.log10(w.chars));
const K = 5;
const { assign } = kmeans(logs, K);
const clusters = Array.from({ length: K }, (_, j) => {
  const idx = works.map((w, i) => i).filter(i => assign[i] === j);
  const ws = idx.map(i => works[i]).sort((a, b) => a.chars - b.chars);
  if (!ws.length) return null;
  const cs = ws.map(w => w.chars), ls = ws.map(w => w.lines).sort((a, b) => a - b);
  const mid = ws.map(w => w.form).sort();
  const mode = mid.length ? mid[Math.floor(mid.length / 2)] : '';
  const fc = new Map();
  for (const w of ws) fc.set(w.form, (fc.get(w.form) || 0) + 1);
  return {
    id: j,
    min: cs[0], max: cs[cs.length - 1],
    median: cs[Math.floor(cs.length / 2)],
    linesMedian: ls[Math.floor(ls.length / 2)],
    count: ws.length,
    share: ws.length / works.length,
    formTop: mode,
    forms: [...fc].sort((a, b) => b[1] - a[1]).slice(0, 4),
    samples: ws.filter((_, i) => i % Math.max(1, Math.floor(ws.length / 3)) === 0).slice(0, 3).map(w => w.title)
  };
}).filter(Boolean).sort((a, b) => a.min - b.min);

const rows = [...stat.entries()]
  .filter(([, s]) => s.docs >= 2)
  .map(([ch, s]) => [ch, s.docs, s.total, s.max, s.title])
  .sort((a, b) => b[2] - a[2]);

const data = {
  builtAt: new Date().toISOString().slice(0, 10),
  scope: '诗词歌赋（排除文章、夹带赏析的条目、曲中套数、非作品条目）',
  poems: works.length,
  charKinds: stat.size,
  totalChars: works.reduce((a, w) => a + w.chars, 0),
  genres: [...genreCount].sort((a, b) => b[1] - a[1]),
  forms: [...formCount].sort((a, b) => b[1] - a[1]),
  dropped,
  length: {
    min: chars[0], max: chars[chars.length - 1], mean: +mean.toFixed(1),
    p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9), p99: q(0.99),
    hist, clusters
  },
  rows
};
fs.mkdirSync('analysis', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(data));

console.log(`作品 ${data.poems} 首 / 字数 ${data.totalChars} / 字种 ${data.charKinds}`);
console.log('剔除：', JSON.stringify(dropped));
console.log('  样例 mark', samples.mark.join(' / '));
console.log('  样例 annotation', samples.annotation.join(' / '));
console.log('  样例 套数', samples.taoqu.slice(0, 5).join(' / '));
console.log('体裁：', data.genres.map(([k, v]) => `${k} ${v}`).join(' / '));
console.log('诗体：', data.forms.map(([k, v]) => `${k} ${v}`).join(' / '));
console.log(`篇幅：min ${chars[0]} / p25 ${q(0.25)} / 中位 ${q(0.5)} / p75 ${q(0.75)} / p90 ${q(0.9)} / max ${chars[chars.length - 1]}`);
console.log('聚类（字数区间 / 条数 / 占比 / 中位句数 / 典型体裁）:');
clusters.forEach(c => console.log(`  ${c.min}–${c.max} 字 | ${c.count} (${(c.share * 100).toFixed(1)}%) | ${c.linesMedian} 句 | ${c.formTop} | ${c.samples.join('、')}`));
console.log(`JSON ${(fs.statSync(OUT).size / 1024).toFixed(0)}KB`);
console.log('\n字频前 10：', rows.slice(0, 10).map(r => `${r[0]}(${r[2]})`).join(' '));
