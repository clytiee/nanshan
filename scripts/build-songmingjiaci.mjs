// 识典古籍「宋名家词」→ 新池 songmingjiaci（设置页归入「词集」分类）
// 用法：
//   node scripts/build-songmingjiaci.mjs            解析 + 写池
//   node scripts/build-songmingjiaci.mjs --dry      只解析，打印统计
// 依赖：先 node scripts/fetch-shidianguji.mjs 抓 raw HTML 到 sources/shidianguji/raw/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPool, finalizeIndex } from './lib/shards.mjs';

const DATA = 'extension/data';
const KEY = 'songmingjiaci';
const DRY = process.argv.includes('--dry');

// 每本书：识典古籍的 book/chapter id、集名、作者（整书统一）、朝代
const BOOKS = [
  { book: 'SDZJ0286', slug: 'dongpoci', collection: '东坡词', author: '苏轼', dynasty: '宋' },
  { book: 'SDZJ0286', slug: 'shangucí', collection: '山谷词', author: '黄庭坚', dynasty: '宋' },
  { book: 'SDZJ0286', slug: 'zhuyuci', collection: '珠玉词', author: '晏殊', dynasty: '宋' },
  { book: 'SDZJ0286', slug: 'liuyici', collection: '六一词', author: '欧阳修', dynasty: '宋' },
  { book: 'SDZJ0286', slug: 'dongtangci', collection: '东堂词', author: '毛滂', dynasty: '宋' },
  { book: 'SDZJ0286', slug: 'fangwengci', collection: '放翁词', author: '陆游', dynasty: '宋' },
  {
    book: 'SDZJ0286', slug: 'jiaxuanci', collection: '稼轩词', author: '辛弃疾', dynasty: '宋',
    // 稼轩词（一）（二）两卷，每卷一章
    chapters: [
      { chapter: '1k0r24ajmud56', slug: 'jiaxuanci' },
      { chapter: '1mdn8o0kpggff', slug: 'jiaxuanci-02' },
    ],
  },
  {
    book: 'SDZJ0286', slug: 'lezhangji', collection: '乐章集', author: '柳永', dynasty: '宋',
    // 乐章集按宫调分成多段，各段一页；第一段（正宫）就是「乐章集」本章
    chapters: [
      { chapter: '1k0r23xiq0ffq', slug: 'lezhangji' },
      { chapter: '1k0r23xiq14py', slug: 'lezhangji-02' },
      { chapter: '1k0r23xiq1hd2', slug: 'lezhangji-03' },
      { chapter: '1k0r23xkdsdgb', slug: 'lezhangji-04' },
      { chapter: '1k0r23xkdsq3f', slug: 'lezhangji-05' },
      { chapter: '1k0r23xkdt2qj', slug: 'lezhangji-06' },
      { chapter: '1k0r23xkdtfdn', slug: 'lezhangji-07' },
      { chapter: '1k0r23xkdts0r', slug: 'lezhangji-08' },
      { chapter: '1k0r23xkdu4nv', slug: 'lezhangji-09' },
      { chapter: '1k0r23xkduhaz', slug: 'lezhangji-10' },
      { chapter: '1k0r23xkduty3', slug: 'lezhangji-11' },
      { chapter: '1k0r23xkdv6l7', slug: 'lezhangji-12' },
      { chapter: '1k0r23xkdvj8b', slug: 'lezhangji-13' },
      { chapter: '1k0r23xkdvvvf', slug: 'lezhangji-14' },
      { chapter: '1k0r23xkdw8ij', slug: 'lezhangji-15' },
      { chapter: '1k0r23xkdwl5n', slug: 'lezhangji-16' },
      { chapter: '1k0r23xkdwxsr', slug: 'lezhangji-17' },
      { chapter: '1k0r23xkdxafv', slug: 'lezhangji-18' },
      { chapter: '1k0r23xkdxn2z', slug: 'lezhangji-19' },
      { chapter: '1k0r23xkdxzq3', slug: 'lezhangji-20' },
      { chapter: '1k0r23xkdycd7', slug: 'lezhangji-21' },
      { chapter: '1k0r23xkdyp0b', slug: 'lezhangji-22' },
      { chapter: '1k0r23xkdz1nf', slug: 'lezhangji-23' },
      { chapter: '1k0r23xmo70v9', slug: 'lezhangji-24' },
    ],
  },
];

const strip = s => s
  .replace(/<br\s*\/?>/g, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/[\u200b-\u200f\ufeff]/g, '');

/** 按句读切行：标点留在句尾，与词集池既有口径一致 */
function toLines(text) {
  return text
    .split(/(?<=[。！？；，、：])/u)
    .map(s => s.trim())
    .filter(Boolean);
}

/** 有些书把同调数首粘进一个 <p>，只用「。又」分隔（乐章集《斗百花》三首）。
 *  判定从严：段长 >200 字，且每个「。又」后的起句长度与段首起句一致，才认为是新一首。 */
function splitGlued(text) {
  if (text.length <= 200 || !text.includes('。又')) return [text];
  const headLen = (text.split(/[。！？，、；：]/)[0] || '').length;
  const parts = text.split('。又');
  if (parts.length < 2) return [text];
  for (const p of parts.slice(1)) {
    const lead = (p.split(/[。！？，、；：]/)[0] || '').length;
    if (lead !== headLen) return [text];
  }
  return parts;
}

/** 解析一整卷：h2 书名、首个 <p> 作者行、h5 词牌、h6「又」、p 正文 */
function parseBook(html, conf) {
  const art = html.match(/<article class="chapter-reader">([\s\S]*?)<\/article>/);
  if (!art) throw new Error('没找到 chapter-reader，页面结构可能变了');
  const nodes = [...art[1].matchAll(/<(h2|h5|h6|p)\b[^>]*>([\s\S]*?)<\/\1>/g)];
  const items = [];
  let tune = '';
  let again = false;          // 上一个标题是「又」：本首沿用词牌名，标注为「又」
  let author = conf.author;
  let dynasty = conf.dynasty;
  let head = '';
  let buf = [];               // 一首词可能由多个 <p>（上下片）组成，攒到下一个标题再落条

  const flush = () => {
    if (tune && buf.length) {
      const lines = toLines(buf.join(''));
      if (lines.length) {
        items.push({
          title: tune,
          titleNote: again ? '又' : '',
          rhythmic: tune,
          author,
          dynasty,
          genre: '词',
          collection: conf.collection,
          book: head || conf.collection,
          lines,
        });
      }
    }
    buf = [];
  };

  for (const [, tag, inner] of nodes) {
    const text = strip(inner).trim();
    if (!text) continue;
    if (tag === 'h2') { head = text; continue; }
    if (tag === 'p' && /^[宋元明清]?[\u4e00-\u9fa5]{2,4}$/.test(text) && !items.length && !buf.length && !tune) {
      // 「宋苏轼」这类作者行
      const m = text.match(/^([宋元明清])?([\u4e00-\u9fa5]{2,4})$/);
      if (m) { dynasty = m[1] || dynasty; author = m[2]; continue; }
    }
    if (tag === 'h5') { flush(); if (text === '又') { again = true; continue; } tune = text; again = false; continue; }
    if (tag === 'h6') { flush(); if (!tune && text !== '又') tune = text; again = true; continue; }
    // 正文段落：继续累加当前这一首
    if (!tune) continue;
    if (text === '又') { flush(); again = true; continue; }   // 段落里单独一个「又」=新一首的界标
    let body = text;
    // 少数书把「又」写在段落开头而不是 <h6>（东坡词有 11 处），当作新一首的界标
    if (/^又[\s，。、：]?/.test(body)) {
      flush();
      again = true;
      body = body.replace(/^又[\s，。、：]?/, '');
      if (!body) continue;
    }
    const pieces = splitGlued(body);
    for (let k = 0; k < pieces.length; k++) {
      if (k > 0) { flush(); again = true; }
      if (pieces[k].trim()) buf.push(pieces[k].trim());
    }
  }
  flush();
  return items;
}

/* ---------- 解析期异常体检：写进集子的审核提示，检查台红字展示 ---------- */
function screenBook(items, conf, dupCount) {
  const out = [];
  // 列出涉及的具体词条，避免审核人只知道条数不知道是哪几首
  const names = (arr, cap = 12) => {
    const m = new Map();
    for (const i of arr) {
      const k = i.title + (i.titleNote ? '（又）' : '');
      m.set(k, (m.get(k) || 0) + 1);
    }
    const all = [...m.entries()];
    const shown = all.slice(0, cap).map(([k, n]) => (n > 1 ? `${k}×${n}` : k));
    return shown.join('、') + (all.length > cap ? ` 等 ${all.length} 个词牌` : '');
  };
  const bad = items.filter(i => !/^[\u3400-\u4DBF\u4E00-\u9FFF\u{20000}-\u{2FFFF}·]+$/u.test(i.title));
  if (bad.length) out.push(`${bad.length} 条标题含非汉字：${names(bad)}`);
  const ext = [...new Set(items.filter(i => /[\u{20000}-\u{2FFFF}]/u.test(i.title)).map(i => i.title))];
  if (ext.length) out.push(`${ext.length} 个词牌含扩展区生僻字（源站写法，未必是错）：${ext.slice(0, 3).join('、')}`);
  const short = items.filter(i => i.lines.join('').length < 18);
  if (short.length) out.push(`${short.length} 首正文不足 18 字，疑残篇：${names(short)}`);
  const long = items.filter(i => i.lines.length > 26);
  if (long.length) out.push(`${long.length} 首超过 26 行，疑两首粘连未拆：${names(long)}`);
  const longLine = items.filter(i => i.lines.some(l => l.length > 60));
  if (longLine.length) out.push(`${longLine.length} 首含超长句（>60 字），疑正文粘在一起：${names(longLine)}`);
  // 同一首里同一句重复出现且相隔较远：多半是两种异文被源站粘进一段
  const repeat = items.filter(i => {
    const seen = new Map();
    return i.lines.some((l, idx) => {
      if (l.length < 4) return false;
      if (!seen.has(l)) { seen.set(l, idx); return false; }
      return idx - seen.get(l) >= 3;
    });
  });
  if (repeat.length) out.push(`${repeat.length} 首内有隔行重复的句子，疑异文粘连：${names(repeat)}`);
  if (dupCount) out.push(`${dupCount} 首与同集内容完全相同，已去重（源站可能重收）`);
  const again = items.filter(i => i.titleNote === '又').length;
  if (again > items.length * 0.85) out.push(`「又」占 ${again}/${items.length} 首，切分规则存疑`);
  return out;
}

/* ---------- 解析全部 ---------- */
const all = [];
const report = [];
const parsed = [];
for (const conf of BOOKS) {
  const parts = conf.chapters || [{ chapter: conf.chapter, slug: conf.slug }];
  const items = [];
  for (const p of parts) {
    const f = path.join('sources/shidianguji/raw', `${conf.book}-${p.slug}.html`);
    if (!fs.existsSync(f)) { console.error(`缺 ${f}，先跑 fetch-shidianguji.mjs`); process.exit(1); }
    items.push(...parseBook(fs.readFileSync(f, 'utf8'), conf));
  }
  report.push({ collection: conf.collection, 首: items.length, 词牌: new Set(items.map(i => i.title)).size });
  parsed.push({ conf, items });
  all.push(...items);
  // 落一份解析中间件，便于治理时按来源核对
  const dir = path.join('sources/shidianguji', conf.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify(items, null, 1));
}

/* ---------- 去重 + id ---------- */
// 书末的毛晋跋 / 「某词终」混进了末首正文，这里切出来放到 postscript，不占正文
const TAIL_MARKERS = ['泽民自叙：', '古虞毛晋记', '古虞毛音记', '东堂词终', '珠玉词，终', '同叔，', '放翁词终'];
for (const it of all) {
  const idx = it.lines.findIndex((l, i) => i >= 8 && TAIL_MARKERS.some(m => l.includes(m)));
  if (idx > 0) {
    it.postscript = it.lines.slice(idx).join('');
    it.lines = it.lines.slice(0, idx);
  }
}
const seen = new Set();
const kept = [];
for (const it of all) {
  const first = it.lines[0] || '';
  // 去重键用全文：同词牌同首句但内容不同的，是两首（如「满庭芳·归去来兮」有两稿）
  const key = `${it.collection}|${it.title}|${it.author}|${it.lines.join('')}`;
  if (seen.has(key)) continue;
  seen.add(key);
  kept.push({
    id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10),
    title: it.title,
    titleNote: it.titleNote || undefined,
    author: it.author,
    dynasty: it.dynasty,
    genre: it.genre,
    collection: it.collection,
    rhythmic: it.rhythmic,
    lines: it.lines,
    postscript: it.postscript || undefined,
    // 词不写 stanzas：分阕由词牌模板（tune-lines.js）决定，写了只会把正文复制一份
  });
}

console.table(report);
console.log(`合计 ${kept.length} 首（去重前后 ${all.length}）`);

// 每本的审核提示（覆盖写，异常消失自动清掉）
const { setNotes } = await import('./lib/collection-notes.mjs');
for (const { conf, items } of parsed) {
  const keptN = kept.filter(k => k.collection === conf.collection).length;
  const notes = screenBook(items, conf, items.length - keptN);
  setNotes(KEY, conf.collection, notes, 'parse');
  console.log(`审核提示 ${conf.collection}：${notes.length ? notes.join('；') : '无'}`);
}
if (DRY) process.exit(0);

/* ---------- 建池 ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
let meta = index.pools.find(p => p.key === KEY);
if (!meta) {
  meta = { key: KEY, label: '宋名家词', enabled: true, count: 0, shards: [], collections: {}, collectionShards: {} };
  // 放在「诗集」池之前的词类位置：紧跟 ciji 之后
  const at = index.pools.findIndex(p => p.key === 'ciji');
  index.pools.splice(at >= 0 ? at + 1 : index.pools.length, 0, meta);
}
const group = index.groups.find(g => g.key === 'ciji');
if (group && !group.pools.includes(KEY)) group.pools.push(KEY);

// 每本集子独立成片（不足 200 首也是一本一片），不把余数扔进混合 _tail 片
const res = applyPool(index, DATA, KEY, kept, { perCollection: true });
const total = finalizeIndex(index, DATA);
console.log(`写入 ${KEY}：${res.count} 首 / ${res.shards.length} 片；分类「词集」共 ${group ? group.pools.length : 0} 个池；全库 ${total} 首`);
