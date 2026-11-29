import fs from 'node:fs';
import path from 'node:path';

const OUT = 'sources/zdic-quansongci';
fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA } });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}

const decode = s => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

const cat = await get('https://gj.zdic.net/jibu/1037/');
fs.writeFileSync(path.join(OUT, 'catalog.html'), cat);

const authors = [...cat.matchAll(/<a href="(\/jibu\/1037\/(\d+)\.html)" title="([^"]*)"[^>]*>/g)]
  .map(m => ({ url: 'https://gj.zdic.net' + m[1], id: m[2], author: decode(m[3]) }));
console.log('作者数', authors.length);

const pages = [];
const limit = process.env.LIMIT ? Number(process.env.LIMIT) : authors.length;
for (let i = 0; i < limit; i++) {
  const a = authors[i];
  const html = await get(a.url);
  fs.writeFileSync(path.join(OUT, 'raw', a.id + '.html'), html);
  // 正文抽取：div.article-body ... </div>
  const bodyStart = html.indexOf('<div class="article-body');
  let body = '';
  if (bodyStart >= 0) {
    const seg = html.slice(bodyStart);
    const end = seg.indexOf('<div class="share-bottom');
    const chunk = end > 0 ? seg.slice(0, end) : seg;
    body = decode(chunk
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\u3000/g, '\u3000'));
  }
  pages.push({ id: a.id, author: a.author, url: a.url, text: body });
  process.stdout.write(`\r${i + 1}/${limit} ${a.author}      `);
  if (i < limit - 1) await sleep(1200);
}
fs.writeFileSync(path.join(OUT, 'pages.ndjson'), pages.map(p => JSON.stringify(p)).join('\n') + '\n');
const chars = pages.reduce((s, p) => s + p.text.length, 0);
console.log(`\n完成 ${pages.length} 页，正文总字数 ${chars}`);
