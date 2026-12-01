// 抓「殆知阁古代文献·诗藏/词集」里的整本词总集（UTF-8 纯文本）到 sources/daizhige/*.txt
// 仓库：https://github.com/garychowcmu/daizhigev20
// 用法：node scripts/fetch-daizhige.mjs [书名…]
import fs from 'node:fs';
import path from 'node:path';

const RAW = 'https://raw.githubusercontent.com/garychowcmu/daizhigev20/master';
const DIR = 'sources/daizhige';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// remote 是仓库里的相对路径，file 是本地落地名
const BOOKS = [
  { file: '全金元词.txt', remote: '诗藏/词集/全金元词.txt' },
  { file: '全唐五代词.txt', remote: '诗藏/词集/全唐五代词.txt' },
];

const only = process.argv.slice(2);
fs.mkdirSync(DIR, { recursive: true });

for (const b of BOOKS) {
  if (only.length && !only.some(k => b.file.includes(k))) continue;
  const dest = path.join(DIR, b.file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 20000) { console.log('跳过', b.file); continue; }
  const url = RAW + '/' + b.remote.split('/').map(encodeURIComponent).join('/');
  const r = await fetch(url, { headers: { 'user-agent': UA } });
  if (!r.ok) { console.warn('失败', b.file, r.status); continue; }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(dest, new TextDecoder('utf-8').decode(buf), 'utf8');
  console.log(b.file, Math.round(buf.length / 1024) + 'KB');
}
console.log('完成，缓存文件数', fs.readdirSync(DIR).filter(f => f.endsWith('.txt')).length);
