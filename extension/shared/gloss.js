// 《说文解字》大徐本反切：生僻字注音
// 数据来自 extension/data/shuowen.json（由 scripts/build-shuowen.mjs 生成）
// 简化字另用 extension/data/simp2trad.json 转成繁体再查（《说文》只有繁体/古字字头）
//
// 口径：
//   - 全部字头都存着（含常用字，作备用）
//   - 显示时只取生僻字：不在 GB2312 一级字表（3755 常字）里的字

let TABLE = null;
let COMMON = null;
let S2T = null;        // 简 → 繁
let loading = null;

const dataUrl = name => (globalThis.chrome?.runtime?.getURL
  ? chrome.runtime.getURL(`data/${name}`)
  : new URL(`../data/${name}`, import.meta.url).href);

export function loadShuowen() {
  if (TABLE) return Promise.resolve(TABLE);
  if (loading) return loading;
  loading = Promise.all([
    fetch(dataUrl('shuowen.json') + '?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null),
    fetch(dataUrl('simp2trad.json') + '?t=' + Date.now(), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([sw, s2t]) => {
    TABLE = (sw && sw.chars) || {};
    COMMON = new Set(String((sw && sw.common) || ''));
    S2T = (s2t && s2t.map) || {};
    return TABLE;
  });
  return loading;
}

/** 字对应的繁体写法（本身是繁体或没有对照时原样返回） */
function tradOf(ch) {
  return (S2T && S2T[ch]) || ch;
}

/** 单字反切：常用字也返回（点击时手动查），没有数据则返回空串 */
export function fanqieOf(ch) {
  if (!TABLE || !ch) return '';
  return TABLE[ch] || TABLE[tradOf(ch)] || '';
}

/** 生僻字注音表：返回 [[字, 反切], …]，按正文出现顺序、去重 */
export function glossItems(text, limit = 10) {
  if (!TABLE || !text) return [];
  const seen = new Set();
  const out = [];
  for (const ch of text) {
    if (seen.has(ch)) continue;
    seen.add(ch);
    if (COMMON.has(ch)) continue;      // 常用字：有数据，但不显示
    const fq = TABLE[ch] || TABLE[tradOf(ch)];
    if (!fq) continue;
    out.push([ch, fq]);
    if (out.length >= limit) break;
  }
  return out;
}
