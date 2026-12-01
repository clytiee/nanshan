// 子夜星「明四杰 + 杨慎」别集 → 并入「诗集」/「词集」池
// 依赖：sources/ziyexing/<book>/（fetch-ming4.mjs 抓取）
// 用法：node scripts/build-ming4.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const SRC = 'sources/ziyexing';
const SIZE = 200;
const DRY = process.argv.includes('--dry');

const BOOKS = [
  { dir: 'liuji-shi', pool: 'shiji', collection: '刘基诗集', author: '刘基', dynasty: '明', genre: '诗' },
  { dir: 'liuji-ci', pool: 'ciji', collection: '刘基词集', author: '刘基', dynasty: '明', genre: '词' },
  { dir: 'gaoqi-shi', pool: 'shiji', collection: '高启诗集', author: '高启', dynasty: '明', genre: '诗' },
  { dir: 'gaoqi-ci', pool: 'ciji', collection: '高启词集', author: '高启', dynasty: '明', genre: '词' },
  { dir: 'yangji', pool: 'shiji', collection: '杨基诗选集', author: '杨基', dynasty: '明', genre: '诗' },
  { dir: 'xuben', pool: 'shiji', collection: '徐贲诗选集', author: '徐贲', dynasty: '明', genre: '诗' },
  { dir: 'zhangyu', pool: 'shiji', collection: '张羽诗选集', author: '张羽', dynasty: '明', genre: '诗' },
  { dir: 'yangshen-shi', pool: 'shiji', collection: '杨慎诗选集', author: '杨慎', dynasty: '明', genre: '诗' },
  { dir: 'yangshen-ci', pool: 'ciji', collection: '杨慎词集', author: '杨慎', dynasty: '明', genre: '词' },
];

const TUNES = JSON.parse(fs.readFileSync(path.join(DATA, 'tune-patterns.json'), 'utf8')).tunes;

const norm = s => s
  .replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  .replace(/&[a-z]+;/g, ' ')
  .replace(/,/g, '，').replace(/;/g, '；').replace(/:/g, '：').replace(/\?/g, '？').replace(/!/g, '！')
  .replace(/[ \t\u3000]+/g, ' ')
  .trim();

const htmlToLines = html => html
  .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/\s*<br\s*\/?>\s*(?:<br\s*\/?>\s*)+/gi, '\n¶\n')   // 连续换行＝分段，组诗靠它分首
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|td|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .split('\n').map(norm).filter(Boolean);

const NOISE = [
  /^【[^】]*】/, /^·子夜星网站/, /^古代诗词/, /^〔共\d+頁〕/, /^\d+$/,
  /^(上一頁|下一頁|返回第一頁|关闭窗口|打印文章|子夜星网站)/, /^Personal Website/,
  /^根据原《/, /^[元金明宋]/, /^\S+诗(赋)?集$|^\S+词集$/, /^\[?[A-Za-z ]+\]?$/,
  /^◎/, /^·.{1,6}·$/, /^（?\d{3,4}[－-]\d{3,4}）?$/, /^子夜星/,
  /^\d+\s*上一頁/, /^\d+\s*下一頁/, /^-{2,}/, /^\(?\s*\d{3,4}[－—-]\d{3,4}\s*\)?$/,
  /^[﹙(（]?\d{3,4}[－—\-–~～]\d{3,4}[？?]?[﹚)）]?$/,     // 生卒年：﹙1311－1375﹚
  /^\S{1,6}(简介|小传)$/, /^\d+\s*第一頁/, /^\d+\s*返回第一頁/,
  // 明人别集特有的页眉/卷首/附录残留
  /^◇/, /子夜星网站/, /^根据/, /^〔[^〕]{2,14}〕$/, /^诗选集凡|^编选诗凡|^诗集\S*卷/,
  /(考略|年谱|事略|概况|小传|年表)$/, /^四库全书/, /^附?有关资料/, /^(文\/|\(文\/)/,
  /^(关闭窗口|打印文章|返回目录|返回)/, /^卷[一二三四五六七八九十]+$/,
];
const isNoise = s => NOISE.some(re => re.test(s));

const CN = n => {
  const d = '零一二三四五六七八九';
  const cn = x => x < 10 ? d[x] : x < 20 ? '十' + (x % 10 ? d[x % 10] : '')
    : x < 100 ? d[Math.floor(x / 10)] + '十' + (x % 10 ? d[x % 10] : '') : String(x);
  return cn(n);
};
const hasPunct = s => /[，。？！；]/.test(s);
const clauses = s => (s.match(/[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g) || []).map(x => x.trim()).filter(Boolean);

/** 把一段文本按词牌格律切成片；无格律数据时退化为整片 */
function splitByPattern(text, tune) {
  const pat = TUNES[tune];
  const wpl = pat?.wordsPerLine;
  const st = pat?.stanzas;
  const chars = text.replace(/[，。；：？！、·“”「」（）()\s]/g, '');
  if (!wpl || !st || wpl.reduce((a, b) => a + b, 0) !== chars.length) return null;
  // 记录每个字后面跟着的标点，切分时贴回
  const marks = [];
  for (const ch of text) {
    if (/[，。；：？！、]/.test(ch)) { if (marks.length) marks[marks.length - 1] += ch; }
    else if (!/[\s·“”「」（）()]/.test(ch)) marks.push('');
  }
  const out = [];
  let i = 0;
  for (const n of wpl) {
    out.push(chars.slice(i, i + n).split('').map((c, k) => c + (marks[i + k] || '')).join(''));
    i += n;
  }
  const stanzas = [];
  let j = 0;
  for (const n of st) { stanzas.push(out.slice(j, j + n)); j += n; }
  return stanzas.length ? stanzas : null;
}

const items = [];
const report = [];

for (const book of BOOKS) {
  const dir = path.join(SRC, book.dir);
  const pages = JSON.parse(fs.readFileSync(path.join(dir, 'pages.json'), 'utf8'));
  // 有些书的目录页本身就是卷一正文，作为首页纳入
  const pageFiles = [];
  const idxFile = path.join(dir, '_index.htm');
  if (fs.existsSync(idxFile)) {
    const lines = htmlToLines(fs.readFileSync(idxFile, 'utf8'));
    if (lines.filter(hasPunct).length >= 8) pageFiles.push('_index.htm');
  }
  for (const p of pages) pageFiles.push(path.basename(p));
  const before = items.length;
  let tune = '', subtitle = '', body = [], title = '';
  let author = book.author;
  let bioMode = false;
  let group = '';                 // 「（N首）」组标题，用于拼「其一/其二」
  let groupSub = false;           // 组内已经出现过「其一/其二」
  let noteMode = false;           // 【注】附录
  let seqNo = 0;                  // 无「其一」标注的组诗，靠空行分首并自动编号

  const flush = () => {
    if (!title || !body.length) { body = []; tune = ''; subtitle = ''; return; }
    const text = body.join('');
    let stanzas = null, note = '';
    if (book.genre === '词') {
      const name = tune || title;
      stanzas = splitByPattern(text, name);
      if (!stanzas) {
        // 词牌后常跟题序：逐行剥掉，直到字数与格律吻合
        for (let k = 1; k <= Math.min(4, body.length - 1); k++) {
          const rest = body.slice(k).join('');
          const got = splitByPattern(rest, name);
          if (got) { stanzas = got; note = body.slice(0, k).join(''); break; }
        }
      }
      if (!stanzas) stanzas = [clauses(text)];
    } else {
      stanzas = [clauses(text)];
    }
    const fullTitle = book.genre === '词' ? (subtitle ? `${tune}·${subtitle}` : tune || title) : title;
    const lines = stanzas.flat();
    const prose = book.genre === '诗' && lines.length > 4
      && lines.filter(l => l.length > 20).length / lines.length > 0.6;   // 散文/序跋
    const cifu = book.genre === '诗'
      && lines.filter(l => /兮/.test(l)).length / lines.length > 0.3;    // 辞赋体
    const keep = (book.genre === '词' || !/赋/.test(fullTitle)) && !prose && !cifu
      && !/^卷[一二三四五六七八九十]/.test(fullTitle) && !/^\(?\s*\d/.test(fullTitle);
    if (fullTitle && lines.length && keep) {
      items.push({
        id: crypto.createHash('sha1').update(`${book.collection}|${fullTitle}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
        title: fullTitle, author, dynasty: book.dynasty, genre: book.genre, collection: book.collection,
        pool: book.pool,
        ...(book.genre === '词' ? { rhythmic: (tune || fullTitle).split('·')[0] } : {}),
        ...(note ? { titleNote: note, note } : {}),
        lines, stanzas,
      });
    }
    body = []; tune = ''; subtitle = '';
  };

  for (const p of pageFiles) {
    const file = path.join(dir, path.basename(p));
    if (!fs.existsSync(file)) continue;
    for (const t of htmlToLines(fs.readFileSync(file, 'utf8'))) {
      if (/(简介|小传)$/.test(t) && t.length <= 10) { bioMode = true; continue; }
      if (/^(【注】|〔注〕|注[：:])/.test(t)) { noteMode = true; continue; }
      if (isNoise(t)) continue;
      if (t === '¶') {                        // 段间空行：无标注的组诗在此分首
        const numbered = book.genre === '诗' && /[一二三四五六七八九十百千]+首$/.test(title) && !groupSub;
        if (body.length && numbered) {
          seqNo += 1;
          const base = title;
          title = `${base}·${CN(seqNo)}`;
          flush();
          title = base;
        }
        continue;
      }
      if (!hasPunct(t)) {
        bioMode = false; noteMode = false;
        if (t.length > 24) continue;          // 长串无标点多为页眉残留
        if (book.genre === '词') {
          const base = t.replace(/[（(]?[一二三四五六七八九十百千]+首[)）]?$/, '').trim();   // 词牌(二首)/词牌七首 → 词牌
          const isTune = TUNES[t] || TUNES[base];
          if (isTune) {                                                       // 已知词牌
            flush(); title = t; group = base; tune = TUNES[base] ? base : t; continue;
          }
          if (/^其[一二三四五六七八九十百]+$/.test(t) && group) {               // 双调组词的「其二」
            const keep = tune, prevSub = subtitle.replace(/·其[一二三四五六七八九十百]+$/, '');
            flush(); title = `${group}·${t}`; subtitle = prevSub ? `${prevSub}·${t}` : t; tune = keep; continue;
          }
          if (tune && !subtitle && !body.length) { subtitle = t; continue; }   // 词牌后的副题
          flush(); title = t; tune = t; group = base; continue;                // 未知词牌也记住组名，便于「其二」归并
        }
        // 「感怀（十四首）」后的「其一/其二」合并成组标题下的分首
        const HEAD = /[（(][一二三四五六七八九十百]+首[)）]$/;
        const SUB = /^其[一二三四五六七八九十百]+$/;
        if (SUB.test(t) && group) { flush(); title = `${group}·${t}`; groupSub = true; continue; }
        if (group && !groupSub) { flush(); title = `${group}·${t}`; continue; }   // 组诗首篇往往只有小题、没有「其一」
        flush(); title = t; seqNo = 0;
        group = HEAD.test(t) ? t.replace(HEAD, '') : '';
        groupSub = false;
        continue;
      }
      if (bioMode || noteMode) {              // 作者简介/注释：长散句、生卒年，跳过
        if (hasPunct(t) || t.length > 14 || /\d{3,4}\s*年/.test(t) || /^\D{0,4}\d{3,4}/.test(t)) continue;
        bioMode = noteMode = false;
      }
      body.push(t);
    }
  }
  flush();
  const n = items.length - before;
  const byTune = {};
  if (book.genre === '词') for (const it of items.slice(before)) byTune[it.rhythmic] = (byTune[it.rhythmic] || 0) + 1;
  report.push(`${book.collection}（${book.dynasty}）：${n} 首`);
}

console.log(report.join('\n'));
console.log('合计', items.length, '首');

const noPat = items.filter(it => it.genre === '词' && it.stanzas.length === 1);
console.log('词中未能按格律分片', noPat.length, '/', items.filter(it => it.genre === '词').length);
{
  const c = {};
  for (const it of noPat) { const k = it.rhythmic + (TUNES[it.rhythmic] ? '' : '（无格律）'); c[k] = (c[k] || 0) + 1; }
  console.log('  前十个：', Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}:${v}`).join(' '));
  for (const it of noPat.filter(x => TUNES[x.rhythmic]).slice(0, 3)) {
    const wpl = (TUNES[it.rhythmic]?.wordsPerLine || []).reduce((a, b) => a + b, 0);
    const n = it.lines.join('').replace(/[，。；：？！、·“”「」（）()\s]/g, '').length;
    console.log(`  样本《${it.title}》格律${wpl}字/实${n}字: ${it.lines.join('').slice(0, 40)}`);
  }
}
const odd = items.filter(it => it.title.length > 26 || /^[a-z0-9]/i.test(it.title));
console.log('标题可疑', odd.length, odd.slice(0, 3).map(x => x.title).join(' / '));

if (DRY) {
  for (const b of BOOKS.map(x => x.collection)) {
    const mine = items.filter(x => x.collection === b);
    const avg = mine.length ? (mine.reduce((s, x) => s + x.lines.length, 0) / mine.length).toFixed(1) : '-';
    console.log(`\n### ${b}  ${mine.length} 首  平均 ${avg} 句`);
    for (const it of mine.slice(0, 3)) console.log(`  《${it.title}》 ${it.lines.join('').slice(0, 46)}`);
    // 可疑：标题像页眉/小传/卷次，或长句占比过高
    const sus = mine.filter(it => /简介|小传|传$|卷|页|目录|整理|原《|序$/.test(it.title)
      || it.lines.join('').length > 1200 || it.lines.some(l => l.length > 40));
    console.log('  可疑', sus.length, sus.slice(0, 5).map(x => x.title).join(' / '));
  }
  if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, items.map(x => JSON.stringify(x)).join('\n'));
  process.exit(0);
}

/* ---------- 并入池 ---------- */
const readPool = key => {
  const dir = path.join(DATA, key);
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};

const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));

for (const poolKey of ['shiji', 'ciji']) {
  const mine = items.filter(it => it.pool === poolKey);
  if (!mine.length) continue;
  const dir = path.join(DATA, poolKey);
  const existing = readPool(poolKey);
  const books = new Set(mine.map(it => it.collection));
  const kept = existing.filter(it => !books.has(it.collection));
  const seen = new Set();
  const merged = [];
  for (const it of [...kept, ...mine]) {
    const { pool, ...data } = it;               // pool 只是分组标记，不写进池
    const k = `${data.collection}|${data.title}|${(data.lines || [])[0]}`;
    if (seen.has(k)) continue;
    seen.add(k); merged.push(data);
  }
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
  const shards = [];
  for (let i = 0; i < merged.length; i += SIZE) {
    const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
    fs.writeFileSync(path.join(dir, name), merged.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    shards.push(`${poolKey}/${name}`);
  }
  const collections = {};
  for (const it of merged) collections[it.collection] = (collections[it.collection] || 0) + 1;
  const meta = index.pools.find(p => p.key === poolKey);
  meta.count = merged.length;
  meta.shards = shards;
  meta.collections = collections;
  console.log(`${poolKey}：${existing.length} → ${merged.length} 首 / ${shards.length} 片`);
}
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
console.log('index.total =', index.total);
