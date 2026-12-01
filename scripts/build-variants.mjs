// 生成 extension/data/variants.json：今字 → 《说文》字头（借汉典「异体字」栏）
//
// 用法：node scripts/build-variants.mjs
//   node scripts/build-variants.mjs --chars=辉春明   只跑这几个字，调试用
//   node scripts/build-variants.mjs --reset          清掉页面缓存重抓
//
// 口径：
//   1) 主方向：遍历《说文》8551 个字头，抓它在汉典页上的「异体字」栏，
//      栏里的后起字 / 俗字即为该字头的异体 → 异体 映射到 字头。
//      正篆页列俗字比俗字页列正篆干净得多（花 → 華，不会落到「化」）。
//   2) 补方向：对仍然查不到反切的语料字，再抓它自己的汉典页补一遍
//      （春 → 萅 这类正篆页没列出来的情况）。
//   3) 冲突时取「在汉典异体栏里排得更靠前」的那个字头。
//
// 数据源：汉典 zdic.net，仅供本地构建时抓取；产物是字表，不含原文。

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CACHE = path.join(ROOT, '.cache', 'zdic');
const DATA = path.join(ROOT, 'extension', 'data');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

if (process.argv.includes('--reset')) fs.rmSync(CACHE, { recursive: true, force: true });
fs.mkdirSync(CACHE, { recursive: true });

const shuowen = JSON.parse(fs.readFileSync(path.join(DATA, 'shuowen.json'), 'utf8'));
const s2t = JSON.parse(fs.readFileSync(path.join(DATA, 'simp2trad.json'), 'utf8'));
const TABLE = shuowen.chars || {};
const S2T = s2t.map || {};
const has = ch => Boolean(TABLE[ch]);
const resolvable = ch => has(ch) || Boolean(S2T[ch] && TABLE[S2T[ch]]);

/* ---------- 语料 ---------- */

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ndjson|json)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function corpusChars() {
  const set = new Set();
  for (const f of walk(DATA)) {
    if (/shuowen|simp2trad|variants|search-index|tune-patterns/.test(path.basename(f))) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const ch of text) if (/\p{Script=Han}/u.test(ch)) set.add(ch);
  }
  return set;
}

/* ---------- 抓汉典（带缓存、限速、重试） ---------- */

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function page(ch) {
  const file = path.join(CACHE, `${ch.codePointAt(0).toString(16)}.html`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`https://www.zdic.net/hans/${encodeURIComponent(ch)}`, {
        headers: { 'User-Agent': UA, Referer: 'https://www.zdic.net/' },
      });
      if (r.status === 404) { fs.writeFileSync(file, ''); return ''; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      fs.writeFileSync(file, html);
      await sleep(150);
      return html;
    } catch (e) {
      if (attempt === 2) { console.warn(`  ${ch} 抓取失败：${e.message}`); return ''; }
      await sleep(900 * (attempt + 1));
    }
  }
  return '';
}

/** 已经抓过的页面（不触发新的请求） */
function cachedHtml(ch) {
  const file = path.join(CACHE, `${ch.codePointAt(0).toString(16)}.html`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** 汉典「异体字」栏里的字，按页面顺序 */
function variantsOf(html) {
  if (!html) return [];
  const i = html.indexOf('异体字</h3>');
  if (i < 0) return [];
  const block = html.slice(i, i + 12000);
  const out = [];
  for (const m of block.matchAll(/title="([^"]+)"/g)) {
    const s = m[1];
    if (/^\p{Script=Han}$/u.test(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

/* ---------- 字形信息（部首、笔画）：挑「更像」的那个字头用 ---------- */

function findFile(cands) {
  return cands.find(p => fs.existsSync(p)) || '';
}

const BASE_FILE = findFile([
  path.join(ROOT, '.cache', 'hanzi', 'char_base.json'),
  path.join(process.env.TEMP || '/tmp', 'char_base.json'),
]);

const RAD = new Map();      // 字 → { rad, strokes }
if (BASE_FILE) {
  for (const line of fs.readFileSync(BASE_FILE, 'utf8').split(/\r?\n/)) {
    const t = line.trim().replace(/,$/, '');
    if (!t || t === '[' || t === ']') continue;
    try {
      const o = JSON.parse(t);
      if (o.char) RAD.set(o.char, { rad: String(o.radicals || '').slice(0, 1), strokes: o.strokes || 0 });
    } catch { /* 末尾多一个逗号之类，跳过 */ }
  }
  console.log(`字形表 ${RAD.size} 字`);
} else {
  console.warn('没找到 char_base.json，部首/笔画校验跳过（只按汉典顺序）');
}

const radical = ch => (RAD.get(ch) || {}).rad || (RAD.get(ch) || {}).rad;
const strokes = ch => (RAD.get(ch) || {}).strokes || 99;

/* ---------- 批量跑 ---------- */

async function run(list, label, onResult) {
  const queue = [...list];
  let done = 0;
  const worker = async () => {
    while (queue.length) {
      const ch = queue.shift();
      try {
        onResult(ch, await page(ch));
      } catch (e) {
        console.warn(`  ${ch} 解析失败：${e.message}`);
      }
      if (++done % 250 === 0) console.log(`  ${label} ${done}/${list.length}`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

const argChars = process.argv.find(a => a.startsWith('--chars='));
const targets = argChars
  ? [...argChars.slice(8)].filter(ch => /\p{Script=Han}/u.test(ch))
  : [...corpusChars()].filter(ch => !resolvable(ch));

console.log(`目标字 ${targets.length} 个（语料里查不到反切的）`);

// 主方向：说文正篆 → 它的异体
const fromHead = new Map();   // 异体 → [{ head, pos }]
const heads = Object.keys(TABLE);
console.log(`扫描《说文》字头 ${heads.length} 个`);
await run(heads, '字头', (head, html) => {
  const list = variantsOf(html);
  list.forEach((v, pos) => {
    if (v === head || has(v)) return;
    if (!fromHead.has(v)) fromHead.set(v, []);
    fromHead.get(v).push({ head, pos });
  });
});

const map = {};
const fromTarget = new Map();   // 今字 → [{ head, pos }]（今字自己那页的异体栏）

// 正方向：个别俗字只在今字页列出来（春 → 萅），把今字页也抓一遍
console.log(`抓今字页 ${targets.length} 个`);
await run(targets, '今字', (ch, html) => {
  variantsOf(html).forEach((v, pos) => {
    if (v === ch || !has(v)) return;
    if (!fromTarget.has(ch)) fromTarget.set(ch, []);
    fromTarget.get(ch).push({ head: v, pos });
  });
});

for (const ch of targets) {
  const cands = [
    ...(fromHead.get(ch) || []).map(c => ({ ...c, src: 0 })),
    ...(fromTarget.get(ch) || []).map(c => ({ ...c, src: 1 })),
  ];
  if (!cands.length) continue;
  // 部首相同的优先（花 → 華 而不是 化），再比笔画接近度（于 → 亏 而不是 丂），最后按汉典栏里的先后
  const diff = h => (radical(h) === radical(ch) ? 0 : 1) * 100 + Math.abs(strokes(h) - strokes(ch));
  cands.sort((a, b) => diff(a.head) - diff(b.head) || a.pos - b.pos || a.src - b.src);
  map[ch] = cands[0].head;
}

// 隔一层的补漏：辉 的异体是 輝，輝 的异体才是 暉，顺着异体再走一步
const left = targets.filter(ch => !map[ch]);
if (left.length) {
  console.log(`还有 ${left.length} 字没命中，顺异体再走一层`);
  const deep = new Map();
  await run(left, '深一层', (ch, html) => {
    const list = variantsOf(html).filter(v => v !== ch);
    if (!deep.has(ch)) deep.set(ch, []);
    deep.get(ch).push(...list.slice(0, 8));
  });
  const second = [...new Set([...deep.values()].flat())].filter(v => !has(v));
  await run(second, '二层', () => {});
  for (const [ch, mids] of deep) {
    for (const mid of mids) {
      const hit = variantsOf(cachedHtml(mid))
        .find(v => v !== ch && has(v));
      if (hit) { map[ch] = hit; break; }
    }
  }
}

const out = {
  v: 1,
  source: '漢典 zdic.net「异体字」栏 →《说文解字》大徐本字头',
  map,
};
const file = path.join(DATA, 'variants.json');
fs.writeFileSync(file, JSON.stringify(out));
console.log(`写入 ${path.relative(ROOT, file)}：${Object.keys(map).length} 条，${fs.statSync(file).size} B`);
