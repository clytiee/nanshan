// 抓取新增词集原文（典藏网 / 古诗文网）到 sources/ciji-add/
// 用法：node scripts/fetch-ciji-additions.mjs
import fs from 'node:fs';
import path from 'node:path';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36' };
const OUT = 'sources/ciji-add';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return await r.text();
}

/* 典藏网：书籍目录页 → 章节列表，排除提要/序/跋 */
async function diancang(bookId, dir, skip = /提要|序|跋|目录/) {
  const home = await get(`https://www.diancang.xyz/shicixiqu/${bookId}/`);
  const chapters = [...home.matchAll(new RegExp(`href="https://www\\.diancang\\.xyz/shicixiqu/${bookId}/(\\d+)\\.html"[^>]*>([^<]{1,40})<`, 'g'))]
    .map(m => ({ id: m[1], title: m[2].trim() }))
    .filter(c => !skip.test(c.title));
  const d = path.join(OUT, dir);
  fs.mkdirSync(d, { recursive: true });
  for (const [i, c] of chapters.entries()) {
    const f = path.join(d, `${c.id}.html`);
    if (fs.existsSync(f) && fs.statSync(f).size > 500) continue;
    fs.writeFileSync(f, await get(`https://www.diancang.xyz/shicixiqu/${bookId}/${c.id}.html`));
    console.log(`${dir} [${i + 1}/${chapters.length}] ${c.title}`);
    await sleep(900);
  }
  fs.writeFileSync(path.join(d, 'chapters.json'), JSON.stringify(chapters, null, 1));
}

/* 古诗文网：书籍目录页 → 章节页 */
async function gushiwen(bookId, dir, skip = /叙|序|提要|跋|目录|补卷/) {
  const home = await get(`https://www.gushiwen.cn/guwen/book_${bookId}.aspx`);
  const chapters = [...home.matchAll(/href="\/guwen\/bookv_([0-9a-f]+)\.aspx"[^>]*>([^<]*)</g)]
    .map(m => ({ id: m[1], title: m[2].trim() }))
    .filter(c => !skip.test(c.title));
  const d = path.join(OUT, dir);
  fs.mkdirSync(d, { recursive: true });
  for (const [i, c] of chapters.entries()) {
    const f = path.join(d, `${c.id}.html`);
    if (fs.existsSync(f) && fs.statSync(f).size > 500) continue;
    fs.writeFileSync(f, await get(`https://www.gushiwen.cn/guwen/bookv_${c.id}.aspx`));
    console.log(`${dir} [${i + 1}/${chapters.length}] ${c.title}`);
    await sleep(800);
  }
  fs.writeFileSync(path.join(d, 'chapters.json'), JSON.stringify(chapters, null, 1));
}

await gushiwen('c32bcb6bbc93', 'huajianji');
await diancang('9854', 'zunqianji', /跋|序/);
await diancang('16604', 'dongshan');
await diancang('10211', 'xishang', /提要|序|跋|目录/);
await diancang('9092', 'shanzhong');
console.log('done');
