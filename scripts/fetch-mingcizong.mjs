// 抓取子夜星《明词综》全 27 页（GB18030 编码）到 sources/mingcizong/*.htm
// 用法：node scripts/fetch-mingcizong.mjs
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://www.ziyexing.cn/shici/mingcizong/';
const DIR = 'sources/mingcizong';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const PAGES = Array.from({ length: 27 }, (_, i) => `mingcizong_${String(i + 1).padStart(2, '0')}.htm`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(DIR, { recursive: true });

for (const name of PAGES) {
  const dest = path.join(DIR, name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 2000) { console.log('跳过', name); continue; }
  const r = await fetch(BASE + name, { headers: { 'user-agent': UA } });
  if (!r.ok) { console.warn('失败', name, r.status); continue; }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(dest, new TextDecoder('gb18030').decode(buf), 'utf8');
  console.log(name, buf.length, 'bytes');
  await sleep(700);
}
console.log('完成，文件数', fs.readdirSync(DIR).filter(f => f.endsWith('.htm')).length);
