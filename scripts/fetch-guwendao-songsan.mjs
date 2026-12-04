#!/usr/bin/env node
// 抓取古文岛「宋词三百首」全部篇目的详情页原始 HTML（列表页只有标题，正文在详情页）。
// 用法：node scripts/fetch-guwendao-songsan.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'sources/guwendao-songsan';
const RAW = path.join(OUT, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const force = process.argv.includes('--force');

async function get(url, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (r.status === 200) return await r.text();
      if (r.status === 512 || r.status === 429) { await sleep(5000 * (i + 1)); continue; }
      throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(2000 * (i + 1));
    }
  }
}

const INDEX = 'https://www.gushiwen.cn/gushi/songsan.aspx';
const indexFile = path.join(RAW, 'index.html');
const html = fs.existsSync(indexFile) && !force ? fs.readFileSync(indexFile, 'utf8') : await get(INDEX);
if (!fs.existsSync(indexFile) || force) fs.writeFileSync(indexFile, html);

const ids = [...new Set([...html.matchAll(/href="\/shiwenv_([0-9a-z]+)\.aspx"/g)].map(m => m[1]))];
const todo = ids.filter(id => {
  const f = path.join(RAW, `page-${id}.html`);
  return force || !fs.existsSync(f) || fs.statSync(f).size < 5000;
});
console.log(`目录页共 ${ids.length} 篇，待抓 ${todo.length} 篇`);

const failed = [];
let done = 0;
for (const id of todo) {
  try {
    const t = await get(`https://www.gushiwen.cn/shiwenv_${id}.aspx`);
    fs.writeFileSync(path.join(RAW, `page-${id}.html`), t);
    done++;
  } catch (e) {
    failed.push(id);
    console.log('失败', id, e.message);
  }
  if (done % 25 === 0 && done) console.log(`已抓 ${done}/${todo.length}`);
  await sleep(300);
}
console.log(`完成：新抓 ${done}，失败 ${failed.length}${failed.length ? '：' + failed.join(',') : ''}`);
