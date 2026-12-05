// 全屏页搜索：先查轻量索引（标题/作者/词牌/朝代），再按需扫全库补正文命中
import { loadIndex } from './pick.js';

const PUNCT_G = /[，。；：？！、…·—""''《》（）〈〉「」『』\s]/g;
const strip = s => String(s || '').replace(PUNCT_G, '');
const HAN_RUN = /\p{Script=Han}+/gu;

/** 常见中文标点也当分隔符：从别处粘一句「春晓，孟浩然」进来不该被拼成一个词。
 *  书名号/括号留在段内由 HAN_RUN 剔掉，不拆开《静夜思》这种标题。 */
const Q_SEP = /[\s,，、;；:：?？!！。…—/\\|·]+/u;

/** 查询串 → 关键字数组：按空白与标点分段，每段只留汉字（拼音/英文一律剔除），空段丢掉。
 *  「静夜思 李白」→ ['静夜思', '李白']，两个词可以分别落在标题和作者上，不必连在一起；
 *  「念奴娇·赤壁怀古」拆成两词，也就能对上带间隔号的词题。
 *  去重用 Set，顺序仍按用户输入，join(' ') 后可直接当结果缓存键。 */
export function parseQuery(raw) {
  const parts = String(raw || '').split(Q_SEP)
    .map(seg => (seg.match(HAN_RUN) || []).join('').toLowerCase())
    .filter(Boolean);
  return [...new Set(parts)];
}

/** 诗 id 是 sha1(集子|标题|作者|首句) 的前 10 位十六进制：定长 10，只含 0-9a-f。
 *  只有整串完全长这样才认作 id；带汉字、长度不对或出现 g 之后的字母，一律仍走普通检索。
 *  大小写都收，统一转小写（库里全是小写）。 */
const ID_RE = /^[0-9a-f]{10}$/i;
export function parsePoemId(raw) {
  const s = String(raw || '').trim();
  return ID_RE.test(s) ? s.toLowerCase() : '';
}

/** 词少的时候按长词先判，短词命中多、放后面能少做几次 includes */
const matchKeys = q => (Array.isArray(q) ? q : parseQuery(q)).slice().sort((a, b) => b.length - a.length);

let QIDX = null;
let qLoad = null;

/** 预拼小写检索串，避免每次查询为每条记录重复拼串（实测快 4 倍） */
const withHay = e => {
  e._h = (e.t + ' ' + e.a + ' ' + e.r + ' ' + e.d + ' ' + e.c).toLowerCase();
  return e;
};

/** 索引是否已就绪。首次检索要载入十多兆的索引，调用方可据此先给个提示，
 *  否则点下去到出结果之间那一两秒看着像没反应 */
export const searchIndexReady = () => Boolean(QIDX);

/** 轻量索引：首次搜索时才载入，载入时一并预拼检索串（_h） */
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
      QIDX = [];
      // 边合并边预拼，省一次遍历和一份中间数组
      for (const e of main || []) QIDX.push(withHay(e));
      for (const e of offline || []) QIDX.push(withHay(e));
      return QIDX;
    });
  return qLoad;
}

/** 按 id 精确取索引条目（索引的 i 就是 id）。命中至多一条：
 *  只比对 id 字段，不做文本匹配，也不扫全文。调用前需先 loadSearchIndex()。 */
export function findIndexById(id) {
  const key = parsePoemId(id);
  if (!QIDX || !key) return null;
  return QIDX.find(e => e.i === key) || null;
}

/** 快速匹配：标题、作者、词牌、朝代、集子。多个关键字按 AND 匹配，
 *  但不要求落在同一字段——「静夜思 李白」也能中，因为 _h 是各字段拼起来的。 */
export function quickSearch(q, { limit = 20, exclude = new Set() } = {}) {
  const keys = matchKeys(q);
  if (!QIDX || !keys.length) return [];
  const out = [];
  for (const e of QIDX) {
    if (exclude.has(e.i)) continue;
    const hay = e._h || withHay(e)._h;
    if (keys.every(k => hay.includes(k))) {
      out.push(e);
      exclude.add(e.i);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * 全文扫描：逐片读 ndjson，按"去标点后包含"匹配正文。
 * 多关键字 AND：正文、标题、作者合起来每条都得有，和索引阶段的口径一致。
 * isLive() 返回 false 时立刻停下（用户改了关键字）。
 */
export async function fullSearch(q, onHit, isLive, { limit = 40 } = {}) {
  const keys = matchKeys(q);
  if (!keys.length || keys.join('').length < 2) return false;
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
        if (!keys.every(k => strip(line).toLowerCase().includes(k))) continue;
        let item;
        try { item = JSON.parse(line); } catch { continue; }
        // 粗筛后再精确比对正文，避免跨字段误配
        const body = strip((item.lines || []).join('') + item.title + item.author).toLowerCase();
        if (!keys.every(k => body.includes(k))) continue;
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
