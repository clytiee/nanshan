// 殆知阁词集 txt 的共用解析部件（《全金元词》《全唐五代词》同源同版式）
import fs from 'node:fs';
import path from 'node:path';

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

/** 词牌 → 每片句数，如 { 水调歌头: [4,5], 鹧鸪天: [4,4] } */
export function loadTuneStanzas(dataDir = 'extension/data') {
  const map = new Map();
  const file = path.join(dataDir, 'tune-patterns.json');
  if (!fs.existsSync(file)) return map;
  const tunes = JSON.parse(fs.readFileSync(file, 'utf8')).tunes || {};
  for (const [name, meta] of Object.entries(tunes)) {
    const st = meta.stanzas || meta.layout?.stanzas;
    if (Array.isArray(st) && st.length > 1 && st.every(n => n > 0)) map.set(name, st);
  }
  return map;
}

/**
 * 排版段落 → { stanzas, pre }。原文多数整首一段，靠词牌谱的每片句数切；
 * 句数与谱严格相等才切，宁可不切也不能拿谱去截正文（谱按韵断句，与标点并不总对得上）。
 * 切不上就退回原段落，再退回单片。
 */
export function shapeStanzas(paragraphs, tune, tuneStanzas) {
  const body = paragraphs.map(p => splitSentences(p)).filter(g => g.length);
  if (!body.length) return { stanzas: [], pre: [] };

  const pat = tuneStanzas.get(tune);
  const flat = body.flat();
  const total = pat ? pat.reduce((a, b) => a + b, 0) : 0;

  if (pat && total === flat.length && flat.length > 1) {
    const stanzas = [];
    let i = 0;
    for (const n of pat) { stanzas.push(flat.slice(i, i + n)); i += n; }
    return { stanzas, pre: [] };
  }

  if (body.length > 1) return { stanzas: body, pre: [] };
  return { stanzas: [flat], pre: [] };
}


/** 条目指纹，用于池内去重 */
export const itemKey = it => `${it.collection}|${it.author}|${it.title}|${(it.lines || [])[0] || ''}`;
