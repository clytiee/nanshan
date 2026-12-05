/* HTML 实体解码 + 合体字标记还原（共享模块）。
 *
 * 两类问题：
 * 1. HTML 实体原样入库（&ldquo; / &#x3000; / &#34; 等）——源站数据自带。
 * 2. 合体字标记：源站用 &lt;部件1部件2&gt; 表示字典库里缺字形的合体字
 *    （如 &lt;黑宛&gt; = 黑+宛 = 黦）。解码实体后会变成 <黑宛>，需按表还原。
 *
 * 合体字映射逐条核实过（2026-12-05）：
 * - 黑宛 → 黦：全宋词基准池（songci）赵长卿《蝶恋花》作「照水无纤黦」。
 * - 女恋 → 娈：婉娈 常见词。
 * - 面力 → 勔：朱勔（宋花石纲），顾苓《石公山》「朱勔真多事」。
 * - 风白 → 𩙦（U+29666）：「𩗀」的类推简化字（hanyuzidian/wiktionary）。
 * - 风卓 → 𩙩（U+29669）：「𩘀」的简化字；𩙦𩙩(bo2zhao4) 见「𩘀」词条「only used in 𩗀𩘀」，
 *   沈贞《乐神曲·风伯》「骀荡兮春初，𩙦𩙩兮夏徂」正是成对使用。
 * - 风寿 → 䬞：百度百科/ctext/古诗文网《林良画两角鹰歌》均作「四壁六月生秋䬞」；
 *   U+295E1(⿺風寿) 的正字即 䬞（yedict）。
 * 花括号 {部件} 标记（{鱼且}、{艹/尔} 等）是另一种全库通行记法，规模数百处，
 * 不在本模块范围（未见诸源站解码约定，需单独治理）。
 */

export const COMPOSITES = {
  '黑宛': '黦',
  '女恋': '娈',
  '面力': '勔',
  '风白': '𩙦',
  '风卓': '𩙩',
  '风寿': '䬞',
};

const NAMED = {
  '&ldquo;': '\u201c', '&rdquo;': '\u201d', '&lsquo;': '\u2018', '&rsquo;': '\u2019',
  '&quot;': '"', '&amp;': '&', '&mdash;': '\u2014', '&hellip;': '\u2026',
  '&middot;': '·', '&nbsp;': ' ',
};

export const decodeEntities = s => s
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&[a-zA-Z]+;/g, m => NAMED[m] ?? m);

/* 实体形态（&lt;X&gt;）与已解码形态（<X>）都还原。表中没有的 <X> 原样保留。 */
export const resolveComposites = s => s
  .replace(/&(?:lt|LT);([^&]{1,8}?)&(?:gt|GT);/g, (m, parts) => COMPOSITES[parts] ?? m)
  .replace(/<([^<>\n]{1,8})>/g, (m, parts) => COMPOSITES[parts] ?? m);
