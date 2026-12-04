// 抓取「识典古籍」（shidianguji.com）的整卷正文，存原始 HTML 供解析。
// 用法：node scripts/fetch-shidianguji.mjs --book=SDZJ0286 --chapter=1k0r23nj23p55 --slug=dongpoci [--force]
//   --book/--chapter 取自页面地址 /book/<book>/chapter/<chapter>?version=<n>
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const BOOK = arg('book');
const CHAPTER = arg('chapter');
const SLUG = arg('slug', CHAPTER);
const VERSION = arg('version', '17');
const FORCE = process.argv.includes('--force');

if (!BOOK || !CHAPTER) {
  console.error('用法：node scripts/fetch-shidianguji.mjs --book=SDZJ0286 --chapter=1k0r23nj23p55 --slug=dongpoci');
  process.exit(1);
}

const DIR = 'sources/shidianguji/raw';
const OUT = path.join(DIR, `${BOOK}-${SLUG}.html`);
fs.mkdirSync(DIR, { recursive: true });

const POOL = arg('pool');
const COLL = arg('collection');

if (fs.existsSync(OUT) && !FORCE) {
  console.log(`已存在 ${OUT}（加 --force 重抓）`);
  if (POOL && COLL) {
    const { setNotes } = await import('./lib/collection-notes.mjs');
    const notes = screenHtml(fs.readFileSync(OUT, 'utf8'));
    setNotes(POOL, COLL, notes, 'fetch');
    if (notes.length) console.log(`审核提示 ${notes.length} 条：${notes.join('；')}`);
  }
  process.exit(0);
}

const URL_ = `https://www.shidianguji.com/book/${BOOK}/chapter/${CHAPTER}?version=${VERSION}`;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9',
};

let html = '';
let has = false;
// 偶尔会返回客户端渲染的空壳（<<1MB 且无 chapter-reader），重试几次再判定失败
for (let attempt = 1; attempt <= 4 && !has; attempt++) {
  const res = await fetch(URL_, { headers: HEADERS });
  if (!res.ok) {
    console.error(`HTTP ${res.status} ${URL_}${attempt < 4 ? ' 重试…' : ''}`);
    if (attempt === 4) process.exit(1);
    await new Promise((r) => setTimeout(r, 1200));
    continue;
  }
  html = await res.text();
  has = html.includes('<article class="chapter-reader"');
  if (!has) {
    console.warn(`第 ${attempt} 次取到空壳（${(html.length / 1024).toFixed(0)}KB），重试…`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}
if (!has) {
  console.error(`正文未命中，可能需登录/改版/章节不对；未写入 ${OUT}`);
  process.exit(1);
}
fs.writeFileSync(OUT, html, 'utf8');

// 登记来源页，供收录检查台（scripts/qa-server.mjs）展示：--pool=池key --collection=集名

/* ---------- 抓取期异常体检：结果写进集子的审核提示，检查台用红字展示 ---------- */
function screenHtml(src) {
  const out = [];
  const art = src.match(/<article class="chapter-reader">([\s\S]*?)<\/article>/);
  const text = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  const body = art ? art[1] : '';
  const h2 = [...body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map(m => text(m[1])).filter(Boolean);
  const ps = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(m => text(m[1])).filter(Boolean);
  const h5 = (body.match(/<h5\b/g) || []).length;
  const h6 = (body.match(/<h6\b/g) || []).length;
  const kb = src.length / 1024;
  // 有「下一篇」说明这本书按卷/宫调拆成多页，单页段落少是正常的
  const paged = /下一篇/.test(src);

  if (h2.length && COLL && !h2[0].includes(COLL) && !COLL.includes(h2[0])) {
    out.push(`页面书名「${h2[0]}」与集名「${COLL}」不符，确认抓的是同一本`);
  }
  if (/目录/.test(h2[0] || '')) out.push('该章疑似「目录」页，不是正文');
  if (kb < 80) out.push(`正文体积偏小（${kb.toFixed(0)}KB），可能只抓到部分内容`);
  if (ps.length && ps.length < 20 && !paged) out.push(`正文段落仅 ${ps.length} 段，可能不全`);
  if (!ps.some(t => /^[宋元明清]?[\u4e00-\u9fa5]{2,4}$/.test(t)) && !paged) out.push('未找到作者行，作者按构建脚本配置写入');
  if (h5 && h5 < 5 && !paged) out.push(`词牌标目仅 ${h5} 个，疑似章节不全`);
  // 「又」出现在正文段落里而不是 h6：判定规则能用，但说明站点排版不统一
  const inlineAgain = ps.filter(t => /^又[\s，。、：]?/.test(t)).length;
  if (inlineAgain && !h6) out.push(`${inlineAgain} 处「又」写在正文段落里（无 h6），已按段首「又」切分`);
  else if (inlineAgain) out.push(`${inlineAgain} 处「又」写在正文段落里，已一并处理`);
  return out;
}

let screenNotes = [];
try { screenNotes = screenHtml(html); } catch (e) { screenNotes = [`抓取后自检失败：${e.message}`]; }

if (POOL && COLL) {
  const regPath = path.join('governance', 'source-pages.json');
  let reg = {};
  try { reg = JSON.parse(fs.readFileSync(regPath, 'utf8')); } catch {}
  reg[POOL] = reg[POOL] || {};
  reg[POOL][COLL] = { site: '识典古籍', page: URL_, raw: OUT.split(path.sep).join('/'), book: BOOK, chapter: CHAPTER, version: VERSION, fetchedAt: new Date().toISOString().slice(0, 10) };
  fs.mkdirSync('governance', { recursive: true });
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2), 'utf8');
  console.log(`已登记来源页 ${POOL} / ${COLL}`);
  const { setNotes } = await import('./lib/collection-notes.mjs');
  setNotes(POOL, COLL, screenNotes, 'fetch');
  if (screenNotes.length) console.log(`审核提示 ${screenNotes.length} 条：${screenNotes.join('；')}`);
}
console.log(`${OUT}  ${(html.length / 1024).toFixed(0)}KB  正文${has ? '命中' : '未命中（可能需要登录/改版）'}`);
