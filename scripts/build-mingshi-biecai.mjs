// 明诗别裁集（沈德潜选明诗）→ 并入「诗集」池，collection = 明诗别裁集
// 源：中华典藏 https://www.diancang.xyz/shicixiqu/11146/ （12 卷，有标点）
// 用法：node scripts/build-mingshi-biecai.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const RAW = 'sources/mingshi-biecai';
const BOOK = '11146';
const COLLECTION = '明诗别裁集';
const SIZE = 200;
const DRY = process.argv.includes('--dry');
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CLAUSE = /[^，。；：？！]*[，。；：？！]+|[^，。；：？！]+$/g;
const isBody = s => /[，。？！；]/.test(s) && s.replace(/[，。；：？！、·（）\s“”"]/g, '').length >= 4;

const clean = s => s
  .replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”').replace(/&middot;/g, '·')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/[ \t]*([，。；：？！、])[ \t]*/g, '$1').replace(/[ \t]+/g, ' ').trim();

async function get(url) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok) {
        const t = await r.text();
        if (t.length > 2000) return t;
      }
    } catch (e) { /* 重试 */ }
    await sleep(1500);
  }
  throw new Error('抓取失败 ' + url);
}

fs.mkdirSync(RAW, { recursive: true });
const bookPage = await get(`https://www.diancang.xyz/shicixiqu/${BOOK}/`);
const chapters = [...bookPage.matchAll(new RegExp(`href="https://www\\.diancang\\.xyz/shicixiqu/${BOOK}/(\\d+)\\.html"[^>]*>\\s*([^<]{1,20}?)\\s*<`, 'g'))]
  .map(m => ({ id: m[1], title: m[2] }))
  .filter(c => /卷/.test(c.title));
console.log('卷数', chapters.length);

const items = [];
const seen = new Set();
let dropped = 0;

for (const ch of chapters) {
  const file = path.join(RAW, `${ch.id}.html`);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, await get(`https://www.diancang.xyz/shicixiqu/${BOOK}/${ch.id}.html`), 'utf8');
    await sleep(700);
  }
  const html = fs.readFileSync(file, 'utf8');
  const i = html.indexOf('id="content"');
  const area = html.slice(i, html.indexOf('</div>', i));
  const ps = [...area.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map(m => clean(m[1].replace(/<[^>]+>/g, ''))).filter(Boolean);

  let author = '', title = '', body = [];
  const flush = () => {
    const lines = body.flatMap(p => p.match(CLAUSE) || []).map(s => s.trim()).filter(Boolean);
    if (title && lines.length) {
      const stanzas = lines.length % 4 === 0
        ? Array.from({ length: lines.length / 4 }, (_, k) => lines.slice(k * 4, k * 4 + 4))
        : [lines];
      const key = `${title}|${lines[0]}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({
          id: crypto.createHash('sha1').update(`${COLLECTION}|${title}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
          title, author, dynasty: '明', genre: '诗', collection: COLLECTION,
          lines, stanzas,
        });
      } else dropped++;
    }
    body = []; title = '';
  };

  for (const p of ps) {
    const m = p.match(/^【(.+)】$/);
    if (m) { flush(); title = m[1].replace(/[（(][^）)]*[）)]/g, '').trim(); continue; }
    if (/^[（(]/.test(p)) continue;                       // 独立评注
    if (/^(明诗别裁集|钦定四库全书|长洲沈德潜|沈德潜)/.test(p)) continue;
    if (isBody(p)) {
      // 作者小传（「濂字景濂，浦江人。」「省曾字勉之，吴县人。嘉靖…」）与诗话评语
      const bio = p.match(/^([\u4e00-\u9fa5]{0,3})([\u4e00-\u9fa5]{1,2})字[\u4e00-\u9fa5]{1,3}[，,、]/);
      if (bio) { if (!author) author = bio[1]; continue; }
      if (/^(?:[\u4e00-\u9fa5]{2,3})(?:云|曰)[：:，“"]/.test(p)) continue;
      // 小传黏在诗末同一段：「…归轸。王旬字子宣，里居未详。」
      const tail = p.match(/^(.*[。？！])\s*([\u4e00-\u9fa5]{2,4})字[\u4e00-\u9fa5]{1,3}[，,][^，。]{0,24}(?:人|未详|进士|官)[^。]{0,12}。?$/);
      if (tail) { body.push(tail[1].replace(/[（(][^（）()]*[）)]/g, '').trim()); author = tail[2]; continue; }
      if (!title) {                                       // 卷首评语，跳过
        const au = p.match(/^([\u4e00-\u9fa5]{2,4})[\u4e00-\u9fa5]{0,3}字/);
        if (au) author = au[1];
        continue;
      }
      body.push(p.replace(/[（(][^（）()]*[）)]/g, '').trim());
      continue;
    }
    if (p.length <= 4) author = p;                        // 纯作者名行
  }
  flush();
}

const book = items;
console.log(`${COLLECTION} ${book.length} 首（去重 ${dropped}）`);

const readPool = key => {
  const dir = path.join(DATA, key);
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};

const KEY = 'shiji';
const existing = readPool(KEY);
const kept = existing.filter(it => it.collection !== COLLECTION);
const all = [...kept, ...book];
const authors = new Set(book.map(x => x.author).filter(Boolean));
console.log(`诗集池：原有 ${existing.length}，剔除旧版 ${existing.length - kept.length}，新增 ${book.length}，合计 ${all.length}；作者 ${authors.size} 位`);

if (DRY) {
  const noAu = book.filter(x => !x.author);
  console.log('无作者', noAu.length, noAu.slice(0, 5).map(x => x.title).join(' '));
  const paranoid = book.filter(x => /[（(]/.test(x.lines.join('')));
  console.log('正文残留括号', paranoid.length, paranoid.slice(0, 3).map(x => x.title + ':' + x.lines.join('').slice(-30)).join(' | '));
  for (const it of book.slice(0, 3)) console.log(`  ${it.author}《${it.title}》 片${it.stanzas.length} ${it.lines.join('').slice(0, 40)}`);
  process.exit(0);
}

const dir = path.join(DATA, KEY);
for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
const shards = [];
for (let i = 0; i < all.length; i += SIZE) {
  const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
  fs.writeFileSync(path.join(dir, name), all.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  shards.push(`${KEY}/${name}`);
}
const collections = {};
for (const it of all) collections[it.collection] = (collections[it.collection] || 0) + 1;

const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
meta.count = all.length;
meta.shards = shards;
meta.collections = collections;
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log(`写入诗集池 ${all.length} 首 / ${shards.length} 片，index.total=${index.total}`);
