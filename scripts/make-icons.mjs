// 由 extension/icons/icon.svg 生成各尺寸 PNG 图标
// 依赖本机 Chrome 渲染（矢量 → 位图，保证小尺寸锐利）
// 用法：node scripts/make-icons.mjs [--svg=path] [--sizes=512,128,48,32,16]

import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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
  if (!hit) {
    throw new Error('找不到 Chrome，请用 CHROME_PATH 指定可执行文件路径');
  }
  return hit;
}

const svg = readFileSync(svgPath, 'utf8');
const dataUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

const html = `<!doctype html><meta charset="utf-8"><body><pre id="out">pending</pre>
<script>
const SIZES = ${JSON.stringify(sizes)};
const img = new Image();
img.onload = () => {
  const res = {};
  for (const n of SIZES) {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, n, n);
    res[n] = c.toDataURL('image/png').split(',')[1];
  }
  document.getElementById('out').textContent = JSON.stringify(res);
};
img.onerror = () => { document.getElementById('out').textContent = 'ERR'; };
img.src = ${JSON.stringify(dataUri)};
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
      '--virtual-time-budget=5000',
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
if (raw === 'ERR' || raw === 'pending') throw new Error('SVG 加载失败：' + raw);

const result = JSON.parse(raw);
for (const [size, b64] of Object.entries(result)) {
  const file = join(outDir, `icon${size}.png`);
  const png = reencode(Buffer.from(b64, 'base64'));
  writeFileSync(file, png);
  console.log(`icon${size}.png  (${(png.length / 1024).toFixed(1)} KB)`);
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
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const packed = zlib.deflateSync(raw, { level: 9, memLevel: 9 });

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
