#!/usr/bin/env node
// 解析 fetch-guwendao-songsan.mjs 抓下的详情页 → sources/guwendao-songsan/items.json
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'sources/guwendao-songsan/raw';
const OUT = 'sources/guwendao-songsan/items.json';

const strip = s => s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'")
  .replace(/[ \t\u3000]+/g, '').replace(/\n{2,}/g, '\n').trim();

// 去掉「(何似 一作：何时；又恐 一作：惟 / 唯恐)」这类异文夹注
const dropVariants = s => s.replace(/[（(][^（）()]*一作[^（）()]*[）)]/g, '');

const items = [];
for (const f of fs.readdirSync(DIR).filter(f => f.startsWith('page-'))) {
  const id = f.slice(5, -5);
  const html = fs.readFileSync(path.join(DIR, f), 'utf8');
  const meta = (html.match(/<textarea id="txtare\d+"[^>]*>([^<]*)<\/textarea>/) || [])[1];
  const body = (html.match(/<div class="contson"[^>]*>([\s\S]*?)\n\s*<\/div>/) || [])[1];
  if (!meta || !body) { console.warn('跳过（结构不符）', id); continue; }
  const [title, author, dynasty] = meta.trim().split(/\s+/);
  const text = dropVariants(strip(body));
  items.push({ id, title, author, dynasty, text, lines: text.split('\n').filter(Boolean) });
}
fs.writeFileSync(OUT, JSON.stringify(items, null, 1));
console.log(`解析 ${items.length} 篇 → ${OUT}`);
console.log('样例：', JSON.stringify(items[0]).slice(0, 300));
