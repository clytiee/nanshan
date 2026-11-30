#!/usr/bin/env node
// 抓取古文岛（原古诗文网）「元曲三百首」分类的全部列表页原始 HTML。
// 该分类实测 28 页 / 274 篇，未触及站点 30 页上限，可完整抓取；列表页已含全文。
// 用法：node scripts/fetch-yuanqu300.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'sources/yuanqu300';
const RAW = path.join(OUT, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CSTR = encodeURIComponent('元曲三百首');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const force = process.argv.includes('--force');

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' } });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}

let pages = 0;
for (let p = 1; p <= 30; p++) {
  const file = path.join(RAW, `list-${String(p).padStart(3, '0')}.html`);
  let html = fs.existsSync(file) && !force ? fs.readFileSync(file, 'utf8') : await get(`https://www.gushiwen.cn/shiwens/default.aspx?page=${p}&tstr=${CSTR}&astr=&cstr=&xstr=`);
  if (!fs.existsSync(file) || force) fs.writeFileSync(file, html);

  const n = (html.match(/id="zhengwen[0-9a-f]+"/g) || []).length;
  const hasNext = /class="amore"[^>]*href="[^"]*"[^>]*>下一页<\/a>/.test(html);
  pages++;
  console.log(`第 ${p} 页：${n} 篇，下一页=${hasNext ? '有' : '无'}`);
  if (!hasNext || !n) break;
  await sleep(600);
}
console.log(`完成：${pages} 页 → ${RAW}`);
