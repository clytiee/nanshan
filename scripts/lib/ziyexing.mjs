// 子夜星（ziyexing）网页文本清洗：HTML → 行、标点归一、字符实体解码。
// 单独成模块，供生成（build-jinyuan.mjs）与历史数据修复（fix-entity-residue.mjs）共用，
// 避免生成与修复各用一套规则。

/** 解码数字字符实体。子夜星源页里的生僻字常写成 &#18856; 这种形式。
 *  关键顺序：解码必须发生在标点归一（半角 ; → 全角 ；）之前，
 *  否则实体结尾的分号会被改成全角，实体就永远还原不了
 *  （冠帔金源旧，门&#18856；戚里荣 就是这么坏的）。 */
export function decodeNumericEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => fromCodePoint(parseInt(d, 10)));
}

function fromCodePoint(n) {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '';
  return String.fromCodePoint(n);
}

export const norm = s => decodeNumericEntities(s)
  .replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  .replace(/&[a-z]+;/g, ' ')
  .replace(/,/g, '，').replace(/;/g, '；').replace(/:/g, '：').replace(/\?/g, '？').replace(/!/g, '！')
  .replace(/[ \t\u3000]+/g, ' ')
  .trim();

export const htmlToLines = html => html
  .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|td|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .split('\n').map(norm).filter(Boolean);

export const hasPunct = s => /[，。？！；]/.test(s);

/** 按标点切句；与入库时 lines 的切分口径保持一致 */
export const clauses = s => (s.match(/[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g) || [])
  .map(x => x.trim()).filter(Boolean);
