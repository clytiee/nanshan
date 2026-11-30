// 全屏页搜索：先查轻量索引（标题/作者/词牌/朝代），再按需扫全库补正文命中
import { loadIndex } from './pick.js';

const PUNCT_G = /[，。；：？！、…·—""''《》（）〈〉「」『』\s]/g;
const strip = s => String(s || '').replace(PUNCT_G, '');

let QIDX = null;
let qLoad = null;

/** 轻量索引：约 8 万条，6MB，首次搜索时才载入 */
export function loadSearchIndex() {
  if (QIDX) return Promise.resolve(QIDX);
  if (qLoad) return qLoad;
  const url = name => globalThis.chrome?.runtime?.getURL
    ? chrome.runtime.getURL('data/' + name)
    : 'data/' + name;
  const loadOne = name => fetch(url(name))
    .then(r => (r.ok ? r.json() : []))
    .catch(() => []);
  qLoad = Promise.all([loadOne('search-index.json'), loadOne('search-index.offline.json')])
    .then(([main, offline]) => {
      QIDX = [...(main || []), ...(offline || [])];
      return QIDX;
    });
  return qLoad;
}

/** 快速匹配：标题、作者、词牌、朝代 */
export function quickSearch(q, { limit = 20, exclude = new Set() } = {}) {
  const k = q.trim().toLowerCase();
  if (!QIDX || !k) return [];
  const out = [];
  for (const e of QIDX) {
    if (exclude.has(e.i)) continue;
    const hay = (e.t + ' ' + e.a + ' ' + e.r + ' ' + e.d).toLowerCase();
    if (hay.includes(k)) {
      out.push(e);
      exclude.add(e.i);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * 全文扫描：逐片读 ndjson，按"去标点后包含"匹配正文。
 * isLive() 返回 false 时立刻停下（用户改了关键字）。
 */
export async function fullSearch(q, onHit, isLive, { limit = 40 } = {}) {
  const key = strip(q).toLowerCase();
  if (!key || key.length < 2) return false;
  const index = await loadIndex();
  const url = rel => (globalThis.chrome?.runtime?.getURL
    ? chrome.runtime.getURL('data/' + rel)
    : 'data/' + rel);
  let hits = 0;
  for (const pool of index.pools) {
    for (const shard of pool.shards) {
      if (!isLive() || hits >= limit) return false;
      const res = await fetch(url(shard));
      if (!res.ok) continue;
      const text = await res.text();
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        if (!isLive()) return false;
        if (!strip(line).toLowerCase().includes(key)) continue;
        let item;
        try { item = JSON.parse(line); } catch { continue; }
        // 粗筛后再精确比对正文，避免跨字段误配
        const body = strip((item.lines || []).join('') + item.title + item.author).toLowerCase();
        if (!body.includes(key)) continue;
        hits++;
        onHit(item);
        if (hits >= limit) return false;
      }
      // 每片之间让出一帧，避免长任务卡住输入
      await new Promise(r => setTimeout(r, 0));
    }
  }
  return true;   // 真正扫完全部分片
}
