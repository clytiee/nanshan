// 抓取子夜星「明四杰 + 杨慎」别集（刘基、高启、杨基、徐贲、张羽、杨慎）到 sources/ziyexing/
// 用法：node scripts/fetch-ming4.mjs [bookKey...]   # 不带参数抓全部
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://www.ziyexing.cn/';
const DIR = 'sources/ziyexing';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 每本书：index 页 + 正文页的 href 过滤规则（无 page 表示整册只有一页） */
const BOOKS = {
  'liuji-shi': { index: 'shici/liuji/liuji_index.htm', page: /liuji_shi(_\d+)?\.htm$/ },
  'liuji-ci': { index: 'shici/liuji/liuji_ci.htm', page: /liuji_ci_\d+\.htm$/ },
  'gaoqi-shi': { index: 'shici/gaoqi/gaoqi_index.htm', page: /^gaoqi(_\d+)?\.htm$/ },
  'gaoqi-ci': { index: 'shici/gaoqi/gaoqi_ci.htm', page: null },
  'yangji': { index: 'shici/yangji/yangji.htm', page: /yangji(_\d+)?\.htm$/ },
  'xuben': { index: 'shici/xuben/xuben.htm', page: /xuben(_\d+)?\.htm$/ },
  'zhangyu': { index: 'shici/zhangyu/zhangyu.htm', page: /^zhangyu(_\d+)?\.htm$/ },
  // 杨慎诗集每辑只有前后翻页链接，没有全册目录，按页数直接生成
  'yangshen-shi': {
    index: 'shici/yangshen/yangshen.htm',
    page: /yangshen(_\d+)?\.htm$/,
    seq: n => `shici/yangshen/yangshen_${String(n).padStart(2, '0')}.htm`,
    seqRange: [2, 22],
  },
  'yangshen-ci': { index: 'shici/yangshen/yangshen_ci_01.htm', page: /yangshen_ci_\d+\.htm$/ },
};

const get = async u => {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + u, { headers: { 'user-agent': UA } });
      if (r.ok) return new TextDecoder('gb18030').decode(Buffer.from(await r.arrayBuffer()));
      if (r.status === 404) throw new Error('404 ' + u);
    } catch (e) {
      if (String(e.message).startsWith('404')) throw e;
    }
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
  const pages = cfg.seqRange
    ? Array.from({ length: cfg.seqRange[1] - cfg.seqRange[0] + 1 }, (_, i) => cfg.seq(cfg.seqRange[0] + i))
    : cfg.page
    ? [...new Set([...indexHtml.matchAll(/href="([^"#]+\.htm)"/g)].map(m => m[1]))]
      .map(h => h.replace(/^\.\//, ''))
      .filter(h => !/^https?:/.test(h))
      .map(h => (h.includes('/') ? h : path.posix.join(baseDir, h)))
      .filter(h => cfg.page.test(path.posix.basename(h)))
    : [];
  console.log(`${key}: ${pages.length} 页${pages.length ? '' : '（单页）'}`);
  fs.writeFileSync(path.join(dir, 'pages.json'), JSON.stringify(pages, null, 2), 'utf8');

  for (const p of pages) {
    const dest = path.join(dir, path.basename(p));
    if (fs.existsSync(dest) && fs.statSync(dest).size > 500) continue;
    fs.writeFileSync(dest, await get(p), 'utf8');
    process.stdout.write('.');
    await sleep(600);
  }
  console.log(` ${key} 完成，${fs.readdirSync(dir).filter(f => f.endsWith('.htm')).length} 个文件`);
}
