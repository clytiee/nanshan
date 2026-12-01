// 《说文解字》大徐本反切：生僻字注音
// 数据来自 extension/data/shuowen.json（由 scripts/build-shuowen.mjs 生成）
//
// 口径：
//   - 全部字头都存着（含常用字，作备用）
//   - 显示时只取生僻字：不在 GB2312 一级字表（3755 常字）里的字

let TABLE = null;
let COMMON = null;
let loading = null;

export function loadShuowen() {
  if (TABLE) return Promise.resolve(TABLE);
  if (loading) return loading;
  const url = globalThis.chrome?.runtime?.getURL
    ? chrome.runtime.getURL('data/shuowen.json')
    : new URL('../data/shuowen.json', import.meta.url).href;
  loading = fetch(url + '?t=' + Date.now(), { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      const chars = (j && j.chars) || {};
      TABLE = chars;
      COMMON = new Set(String((j && j.common) || ''));
      return TABLE;
    })
    .catch(() => {
      TABLE = {};
      COMMON = new Set();
      return TABLE;
    });
  return loading;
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
    const fq = TABLE[ch];
    if (!fq) continue;
    out.push([ch, fq]);
    if (out.length >= limit) break;
  }
  return out;
}
