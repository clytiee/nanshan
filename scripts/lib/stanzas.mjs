// 分片字段压缩：诗集里的 stanzas 只是「每列（片）放几句」的分行结构，
// 整首存一遍数组太占地方，能用一个数字表达的就别存数组；词的分片是「阕」，不压。
const plainLen = s => String(s).replace(/[，。；：？！、「」“”『』（）()\s]/g, '').length;

/** 词：2–4 片（最多四阕）才写 stanzas，单片不写字段 */
const ciFields = groups => (groups.length > 1 && groups.length <= 4 ? { stanzas: groups } : {});

/**
 * 分片字段 → 可直接展开进条目的对象（调用方按 genre 决定走哪条路）：
 *   词   单片 {}；2–4 片 { stanzas }
 *   非词 单片 {}；各片句数一致 { linesPerStanza: n }；
 *        片长不齐但每行字数齐 { charsPerLine: n }；都不齐 { stanzas }
 */
export function stanzaFields({ lines, stanzas, genre } = {}) {
  const groups = Array.isArray(stanzas) ? stanzas.filter(g => Array.isArray(g) && g.length) : [];
  if (groups.length <= 1) return {};
  if (genre === '词') return ciFields(groups);

  const counts = groups.map(g => g.length);
  // 每片一句 = 一句一列，本来就是默认排版，不用记
  if (counts.every(c => c === counts[0])) return counts[0] > 1 ? { linesPerStanza: counts[0] } : {};

  const lens = (lines || []).map(plainLen);
  if (lens[0] >= 2 && lens.every(n => n === lens[0])) return { charsPerLine: lens[0] };

  return { stanzas: groups };
}

export { plainLen };
