// 按作者抓取古诗文网（古文岛）作品：标题 + 正文（div.contson，无赏析块）
// 用法：node scripts/fetch-gushiwen-author.mjs 高启 于谦 ...     # 抓取并写入 sources/gushiwen/<作者>.json
//       node scripts/fetch-gushiwen-author.mjs --count 高启 ...  # 只统计每人的作品数
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://www.gushiwen.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const OUT_DIR = 'sources/gushiwen';
const SHOW_COUNT_ONLY = process.argv.includes('--count');
const AUTHORS = process.argv.slice(2).filter(a => !a.startsWith('--'));
const MAX_PAGES = 60;

const sleep = ms => new Promise(r => setTimeout(r, ms));

const decode = s => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' } });
      if (r.ok) return r.text();
      await sleep(1200 * (i + 1));
    } catch { await sleep(1200 * (i + 1)); }
  }
  throw new Error('fetch failed: ' + url);
}

/* 列表页：收集 id + 标题，翻到没有新条目为止 */
async function listWorks(author) {
  const seen = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const html = await get(`${BASE}/shiwens/default.aspx?page=${page}&tstr=&astr=${encodeURIComponent(author)}&cstr=&xstr=`);
    const items = [...html.matchAll(/href="\/shiwenv_([0-9a-f]{12})\.aspx"><b>([^<]+)<\/b>/g)]
      .map(m => ({ id: m[1], title: decode(m[2]).trim() }));
    let added = 0;
    for (const it of items) if (!seen.has(it.id)) { seen.set(it.id, it); added++; }
    if (!added) break;
    await sleep(600);
  }
  return [...seen.values()];
}

/* 详情页：div.contson 正文，<br> 分段；赏析/注释在别的 div，不取 */
async function fetchBody(id, title) {
  const html = await get(`${BASE}/shiwenv_${id}.aspx`);
  const m = html.match(new RegExp(`<div class="contson" id="contson${id}">([\\s\\S]*?)</div>`));
  if (!m) return null;
  const body = m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  const paragraphs = decode(body).split('\n').map(s => s.replace(/[ \t\u3000]+/g, ' ').trim()).filter(Boolean);
  return paragraphs.length ? { id, title, paragraphs } : null;
}

if (!AUTHORS.length) {
  console.error('用法：node scripts/fetch-gushiwen-author.mjs [--count] 作者名 [作者名...]');
  process.exit(1);
}

if (SHOW_COUNT_ONLY) {
  for (const author of AUTHORS) {
    const list = await listWorks(author);
    console.log(`${author}\t${list.length}`);
    await sleep(700);
  }
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const author of AUTHORS) {
  const list = await listWorks(author);
  console.log(`《${author}》列表 ${list.length} 首`);
  const raw = [];
  for (let i = 0; i < list.length; i++) {
    const { id, title } = list[i];
    try {
      const w = await fetchBody(id, title);
      if (w) raw.push(w); else console.warn(`  无正文：${title} ${id}`);
    } catch (e) { console.warn(`  失败：${title} ${id} ${e.message}`); }
    if ((i + 1) % 25 === 0) console.log(`  详情 ${i + 1}/${list.length}，成功 ${raw.length}`);
    await sleep(700);
  }
  const out = path.join(OUT_DIR, `${author}.json`);
  fs.writeFileSync(out, JSON.stringify(raw, null, 1), 'utf8');
  console.log(`写入 ${out}：${raw.length} 首`);
}
