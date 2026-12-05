import fs from 'node:fs';
import path from 'node:path';

const OUT = 'sources/zdic-shi';
const POEMS = path.join(OUT, 'poems');
const CAT = JSON.parse(fs.readFileSync(path.join(OUT, 'catalog.json'), 'utf8'));

// 书目元信息：作者 / 朝代 / 体裁（汉典页面未给作者，按通行本补）
const META = {
  1228: { author: '', dynasty: '历代', genre: '诗' },
  // 1227《乐府诗集》：作者逐首从 h3 括注解析（parse-zdic-shi.mjs 的 parseYuefu）；
  // 兜底作者必须是空——无名氏乐府（无括注/古辭）不能挂编者郭茂倩。
  1227: { author: '', dynasty: '历代', genre: '诗' },
  1225: { author: '沈德潜', dynasty: '历代', genre: '诗' },
  1223: { author: '丁福保', dynasty: '汉', genre: '诗' },
  1219: { author: '阮籍', dynasty: '魏晋', genre: '诗' },
  // 1218 为多作者总集，作者由 parse-zdic-shi.mjs 逐首从 ☆ 行解析（p.author）；
  // 早年误把全书作者写成辑校者「逯钦立」，为让历史/收藏的 id 在重建后不变，
  // idAuthor 固定为旧值参与 id 计算，author 仍用真实作者显示。
  1218: { author: '', dynasty: '历代', genre: '诗', idAuthor: '逯钦立' },
  // 1215 为多作者总集，作者由卷首小传/姓名行解析（p.author）；早期入库时作者为空，
  // idAuthor 固定为空串，保证补上作者后历史 id 不变。
  1215: { author: '', dynasty: '历代', genre: '诗', idAuthor: '' },
  1212: { author: '', dynasty: '历代', genre: '词' },
  1206: { author: '杜文澜', dynasty: '历代', genre: '诗' },
  1203: { author: '谢朓', dynasty: '南朝', genre: '诗' },
  1202: { author: '陆游', dynasty: '宋', genre: '诗' },
  1200: { author: '谢灵运', dynasty: '南朝', genre: '诗' },
  1197: { author: '陶渊明', dynasty: '晋', genre: '诗' },
  1193: { author: '孟郊', dynasty: '唐', genre: '诗' },
  1191: { author: '李商隐', dynasty: '唐', genre: '诗' },
  1148: { author: '白居易', dynasty: '唐', genre: '诗' },
  1144: { author: '杜甫', dynasty: '唐', genre: '诗' },
  1142: { author: '李白', dynasty: '唐', genre: '诗' },
  1129: { author: '岑参', dynasty: '唐', genre: '诗' },
  1124: { author: '陶渊明', dynasty: '晋', genre: '诗' },
  1121: { author: '徐陵', dynasty: '南朝', genre: '诗' },
  1115: { author: '王维', dynasty: '唐', genre: '诗' },
  1109: { author: '李白', dynasty: '唐', genre: '诗' },
  1106: { author: '苏轼', dynasty: '宋', genre: '诗' },
  1080: { author: '', dynasty: '宋', genre: '词' },
};

const BAD_TITLE = /^(编校说明|编校|校对|前言|序|序言|自序|目录|附录|凡例|后记|作者小传|小传|其他|佚名)$/;

/** 汉典古籍的反斜杠是站内链接标记：生僻字后挂词典链接（琅玕\实）、出处路径分隔（書名\篇名）。
 *  入库前一律剔除，正文里不该出现这个字符。 */
const stripBs = (s) => s.replace(/\\/g, '');

/** 页面常把整首诗塞成一行，按句末标点拆成句，交给 build 两句一行合联 */
const splitSents = (lines) => {
  const out = [];
  for (const l of lines) {
    if (l.length <= 20 && !/[。！？]/.test(l)) { out.push(l); continue; }
    for (const s of l.split(/(?<=[。！？])/u)) {
      const t = s.trim();
      if (t) out.push(t);
    }
  }
  return out;
};

const rows = [];
const skipped = {};
const outPath = path.join(OUT, 'poems.ndjson');
const write = [];
for (const book of CAT) {
  const f = path.join(POEMS, `${book.id}.json`);
  if (!fs.existsSync(f)) continue;
  const meta = META[book.id] || { author: '', dynasty: '历代', genre: '诗' };
  const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
  let kept = 0;
  for (const p of arr) {
    const title = stripBs((p.title || '').replace(/\s+/g, '').trim());
    const lines = splitSents((p.lines || []).map(s => stripBs(s.trim())).filter(Boolean));
    const preface = p.preface ? stripBs(p.preface) : '';
    const titleNote = p.titleNote ? stripBs(p.titleNote) : '';
    if (!title || !lines.length) { skipped[book.id] = (skipped[book.id] || 0) + 1; continue; }
    if (BAD_TITLE.test(title) || title.length > 30) { skipped[book.id] = (skipped[book.id] || 0) + 1; continue; }
    write.push(JSON.stringify({
      title,
      titleNote,
      preface,
      bookId: book.id,
      book: book.title,
      author: p.author || meta.author,
      idAuthor: meta.idAuthor,
      // 总集按卷断代（p.dynasty）；单作者别集等无逐首朝代时回退到书目级 meta.dynasty
      dynasty: p.dynasty || meta.dynasty,
      genre: meta.genre,
      collection: book.title,
      lines,
    }));
    kept++;
  }
}
fs.writeFileSync(outPath, write.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({ META, skipped }, null, 2));
console.log(`总计 ${write.length} 首`);
console.log(Object.entries(skipped).map(([k, v]) => `${k}:丢${v}`).join(' '));
