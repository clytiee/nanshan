#!/usr/bin/env node
/**
 * 抓国学荟萃《宋词三百首》：15 个列表页 → 300 篇详情页。
 *
 * 产出（都留在 source 里，不进 json 的字段也保留原始 HTML，以后加字段不用重抓）：
 *   sources/guoxue/songcisanbaishou/raw/list-001.html …  列表页原始 HTML
 *   sources/guoxue/songcisanbaishou/raw/ci-<id>.html      详情页原始 HTML
 *   sources/guoxue/songcisanbaishou/items.json            解析结果（含简介/译文/注释/赏析）
 *
 * 用法：node scripts/fetch-guoxue-songci300.mjs [--force]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join('sources', 'guoxue', 'songcisanbaishou');
const RAW = path.join(OUT, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const BASE = 'https://www.guoxuehuicui.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const force = process.argv.includes('--force');
const reparse = process.argv.includes('--reparse');   // 只重解析本地 raw HTML，不联网

async function get(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (r.status === 200) return await r.text();
      await sleep(2000 * (i + 1));
    } catch { await sleep(1200 * (i + 1)); }
  }
  throw new Error('抓取失败 ' + url);
}

const decode = s => s
  .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”')
  .replace(/&lsquo;/g, '‘').replace(/&rsquo;/g, '’').replace(/&mdash;/g, '—').replace(/&hellip;/g, '…')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

/** 去标签，<p> 分段 */
const textOf = html => decode(html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/p>/gi, '\n')
  .replace(/<[^>]+>/g, ''))
  .split('\n').map(s => s.replace(/[ \t\u3000]+/g, '').trim()).filter(Boolean);

// ---------- 1. 列表页 ----------
const items = [];
for (let page = 1; page <= 30; page++) {
  const url = page === 1 ? `${BASE}/gushi/songcisanbaishou/` : `${BASE}/gushi/songcisanbaishou/page${page}/`;
  const file = path.join(RAW, `list-${String(page).padStart(3, '0')}.html`);
  let html;
  if (fs.existsSync(file) && !force) html = fs.readFileSync(file, 'utf8');
  else {
    html = await get(url);
    fs.writeFileSync(file, html);
    await sleep(300);
  }
  const found = [...html.matchAll(/<li>[^<]*?《<a href="\/gushi\/ci\/(\d+)\.html">([^<]+)<\/a>》[\s\S]*?<a class="author"[^>]*>([^<]+)<\/a><span class="content">([\s\S]*?)<\/span>/g)]
    .map(m => ({ id: m[1], title: decode(m[2]).trim(), author: decode(m[3]).trim(), lines: textOf(m[4]) }));
  if (!found.length) break;
  items.push(...found);
  const hasNext = new RegExp(`/gushi/songcisanbaishou/page${page + 1}/`).test(html);
  console.log(`列表第 ${page} 页：${found.length} 首（累计 ${items.length}）`);
  if (!hasNext) break;
  await sleep(300);
}

// 去重（同一首可能重复出现）
const seen = new Set();
const list = items.filter(it => (seen.has(it.id) ? false : (seen.add(it.id), true)));
console.log(`共 ${list.length} 首待抓详情`);

// ---------- 2. 详情页 ----------
const DETAIL = path.join(RAW, 'detail.json');
const detail = fs.existsSync(DETAIL) && !force ? JSON.parse(fs.readFileSync(DETAIL, 'utf8')) : {};
let fetched = 0;
for (const it of list) {
  const file = path.join(RAW, `ci-${it.id}.html`);
  if (reparse) {
    if (!fs.existsSync(file)) throw new Error('缺少 raw：' + file);
    detail[it.id] = parseDetail(fs.readFileSync(file, 'utf8'));
    continue;
  }
  if (detail[it.id] && fs.existsSync(file) && !force) continue;
  const html = fs.existsSync(file) && !force ? fs.readFileSync(file, 'utf8') : await get(`${BASE}/gushi/ci/${it.id}.html`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, html);
  detail[it.id] = parseDetail(html);
  fetched++;
  if (fetched % 25 === 0) { console.log(`详情 ${fetched}/${list.length}`); fs.writeFileSync(DETAIL, JSON.stringify(detail, null, 1)); }
  await sleep(280);
}
fs.writeFileSync(DETAIL, JSON.stringify(detail, null, 1));

function parseDetail(html) {
  const body = html.slice(html.indexOf('<h1>'));
  const title = decode((body.match(/<h1>([\s\S]*?)<\/h1>/) || [])[1] || '').trim();
  const rhythmic = decode((body.match(/词牌名<\/a>：<a[^>]*>([^<]+)<\/a>/) || [])[1] || '').trim();
  const dynasty = decode((body.match(/朝代：<a[^>]*>([^<]+)<\/a>/) || [])[1] || '').trim();
  const author = decode((body.match(/作者：<a[^>]*>([^<]+)<\/a>/) || [])[1] || '').trim();
  // 正文：第一个 shici-content（后面还有简介/译文等，都以 <h2> 标题开头）
  const blocks = body.split(/<h2 class="inline">([^<]+)<\/h2>/);
  const first = (body.match(/<div class="shici-content check-more">([\s\S]*?)<\/div>/) || [])[1] || '';
  const pick = name => {
    const at = blocks.findIndex((b, i) => i % 2 === 1 && b.includes(name));
    return at >= 0 ? textOf(blocks[at + 1] || '') : [];
  };
  return {
    title,
    rhythmic,
    dynasty,
    author,
    lines: textOf(first),
    intro: pick('简介'),
    translation: pick('译文'),
    notes: pick('注释'),
    analysis: pick('鉴赏'),
  };
}

// 词牌格律（已有构建产物），用字数判断首段是不是「序」
let TUNES = {};
try {
  TUNES = JSON.parse(fs.readFileSync(path.join('extension', 'data', 'tune-patterns.json'), 'utf8')).tunes || {};
} catch { TUNES = {}; }

const hanCount = s => String(s).replace(/[^\u4e00-\u9fa5]/g, '').length;
// 无格律可比时（冷门词牌）用散文特征兜底
const PROSE = /^[《(（]|[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥](岁|之|年|冬|春|秋|日)|淳熙|绍熙|庆元|嘉泰|开禧|嘉定|宝祐|咸淳|淳祐|景定|元丰|元祐|乾道|隆兴|绍定|端平|政和|宣和|靖康|建炎|德祐|绍兴|大观|崇宁|元符|绍圣|熙宁|治平|嘉祐|皇祐|宝元|景祐|明道|天圣|咸平|景德|雍熙|太平兴国|并序|序曰|赋此|作此|因赋|记之|尝守|公尝|自制曲|仆|语予|谓予/;

/** 把开头的「序」从正文里拆出来：有格律时比对字数，无格律时看散文特征 */
function splitPreface(lines, rhythmic) {
  const out = [...lines];
  const preface = [];
  const words = TUNES[rhythmic]?.layout?.words;
  const tol = w => Math.max(6, Math.round(w * 0.12));
  while (out.length >= 2) {
    const all = out.reduce((n, s) => n + hanCount(s), 0);
    const rest = all - hanCount(out[0]);
    let isPreface = false;
    if (words) {
      const near = n => Math.abs(n - words) <= tol(words);
      isPreface = !near(all) && near(rest);
    } else {
      isPreface = out[0].length >= 24 && PROSE.test(out[0]);
    }
    if (!isPreface) break;
    preface.push(out.shift().replace(/[（(](小)?序[）)]\s*$/, ''));
  }
  return { preface, lines: out };
}

const out = list.map(it => {
  const d = detail[it.id] || {};
  const { preface, lines } = splitPreface(d.lines || [], it.rhythmic || d.rhythmic);
  return { ...it, ...d, preface, lines };
});
const bad = out.filter(it => !it.lines || !it.lines.length);
const ITEMS = path.join(OUT, 'items.json');
// 旧版留档，不覆盖
if (fs.existsSync(ITEMS) && !fs.existsSync(path.join(OUT, 'items.v1.json'))) {
  fs.copyFileSync(ITEMS, path.join(OUT, 'items.v1.json'));
}
fs.writeFileSync(ITEMS, JSON.stringify(out, null, 1));
const withP = out.filter(o => o.preface.length);
console.log(`拆出序 ${withP.length} 首${withP.length ? '：' + withP.map(o => o.title).join('、') : ''}`);
console.log(`完成：${out.length} 首，缺正文 ${bad.length} 首${bad.length ? '：' + bad.map(b => b.title).slice(0, 5).join('、') : ''}`);
const withT = out.filter(o => o.translation?.length).length;
const withN = out.filter(o => o.notes?.length).length;
const withI = out.filter(o => o.intro?.length).length;
console.log(`简介 ${withI} / 译文 ${withT} / 注释 ${withN}`);
