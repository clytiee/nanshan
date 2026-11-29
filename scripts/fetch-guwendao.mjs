#!/usr/bin/env node
// 抓取古文岛（原古诗文网）「先秦」分类的全部列表页原始 HTML。
// 列表页已含每篇全文，无需再逐篇请求详情页。
// 用法：node scripts/fetch-guwendao.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'sources/guwendao-xianqin';
const RAW = path.join(OUT, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const CSTR = encodeURIComponent('先秦');
const MAX_PAGES = 60; // 保险上限；站方会把超范围页码钳到最后一页，靠 temppage 识别
const sleep = ms => new Promise(r => setTimeout(r, ms));
const force = process.argv.includes('--force');

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}

function pageUrl(p) {
  return `https://www.gushiwen.cn/shiwens/default.aspx?page=${p}&tstr=&astr=&cstr=${CSTR}&xstr=`;
}

let pages = 0;
for (let p = 1; p <= MAX_PAGES; p++) {
  const file = path.join(RAW, `list-${String(p).padStart(3, '0')}.html`);
  let html = fs.existsSync(file) && !force ? fs.readFileSync(file, 'utf8') : await get(pageUrl(p));
  if (!fs.existsSync(file) || force) fs.writeFileSync(file, html);

  const temppage = Number((html.match(/id="temppage"[^>]*>([^<]*)</) || [])[1]);
  const items = (html.match(/<div class="contson"/g) || []).length;
  // 最后一页的「下一页」是灰色禁用态（无 href），必须要求带 href 才算有下一页
  const hasNext = /class="amore"[^>]*href="[^"]*"[^>]*>下一页<\/a>/.test(html);
  pages++;
  process.stdout.write(`第 ${p} 页：${items} 篇，temppage=${temppage}，下一页=${hasNext ? '有' : '无'}\n`);

  // 站方对超范围页码返回最后一页内容；停在实际最后一页
  if (temppage !== p || !hasNext) break;
  await sleep(600);
}

const files = fs.readdirSync(RAW).filter(f => /^list-\d{3}\.html$/.test(f));
console.log(`完成：${pages} 页，raw 目录共 ${files.length} 个文件 → ${RAW}`);
