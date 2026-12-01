// 殆知阁词集 txt 的共用解析部件（《全金元词》《全唐五代词》同源同版式）

const PUNCT = '，。；：？！、';

/** 去掉零宽空格、全角空白、多余空格，标点两侧留白收干净 */
export function cleanText(s) {
  return String(s)
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[\u3000\s]+/g, ' ')
    .replace(/[ \t]*([，。；：？！、])[ \t]*/g, '$1')
    .trim();
}

/** 括注里带这些字眼的基本都是校记或出处，如（原作某）（据宋本补）（津逮本《本事诗》卷三） */
const NOTE_HINT = /据|校|原作|原无|一作|又作|补|脱|衍|卷|本|案|见/;

/** 剥掉括注校记与「注：」「案：」尾注 */
export function stripNotes(s) {
  return cleanText(String(s)
    .replace(/[（(][^（）()]{0,80}[）)]/g, m => (NOTE_HINT.test(m) ? '' : m))
    .replace(/(?:注|案|校)[:：].*$/, ''));
}

/** 一「句」一行：按标点切，标点留在句尾（与明词综、汉典口径一致） */
export function splitSentences(paragraph) {
  return (String(paragraph).match(/[^，。；：？！]*[，。；：？！]+|[^，。；：？！]+$/g) || [])
    .map(x => x.trim()).filter(Boolean);
}

export const hasPunct = s => new RegExp('[' + PUNCT + ']').test(s);

/** 分片上限：词最多四阕，超过这个数的「片」都是版式分行，不是阕 */
export const MAX_STANZAS = 4;

/**
 * 排版段落 → { stanzas, lines }。分片只看诗词自身的分段：
 * 段落数 2–4 才当分片（词最多四阕），段多了就是版面上的分行。
 * 切不出分片（含整首一段）时 stanzas 为 null，只留 lines——单片写 [lines] 只是白占空间。
 * 词牌谱只在显示时用来断行/空阕，解析阶段不碰。
 */
export function shapeStanzas(paragraphs) {
  const body = paragraphs.map(p => splitSentences(p)).filter(g => g.length);
  const lines = body.flat();
  if (!lines.length) return { stanzas: null, lines: [] };
  return { stanzas: body.length > 1 && body.length <= MAX_STANZAS ? body : null, lines };
}


/** 条目指纹，用于池内去重 */
export const itemKey = it => `${it.collection}|${it.author}|${it.title}|${(it.lines || [])[0] || ''}`;
