// 由 extension/icons/icon.svg 生成各尺寸 PNG 图标
// 依赖本机 Chrome 渲染（矢量 → 位图，保证小尺寸锐利）
// 用法：node scripts/make-icons.mjs [--svg=path] [--sizes=512,128,48,32,16]
//
// SVG 根节点上的 data-small-* 是可选的「小尺寸专用参数」：
//   data-small-font-size / data-small-x / data-small-y
// 16px、32px 这类小图会用这组值重渲染一遍。汉字笔画细的字体在低分辨率下
// 容易断笔，把字号放大几成比整体调大更划算（大图留白不受影响）。

import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SMALL_MAX = 32;

const arg = (name, dflt) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};

const svgPath = resolve(ROOT, arg('svg', 'extension/icons/icon.svg'));
const outDir = dirname(svgPath);
const sizes = arg('sizes', '512,128,48,32,16')
  .split(',')
  .map((n) => parseInt(n.trim(), 10))
  .filter((n) => n > 0);

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error('找不到 Chrome，请用 CHROME_PATH 指定可执行文件路径');
  return hit;
}

const svg = readFileSync(svgPath, 'utf8');

// 改 <text> 标签上的属性，不动其它元素（rect 上也有 x/y）
function retuneGlyph(src, attrs) {
  return src.replace(/<text\b[^>]*>/, (tag) => {
    let t = tag;
    for (const [k, v] of Object.entries(attrs)) {
      const re = new RegExp(`\\s${k}="[^"]*"`);
      t = re.test(t) ? t.replace(re, ` ${k}="${v}"`) : t.replace(/^<text/, `<text ${k}="${v}"`);
    }
    return t;
  });
}

function smallVariant(src) {
  const rootTag = src.match(/<svg\b[^>]*>/)?.[0] || '';
  const get = (name) => {
    const m = rootTag.match(new RegExp(`data-small-${name}="([^"]*)"`));
    return m ? m[1] : null;
  };
  const fs = get('font-size');
  if (!fs) return null;
  const attrs = { 'font-size': fs };
  for (const k of ['x', 'y']) {
    const v = get(k);
    if (v) attrs[k] = v;
  }
  return retuneGlyph(src, attrs);
}

const small = smallVariant(svg);
const tasks = sizes.map((size) => ({
  key: String(size),
  size,
  src: size <= SMALL_MAX && small ? small : svg,
}));

// 字体探针：同一张图把 font-family 换成 serif，若渲染结果一字不差，
// 说明首选字体没被系统采用（静默回退），提醒重建的人。
const firstFamily = svg.match(/font-family="([^",]+)/)?.[1].trim();
const probeSvg = svg.replace(/font-family="[^"]*"/, 'font-family="serif"');
const tasksWithProbe = [
  ...tasks,
  { key: '__real', size: 96, src: svg },
  { key: '__fallback', size: 96, src: probeSvg },
];

const TASKS_JSON = JSON.stringify(
  tasksWithProbe.map((t) => ({
    k: t.key,
    n: t.size,
    u: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t.src),
  }))
);

const html = `<!doctype html><meta charset="utf-8"><body><pre id="out">pending</pre>
<script>
const TASKS = ${TASKS_JSON};
const load = (u) => new Promise((res, rej) => {
  const i = new Image();
  i.onload = () => res(i);
  i.onerror = rej;
  i.src = u;
});
(async () => {
  const out = {};
  for (const t of TASKS) {
    const img = await load(t.u);
    const c = document.createElement('canvas');
    c.width = c.height = t.n;
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, t.n, t.n);
    out[t.k] = c.toDataURL('image/png').split(',')[1];
  }
  document.getElementById('out').textContent = JSON.stringify(out);
})().catch((e) => {
  document.getElementById('out').textContent = 'ERR';
});
</script>`;

const tmp = mkdtempSync(join(tmpdir(), 'poem-icon-'));
const htmlFile = join(tmp, 'render.html');
writeFileSync(htmlFile, html, 'utf8');

let dom;
try {
  dom = execFileSync(
    findChrome(),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--virtual-time-budget=8000',
      '--dump-dom',
      'file://' + htmlFile,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
if (!m) throw new Error('未取到渲染结果（Chrome 输出格式变化？）');
const raw = m[1].trim();
if (raw === 'ERR' || raw === 'pending') throw new Error('SVG 渲染失败：' + raw);

const result = JSON.parse(raw);

if (firstFamily && firstFamily !== 'serif' && result.__real === result.__fallback) {
  console.warn(
    `\n⚠ 字体「${firstFamily}」未生效，Chrome 已回退到默认衬线体。\n` +
      `  装好该字体再重跑，否则生成的图标字形不对。\n`
  );
}
delete result.__real;
delete result.__fallback;

for (const [size, b64] of Object.entries(result)) {
  const file = join(outDir, `icon${size}.png`);
  const png = reencode(Buffer.from(b64, 'base64'));
  writeFileSync(file, png);
  const note = sizes.includes(+size) && +size <= SMALL_MAX && small ? '  小尺寸变体' : '';
  console.log(`icon${size}.png  (${(png.length / 1024).toFixed(1)} KB)${note}`);
}

// Chrome 导出的 PNG 压缩级别偏低，用 zlib level 9 无损重压（体积通常降到四成）
function reencode(buf) {
  let p = 8;
  let ihdr = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const rawData = zlib.inflateSync(Buffer.concat(idat));
  const packed = zlib.deflateSync(rawData, { level: 9, memLevel: 9 });

  const table = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const t = Buffer.from(type, 'ascii');
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', packed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
