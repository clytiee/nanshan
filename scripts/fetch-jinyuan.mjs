// 抓取子夜星「金元四家」别集（元好问、王冕、张翥、刘因）到 sources/ziyexing/
// 用法：node scripts/fetch-jinyuan.mjs [bookKey...]   # 不带参数抓全部
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://www.ziyexing.cn/';
const DIR = 'sources/ziyexing';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 每本书：index 页 + 正文页的 href 过滤规则 */
const BOOKS = {
  'yuanhaowen-shi': { index: 'shici/yuanhaowen/yuanhaowen_index.htm', page: /yuanhaowen_shiji(_\d+)?\.htm$/ },
  'yuanhaowen-ci': { index: 'shici/yuanhaowen/yuanhaowen.htm', page: /yuanhaowen(_\d+)?\.htm$/ },
  'wangmian': { index: 'shici/wangmian/wangmian_index.htm', page: /wangmian\w*\.htm$/ },
  'zhangzhu-shi': { index: 'shici/zhangzhu/zhangzhu_shi_01.htm', page: /zhangzhu_shi_\w+\.htm$/ },
  'zhangzhu-ci': { index: 'shici/zhangzhu/zhangzhu_01.htm', page: /zhangzhu_(?!shi)\w*\.htm$/ },
  'liuyin': { index: 'shici/liuyin/liuyin_index.htm', page: /liuyin\w*\.htm$/ },
};

const get = async u => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + u, { headers: { 'user-agent': UA } });
      if (r.ok) return new TextDecoder('gb18030').decode(Buffer.from(await r.arrayBuffer()));
    } catch {}
    await sleep(1000 * (i + 1));
  }
  throw new Error('fetch failed: ' + u);
};

const only = process.argv.slice(2);
const keys = only.length ? only : Object.keys(BOOKS);

for (const key of keys) {
  const cfg = BOOKS[key];
  if (!cfg) { console.warn('未知 book', key); continue; }
  const dir = path.join(DIR, key);
  fs.mkdirSync(dir, { recursive: true });

  const indexHtml = await get(cfg.index);
  const idxFile = path.join(dir, '_index.htm');
  if (!fs.existsSync(idxFile)) fs.writeFileSync(idxFile, indexHtml, 'utf8');   // 有些书的目录页本身就是卷一正文
  const baseDir = path.posix.dirname(cfg.index);           // 站内相对目录，href 相对它解析
  const pages = [...new Set([...indexHtml.matchAll(/href="([^"#]+\.htm)"/g)].map(m => m[1]))]
    .map(h => h.replace(/^\.\//, ''))
    .filter(h => !/^https?:/.test(h))
    .map(h => (h.includes('/') ? h : path.posix.join(baseDir, h)))
    .filter(h => cfg.page.test(path.posix.basename(h)));
  console.log(`${key}: ${pages.length} 页`);
  fs.writeFileSync(path.join(dir, 'pages.json'), JSON.stringify(pages, null, 2), 'utf8');

  for (const p of pages) {
    const dest = path.join(dir, path.basename(p));
    if (fs.existsSync(dest) && fs.statSync(dest).size > 500) continue;
    fs.writeFileSync(dest, await get(p), 'utf8');
    process.stdout.write('.');
    await sleep(600);
  }
  console.log(`\n${key} 完成，${fs.readdirSync(dir).filter(f => f.endsWith('.htm')).length} 个文件`);
}
