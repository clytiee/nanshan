import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://gj.zdic.net';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
const DIR = 'sources/zdic-ciji';
const RAW = path.join(DIR, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function get(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return await res.text();
}

// 不是词集的书：韵书/词谱/词韵/词话/诗话/小说/对联/总集
const SKIP_IDS = new Set([
  '1091', // 茶联集锦（对联）
  '1088', // 平水韵部（韵书）
  '1085', // 词韵简编（韵书）
  '1082', // 词格律（词谱）
  '1011', // 四溟诗话
  '913',  // 金瓶梅
  '1221', // 古文观止
  '961',  // 红楼梦
  '978',  // 文心雕龙
  '956',  // 西游记
  '958',  // 三国演义
  '1031', // 听秋声馆词话
  '1028', // 白香词谱（词谱）
  '1037', // 全宋词（已有 zdic 全宋词池）
]);

function parseCatalog(html) {
  const out = [];
  const blocks = html.split('<div class="article">').slice(1);
  for (const b of blocks) {
    const t = b.match(/<div class="article-title"><a href="\/jibu\/(\d+)\/"[^>]*>([^<]+)</);
    if (!t) continue;
    const a = b.match(/<div class="publish-date"><a href="\/writer\/(\d+)"[^>]*>([^<]+)</);
    out.push({ id: t[1], title: t[2].trim(), writerId: a ? a[1] : '', author: a ? a[2].trim() : '' });
  }
  return out;
}

const catalog = [];
for (let i = 1; i <= 4; i++) {
  const file = path.join(DIR, `tag-page-${i}.html`);
  let html;
  if (fs.existsSync(file)) html = fs.readFileSync(file, 'utf8');
  else {
    html = await get(i === 1 ? `${BASE}/tags/37/` : `${BASE}/tags/37/index_${i}.html`);
    fs.writeFileSync(file, html);
    await wait(1200);
  }
  catalog.push(...parseCatalog(html));
}

const seen = new Set();
const keep = [];
for (const it of catalog) {
  if (seen.has(it.id) || SKIP_IDS.has(it.id)) continue;
  seen.add(it.id);
  keep.push(it);
}
fs.writeFileSync(path.join(DIR, 'catalog.json'), JSON.stringify(keep, null, 2));
console.log(`目录 ${catalog.length} 项，词集 ${keep.length} 本`);

let fetched = 0;
for (const [i, it] of keep.entries()) {
  const file = path.join(RAW, `${it.id}.html`);
  if (fs.existsSync(file) && fs.statSync(file).size > 500) continue;
  const html = await get(`${BASE}/jibu/${it.id}/`);
  fs.writeFileSync(file, html);
  fetched++;
  console.log(`[${i + 1}/${keep.length}] ${it.id} ${it.title} ${html.length}B`);
  await wait(1200);
}
console.log(`新抓 ${fetched} 页，共 ${keep.length} 本`);
