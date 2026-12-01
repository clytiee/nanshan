import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://gj.zdic.net';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
const DIR = 'sources/zdic-shi';
const RAW = path.join(DIR, 'raw');
fs.mkdirSync(RAW, { recursive: true });
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const get = async (u) => {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(u, { headers: UA });
      if (r.ok) return await r.text();
      if (r.status === 404) throw new Error('404 ' + u);
      await wait(1500 * (i + 1));
    } catch (e) {
      if (String(e).includes('404')) throw e;
      await wait(1500 * (i + 1));
    }
  }
  throw new Error('fetch failed ' + u);
};

const IDS = (fs.readFileSync('probe-ids.txt', 'utf8').match(/\d+/g) || []);

// 目录页（左上标签、作者）与卷页
const catalog = [];
for (const id of IDS) {
  const idxFile = path.join(RAW, `${id}.html`);
  const idx = fs.existsSync(idxFile) ? fs.readFileSync(idxFile, 'utf8') : await get(`${BASE}/jibu/${id}/`);
  if (!fs.existsSync(idxFile)) { fs.writeFileSync(idxFile, idx); await wait(1000); }
  const title = ((idx.match(/<h1[^>]*>(.*?)<\/h1>/s) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
  const authorA = idx.match(/<div class="publish-date">([\s\S]*?)<\/div>/);
  const author = authorA ? authorA[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim() : '';
  const vols = [];
  const re = new RegExp(`href="/jibu/${id}/(\\d+)\\.html"`, 'g');
  for (const m of idx.matchAll(re)) if (!vols.includes(m[1])) vols.push(m[1]);
  // 目录页把奇数卷、偶数卷分成两组列出，必须按页面编号升序还原真实阅读顺序，
  // 否则作者（☆ 行）的归属会跨页错乱。
  vols.sort((a, b) => +a - +b);
  // 目录页里可能还有“卷一/卷二”分页导航
  catalog.push({ id, title, author: author.replace(/^.*?│/, ''), vols });
  console.log(`${id} ${title} 卷 ${vols.length}`);
}

let n = 0;
for (const book of catalog) {
  for (const vol of book.vols) {
    const f = path.join(RAW, `${book.id}-${vol}.html`);
    if (fs.existsSync(f) && fs.statSync(f).size > 800) continue;
    const html = await get(`${BASE}/jibu/${book.id}/${vol}.html`);
    fs.writeFileSync(f, html);
    n++;
    if (n % 20 === 0) console.log(`已抓 ${n} 页 (${book.title} ${vol})`);
    await wait(900);
  }
}
fs.writeFileSync(path.join(DIR, 'catalog.json'), JSON.stringify(catalog, null, 2));
console.log(`完成：${catalog.length} 本，${catalog.reduce((s, b) => s + b.vols.length, 0)} 卷，新抓 ${n}`);
