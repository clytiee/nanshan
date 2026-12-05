#!/usr/bin/env node
/**
 * 生成 GitHub Pages 静态站产物。
 *
 * 与扩展版的差异：
 * - 不带 manifest.json、popup.* 这些扩展宿主专属文件；
 * - 排除离线全宋诗：data/offline/、index.offline.json、search-index.offline.json；
 * - 站点专属 shim.js（chrome.* 垫片）从 server/ 拷入，并注入 poem/settings/history 三页；
 * - 入口页用 server/index.html（meta refresh 跳 poem.html）。
 *
 * 用法：
 *   node scripts/build-pages.mjs                # 产物写到 docs/
 *   node scripts/build-pages.mjs --out=dist/pages
 *
 * 后端接口（定位 / 热度 / 云设置）在静态环境无服务端，代码已有静默降级，无需额外处理。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = path.join(ROOT, 'extension');
const SERVER = path.join(ROOT, 'server');

const argOut = process.argv.find((a) => a.startsWith('--out='));
const OUT = path.resolve(ROOT, argOut ? argOut.slice('--out='.length) : 'docs');

const SKIP_EXACT = new Set([
  'manifest.json',
  'data/index.offline.json',
  'data/search-index.offline.json',
]);
const SKIP_PREFIX = ['data/offline/'];
const SKIP_POPUP = /^popup\.(html|js|css)$/;

function toPosix(p, base) {
  return path.relative(base, p).split(path.sep).join('/');
}

function shouldSkip(rel) {
  if (SKIP_EXACT.has(rel)) return true;
  if (SKIP_PREFIX.some((p) => rel.startsWith(p))) return true;
  if (SKIP_POPUP.test(rel)) return true;
  if (rel === '.DS_Store') return true;
  return false;
}

function walkFiles(dir, cb) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, cb);
    else cb(p);
  }
}

const STAGE = OUT + '.tmp-' + Date.now();
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

let copied = 0;
walkFiles(EXT, (file) => {
  const rel = toPosix(file, EXT);
  if (shouldSkip(rel)) return;
  const dest = path.join(STAGE, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  copied++;
});

// 站点专属垫片与入口页
fs.copyFileSync(path.join(SERVER, 'shim.js'), path.join(STAGE, 'shim.js'));
fs.copyFileSync(path.join(SERVER, 'index.html'), path.join(STAGE, 'index.html'));

// 自定义域名：仓库根目录的 CNAME 随产物一起发布，否则下次部署会冲掉域名绑定
const cname = path.join(ROOT, 'CNAME');
if (fs.existsSync(cname)) fs.copyFileSync(cname, path.join(STAGE, 'CNAME'));

// 三页注入 shim.js（必须先于模块脚本执行；已存在则不动）
const SHIM_LINE = '  <script src="shim.js"></script>';
for (const name of ['poem.html', 'settings.html', 'history.html']) {
  const dest = path.join(STAGE, name);
  if (!fs.existsSync(dest)) continue;
  let html = fs.readFileSync(dest, 'utf8');
  if (html.includes('shim.js')) continue;
  html = html.replace(/(<meta name="viewport"[^>]*>\r?\n)/, `$1${SHIM_LINE}\n`);
  fs.writeFileSync(dest, html, 'utf8');
}

// 换出旧产物：先把旧目录改名挪开，再把暂存目录顶上，避免同名新文件被延迟回收吞掉。
if (fs.existsSync(OUT)) {
  const trash = OUT + '.trash-' + Date.now();
  fs.renameSync(OUT, trash);
  fs.rmSync(trash, { recursive: true, force: true });
}
fs.renameSync(STAGE, OUT);

// 体积与文件数统计
let bytes = 0;
let files = 0;
walkFiles(OUT, (file) => { bytes += fs.statSync(file).size; files++; });
const mb = (bytes / 1048576).toFixed(1);
console.log(`Pages 产物 -> ${path.relative(ROOT, OUT)}：${files} 个文件，${mb} MB`);
console.log('已排除：manifest.json、popup.*、data/offline/、离线索引');
