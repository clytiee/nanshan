// 盘点点：字数吻合的作品里，句读序列是否也与模板短行完全一致（决定能否严格按标点断行）
// 用法：node scripts/check-break-safety.mjs
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'extension/data';
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const tunes = JSON.parse(fs.readFileSync(path.join(DATA, 'tune-patterns.json'), 'utf8')).tunes;

const PART = /[，。；：？！、…·—""''《》（）〈〉「」『』\s]/;
const PUNCT_G = new RegExp(PART.source, 'g');
const END = /[，。；：？！、…·—]/;

const normTune = n => { const p = String(n || '').split(/[・·]/); return p[p.length - 1].trim(); };

/** 按标点切句，返回每句字数 */
function senChars(text) {
  const out = [];
  let n = 0;
  for (const ch of text) {
    if (PART.test(ch)) {
      if (n) { out.push(n); n = 0; }
    } else n++;
  }
  if (n) out.push(n);
  return out;
}

let sameWord = 0;      // 字数吻合
let safe = 0;          // 每个断点都落在标点边界（硬切不会切进字中间）
let unsafe = 0;        // 有断点落在字中间（会跨字）
const samples = [];
const seen = new Set();

for (const pool of index.pools) {
  for (const shard of pool.shards) {
    const file = path.join(DATA, shard);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const it = JSON.parse(line);
      if (seen.has(it.id) || !it.rhythmic) continue;
      seen.add(it.id);
      const def = tunes[normTune(it.rhythmic)];
      if (!def || !def.layout) continue;
      const text = (it.lines || []).join('');
      const len = text.replace(PUNCT_G, '').length;
      if (len !== def.layout.words) continue;
      sameWord++;
      // 断点按 layout 的行（块）算，这才是插件实际使用的断行单位
      const tpl = def.layout.wordsPerLine.slice();
      const seq = senChars(text);
      // 断点集合：模板每行末尾对应的字数位置；句边界集合：数据里每个标点后的位置
      const bounds = new Set();
      let a = 0;
      for (const n of seq) { a += n; bounds.add(a); }
      let b = 0;
      let bad = 0;
      for (const n of tpl) { b += n; if (!bounds.has(b)) bad++; }
      if (bad === 0) safe++;
      else {
        unsafe++;
        if (samples.length < 8) samples.push(`${bad}/${tpl.length} 个断点跨字：${it.title}（${it.author}）句 ${seq.join('/')} vs 模板 ${tpl.join('/')}`);
      }
    }
  }
}

console.log(`字数吻合 ${sameWord} 首`);
console.log(`  断点全落在标点边界（不会跨字）：${safe}（${(safe / sameWord * 100).toFixed(1)}%）`);
console.log(`  有断点跨字：${unsafe}（${(unsafe / sameWord * 100).toFixed(1)}%）`);
if (samples.length) console.log('样例：\n  ' + samples.join('\n  '));
