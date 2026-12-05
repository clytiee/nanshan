import fs from 'node:fs';
import path from 'node:path';
import { cleanZdicMarkers } from './lib/zdic-markers.mjs';

const RAW = 'sources/zdic-ciji/raw';
const OUT = 'sources/zdic-ciji/poems.ndjson';
const patterns = JSON.parse(fs.readFileSync('extension/data/tune-patterns.json', 'utf8'));
const TUNE_SET = new Set(Object.keys(patterns.tunes));
const ALIAS = {
  醉落魄: '一斛珠', 江神子: '江城子', 酹江月: '念奴娇', 望江南: '忆江南', 南柯子: '南歌子',
  丑奴儿: '采桑子', 凤栖梧: '蝶恋花', 秦楼月: '忆秦娥', 浣沙溪: '浣溪沙', 浣溪纱: '浣溪沙',
  醉桃源: '阮郎归', 宴桃源: '阮郎归', 忆仙姿: '如梦令', 减字浣溪沙: '浣溪沙',
  摊破浣溪沙: '浣溪沙', 糖多令: '唐多令', 浪淘沙: '浪淘沙令',
};
const allTunes = new Set([...TUNE_SET, ...Object.keys(ALIAS)]);
const canonOf = t => (TUNE_SET.has(t) ? t : (ALIAS[t] && TUNE_SET.has(ALIAS[t]) ? ALIAS[t] : t));

const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function extractBody(html) {
  const start = html.indexOf('<div class="article-body');
  if (start < 0) return '';
  const seg = html.slice(start);
  const end = seg.indexOf('<div class="share-bottom');
  let chunk = end > 0 ? seg.slice(0, end) : seg;
  chunk = chunk.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return cleanZdicMarkers(decode(chunk).replace(/\r/g, ''));
}

const PUNCT = '，。；：！？';
/** 行首最长词牌前缀匹配：兼容「点绛唇咏御射」「☆满庭芳　　正文」这类粘连写法 */
function longestTune(line) {
  const max = Math.min(10, line.length);
  for (let len = max; len >= 2; len--) {
    const cand = line.slice(0, len).trim();
    if (!cand || /[\s（(]/.test(cand)) continue;
    if (allTunes.has(cand)) return cand;
  }
  return '';
}

function cleanLine(raw) {
  let s = raw.replace(/[\u3000\t]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^[［\[【]?[０-９0-9]{1,3}[\.、]?\s*(?=[^\s])/, '');   // 行首序号：０１ / 01 / 1.
  s = s.replace(/[￣]+/g, ' ').replace(/^[\s\-—＝=]+|[\s\-—＝=]+$/g, '').trim();
  return s;
}

const PREFACE_MARK = '\\';
const unknown = new Map();

function parseBook(text, meta) {
  const poems = [];
  let raw0 = text.replace(/[☆]/g, '\n☆');
  // 同一行里粘了下一首：句末标点后紧跟词牌名、再空格接正文 → 断行，交给行首匹配处理
  raw0 = raw0.replace(/([。！？])\s*([^\s，。；：！？（）()]{2,9})\s+/g, (m, p, w) => (allTunes.has(w) ? `${p}\n${w} ` : m));
  const lines = raw0.split('\n').map(cleanLine).filter(Boolean);
  let cur = null;
  let skipping = false;   // 开头简介段落：没有 ☆ 也没有词牌的行，丢掉

  const flush = () => { if (cur && (cur.body.length || cur.tune)) poems.push(cur); cur = null; };

  for (let raw of lines) {
    const isStar = raw.startsWith('☆');
    let s = isStar ? raw.slice(1).trim() : raw;
    if (!s) continue;

    // 同词牌连作：单独一行的「又」「又一首」
    if (!isStar && cur && /^又(一首|一阕|首|阕)?$/.test(s)) {
      const prev = cur;
      flush();
      cur = { ...meta, tune: prev.tune, canon: prev.canon, titleNote: '又', preface: '', body: [] };
      continue;
    }
    // 括注说明行（如「（一题温庭筠作）」）不当作正文
    if (!isStar && !cur && /^（[^）]*）$/.test(s)) continue;

    let tune = '';
    let rest = '';
    if (isStar) {
      tune = longestTune(s);
      if (!tune) {
        // ☆ 行首本就该是词牌：表外的词牌也按「行首到空白/括注」切开，避免两首并成一首
        const m = s.match(/^([^\s（(]{2,9})/);
        if (m) tune = m[1];
      }
      if (!tune && s.length <= 2) continue;
    } else {
      tune = longestTune(s);
      // 表外词牌：行首 2-9 字短词 + 空格/括注，且当前词条已有正文 → 视为新词开头
      if (!tune && cur && cur.body.length) {
        const m = s.match(/^([^\s，。；：！？（）()]{2,9})(（[^）]*）)?(?=\s)/);
        if (m) tune = m[1];
      }
      if (!tune) {
        if (cur) { cur.body.push(s); }
        continue;
      }
      // 无 ☆ 的续行若以词牌开头，只有当前词条已有正文才算新词
      if (cur && !cur.body.length) {
        cur.body.push(s);   // 刚开的词条，词牌与正文分两行，这里其实是正文
        continue;
      }
    }
    rest = tune ? s.slice(s.indexOf(tune) + tune.length).trim() : s;
    if (!allTunes.has(tune)) unknown.set(tune, (unknown.get(tune) || 0) + 1);
    // 「其二」「其三」这类续作标识：沿用上一首的词牌，另起一条
    if (/^其[一二三四五六七八九十]+$/.test(tune) && cur) {
      const prev = cur;
      flush();
      cur = { ...meta, tune: prev.tune, canon: prev.canon, titleNote: tune, preface: '', body: [] };
      if (rest) cur.body.push(rest);
      continue;
    }

    // 词牌后可能紧跟括注
    rest = rest.replace(/^(令|歌|曲|辞)(?=\s|$)/, '').trim();
    let titleNote = '';
    if (rest && /^[（(]/.test(rest)) {
      const close = rest.search(/[）)]/);
      if (close > 0) {
        titleNote = rest.slice(1, close).trim();
        rest = rest.slice(close + 1).trim();
      }
    }

    flush();
    cur = { ...meta, tune: tune, canon: canonOf(tune), titleNote, preface: '', body: [] };

    // 序：反斜杠结尾的说明句
    if (rest) {
      const at = rest.indexOf(PREFACE_MARK);
      if (at >= 0) {
        const before = rest.slice(0, at).trim();
        const after = rest.slice(at + 1).trim();
        if (/[，。；：！？“”"]/.test(before) && before.length > 12) cur.preface = before;
        else if (before) cur.body.push(before);
        if (after) cur.body.push(after);
        continue;
      }
      cur.body.push(rest);
    }
  }
  flush();
  return poems;
}

const catalog = JSON.parse(fs.readFileSync('sources/zdic-ciji/catalog.json', 'utf8'));
const all = [];
const pages = [];
const stats = [];

// 不收：正文缺失或非词的集
// 1094 饮水词（页面只有作者小传）、1080 婉约词（只有前言）、1077 白朴集（元散曲，非词牌）、
// 1025 唐宋名家词选（繁体、每句一行的特殊版式，混有目录与小传）
const SKIP_BOOKS = new Set(['1094', '1080', '1077', '1025']);

// 朝代：除五代李煜外都是宋人（词集书目均为宋词别集）
const DYNASTY = { '1034': '五代' };
const dynastyOf = id => DYNASTY[id] || '宋';

for (const book of catalog) {
  if (SKIP_BOOKS.has(book.id)) continue;
  const file = path.join(RAW, `${book.id}.html`);
  if (!fs.existsSync(file)) continue;
  const text = extractBody(fs.readFileSync(file, 'utf8'));
  pages.push({ id: book.id, title: book.title, author: book.author, text });
  const meta = { bookId: book.id, book: book.title, author: book.author, dynasty: dynastyOf(book.id) };
  const poems = parseBook(text, meta);

  // 句级切分 + 清理
  for (const p of poems) {
    let s = p.body.join(' ').replace(/\u3000/g, ' ').replace(/\\/g, ' ').replace(/\s+/g, ' ').trim();
    p.lines = s ? s.split(/(?<=[，。；：！？])/).map(x => x.trim()).filter(Boolean) : [];
    // 「点绛唇咏御射 秋劲风高，」这种：词牌与词题之间没分隔，首句里带出一个短词题
    if (!p.titleNote && p.lines.length) {
      const m = p.lines[0].match(/^([^，。；：！？]{2,8})\s+([^，。；：！？]+[，。；：！？]?)$/);
      if (m && !/[（(）)《》]/.test(m[1])) { p.titleNote = m[1]; p.lines[0] = m[2]; }
    }
    if (p.preface) p.preface = p.preface.replace(/\\\s*$/, '').trim();
    delete p.body;
    if (p.lines.length) all.push({ ...p, collection: p.book });
  }
  const tuned = poems.filter(p => p.tune).length;
  stats.push({ id: book.id, book: book.title, poems: poems.length, tuned, chars: text.length });
}

fs.writeFileSync(OUT, all.map(p => JSON.stringify(p)).join('\n') + '\n');
// 正文纯文本另存一份：不经过切词处理，供以后与别的数据源逐字比对
fs.writeFileSync('sources/zdic-ciji/pages.ndjson', pages.map(p => JSON.stringify(p)).join('\n') + '\n');

console.log('词集', catalog.length, '本 | 词条', all.length);
console.log('表外词牌', unknown.size, ':', [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n, c]) => `${n}×${c}`).join(' '));
const bad = stats.filter(s => s.tuned === 0 || s.poems < 3);
console.log('异常（识别词牌 0 或词条 <3）:', bad.length);
for (const s of bad) console.log(`  ${s.id} ${s.book} 词条${s.poems} 有牌${s.tuned} ${s.chars}字`);
console.log('\n按本统计：');
for (const s of stats) console.log(`  ${s.id}\t${s.book}\t${s.poems}\t有牌${s.tuned}`);
