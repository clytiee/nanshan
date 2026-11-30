// 抓取古诗文网（现古文岛）张可久的全部作品，输出 scripts/zhang-ke-jiu-raw.json
// 用法：node scripts/fetch-zhang-ke-jiu.mjs
import fs from 'node:fs';

const BASE = 'https://www.gushiwen.cn';
const LIST = BASE + '/shiwens/default.aspx';
const AUTHOR = '张可久';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const OUT = 'scripts/zhang-ke-jiu-raw.json';

const sleep = ms => new Promise(r => setTimeout(r, ms));

const decode = s => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}

/* 1. 列表页：收集 id + 标题 */
const list = [];
let page = 1;
for (; page <= 40; page++) {
  const html = await get(`${LIST}?page=${page}&tstr=&astr=${encodeURIComponent(AUTHOR)}&cstr=&xstr=`);
  const items = [...html.matchAll(/href="\/shiwenv_([0-9a-f]{12})\.aspx"><b>([^<]+)<\/b>/g)]
    .map(m => ({ id: m[1], title: decode(m[2]).trim() }));
  if (!items.length) break;
  list.push(...items);
  console.log(`列表第 ${page} 页：${items.length} 条，累计 ${list.length}`);
  await sleep(600);
}
console.log(`共 ${list.length} 首`);

/* 2. 详情页：取正文（div.contson，<br> 分段） */
const raw = [];
for (let i = 0; i < list.length; i++) {
  const { id, title } = list[i];
  try {
    const html = await get(`${BASE}/shiwenv_${id}.aspx`);
    const m = html.match(new RegExp(`<div class="contson" id="contson${id}">([\\s\\S]*?)</div>`));
    if (!m) { console.warn(`无正文：${title} ${id}`); continue; }
    const body = m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    const paragraphs = decode(body).split('\n').map(s => s.replace(/[ \t\u3000]+/g, ' ').trim()).filter(Boolean);
    if (!paragraphs.length) { console.warn(`空正文：${title} ${id}`); continue; }
    raw.push({ id, title, paragraphs });
  } catch (e) {
    console.warn(`抓取失败：${title} ${id} ${e.message}`);
  }
  if ((i + 1) % 25 === 0) console.log(`详情 ${i + 1}/${list.length}，成功 ${raw.length}`);
  await sleep(700);
}

fs.writeFileSync(OUT, JSON.stringify(raw, null, 1), 'utf8');
console.log(`写入 ${OUT}：${raw.length} 首`);
