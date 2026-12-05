// 汉典古籍（gj.zdic.net）内联标记清理，供 parse-zdic-ciji / parse-zdic-quansongci /
// fix-slash-markers.mjs 共用。
//
// 汉典集部词集页有三种编辑标记混在正文里：
//   1. `|《调名》|`  —— 集曲（如《锦园春三犯》）标注借调段落出处，连同调名整体删除；
//   2. `//`          —— 注释/词题/宫调分隔符（如「//泛声同此」「//般涉调」「南歌子//正月…赏梅」）。
//      原站注文没有结束标记，与正文同行混排且注文常丢句号，无法无损还原注的边界，
//      所以只删标记本身、文字保留原位（与原站渲染一致）。
//      例外：// 后紧跟词牌名（集曲借调标签，如「沈香庭院//醉蓬莱」）时连同调名删除。
//   3. `\`（生僻字词典链接）—— ciji/quansongci 解析器已有各自处理，这里不管。
import fs from 'node:fs';
import url from 'node:url';

let _tunes = null;
export function loadTunes() {
  if (!_tunes) {
    const p = JSON.parse(fs.readFileSync(url.fileURLToPath(new URL('../../extension/data/tune-patterns.json', import.meta.url)), 'utf8'));
    _tunes = new Set(Object.keys(p.tunes));
  }
  return _tunes;
}

const TUNE_HEAD = /^[\u4e00-\u9fa5]{2,10}(?=[。，；：！？、\s])/;

/** 清理一段文本里的汉典内联标记，返回新字符串 */
export function cleanZdicMarkers(s) {
  if (!s) return s;
  // |《…》|：短内容且是词牌名 → 集曲借调标签，整体删除；否则只是注释定界符，剥壳留字
  s = s.replace(/\|《([^》]{1,12})》\|/g, (m, c) => (loadTunes().has(c) ? '' : `《${c}》`));
  s = s.replace(/\|《/g, '').replace(/》\|/g, '').replace(/\|/g, '');
  let i;
  while ((i = s.indexOf('//')) >= 0) {
    const after = s.slice(i + 2);
    const m = after.match(TUNE_HEAD);
    s = m && loadTunes().has(m[0]) ? s.slice(0, i) + after.slice(m[0].length) : s.slice(0, i) + after;
  }
  return s;
}

/** 就地清理任意嵌套结构里的字符串值（跳过 id 字段） */
export function scrubZdic(v, key) {
  if (typeof v === 'string') return key === 'id' ? v : cleanZdicMarkers(v);
  if (Array.isArray(v)) return v.map(x => scrubZdic(x));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = scrubZdic(x, k);
    return out;
  }
  return v;
}
