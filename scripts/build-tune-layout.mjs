// 给 tune-patterns.json 的每个词牌补 layout（按"行"计，即人工断句后的行）：
// layout = {
//   lines: 行数,                  // 人工断行后的行数（数据逗号默认不断行，被标为断开的除外）
//   words: 总字数,                // 不含标点
//   wordsPerLine: [13,12,12,…],   // 每行字数（不含标点），按行断行的依据
//   stanzas: [4,5] | null         // 各阕行数
// }
// 数据里的 breaks（手动换行，短行行号）优先于标点：标了断开就不再合并。
// stanzaLines 按"短行"记，这里换算成行数。
// 用法：node scripts/build-tune-layout.mjs  （幂等，可重复跑）
import fs from 'node:fs';

const FILE = 'extension/data/tune-patterns.json';
const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));

let withStanzas = 0;
let noStanzas = 0;
const stray = [];

for (const [tune, def] of Object.entries(data.tunes)) {
  if (!def.patterns || !def.patterns[0]) continue;

  // 人工确认断句：wordsPerLine 直接定义版式（每行字数），不再走标点合并
  const fixed = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length
    && def.wordsPerLine.every(n => Number.isFinite(n) && n > 0) ? def.wordsPerLine.slice() : null;
  if (fixed) {
    const lines = fixed.length;
    const words = fixed.reduce((a, b) => a + b, 0);
    let stanzas = null;
    if (Array.isArray(def.stanzas) && def.stanzas.length > 1
        && def.stanzas.reduce((a, b) => a + b, 0) === lines) {
      stanzas = def.stanzas.slice();
    } else if (Array.isArray(def.stanzas) && def.stanzas.length > 1) {
      stray.push(tune + '：各阕合计 ' + def.stanzas.reduce((a, b) => a + b, 0) + ' ≠ 行数 ' + lines);
    } else {
      stray.push(tune + '：已确认断句，但分阕数对不上行数 ' + lines);
    }
    if (stanzas) withStanzas++; else noStanzas++;
    def.layout = { lines, words, wordsPerLine: fixed, stanzas };
    continue;
  }

  const rows = String(def.patterns[0].p).split('/').filter(Boolean);
  const detail = rows.map(r => ({ chars: parseInt(r, 10) || 0, e: /C$/.test(r) ? 'C' : 'S' }));
  // 人工断行：breaks 里是 1 起的短行行号，表示在该行之后断开
  const brk = new Set((Array.isArray(def.breaks) ? def.breaks : []).map(n => n - 1));
  // 删除换行：merges 里是 1 起的短行行号，表示该行之后与下一行合并（对句号结尾的行也有效）
  const mrg = new Set((Array.isArray(def.merges) ? def.merges : []).map(n => n - 1));
  const joinsAt = i => mrg.has(i) || (detail[i].e === 'C' && !brk.has(i));

  // 合并成行：行末是 C（逗号一类）就与下一短行并成一行；被人工断开的位置不合并
  const blocks = [];
  for (let i = 0; i < detail.length; i++) {
    let chars = detail[i].chars;
    let rowsUsed = 1;
    while (i < detail.length - 1 && joinsAt(i)) {
      i++;
      chars += detail[i].chars;
      rowsUsed++;
    }
    blocks.push({ chars, rows: rowsUsed });
  }

  const lines = blocks.length;
  const words = blocks.reduce((a, b) => a + b.chars, 0);

  let stanzas = null;
  if (Array.isArray(def.stanzas) && def.stanzas.length > 1
      && def.stanzas.reduce((a, b) => a + b, 0) === lines) {
    stanzas = def.stanzas.slice();
  } else if (Array.isArray(def.stanzas) && def.stanzas.length > 1) {
    stray.push(tune + '：各阕合计 ' + def.stanzas.reduce((a, b) => a + b, 0) + ' ≠ 行数 ' + lines);
  } else {
    // 旧数据兜底：stanzaLines 是短行口径，换算成行
    const sl = def.stanzaLines;
    if (Array.isArray(sl) && sl.length > 1 && sl.reduce((a, b) => a + b, 0) === detail.length) {
      const out = [];
      let rowFrom = 0;
      let blockFrom = 0;
      let ok = true;
      for (const n of sl) {
        const rowTo = rowFrom + n;
        let blockTo = blockFrom;
        let acc = rowFrom;
        while (blockTo < blocks.length && acc < rowTo) { acc += blocks[blockTo].rows; blockTo++; }
        if (acc !== rowTo) { ok = false; break; }
        out.push(blockTo - blockFrom);
        rowFrom = rowTo;
        blockFrom = blockTo;
      }
      if (ok && out.reduce((a, b) => a + b, 0) === lines) stanzas = out;
      else stray.push(tune + '：分阕落在句中间，无法换算成行');
    }
  }

  if (stanzas) withStanzas++; else noStanzas++;

  def.layout = { lines, words, wordsPerLine: blocks.map(b => b.chars), stanzas };
}

// 别名继承：名字带 ・/· 的词牌（如「金缕曲・贺新郎」）自身没标分阕时，
// 从末段的正名（贺新郎）继承——前提是每行字数结构完全一致
let aliasFixed = 0;
for (let pass = 0; pass < 3; pass++) {
  for (const [tune, def] of Object.entries(data.tunes)) {
    if (!/[・·]/.test(tune)) continue;
    if (!def.layout || def.layout.stanzas) continue;
    const base = tune.split(/[・·]/).pop().trim();
    const src = data.tunes[base];
    if (!src || !src.layout || !src.layout.stanzas) continue;
    if (JSON.stringify(src.layout.wordsPerLine) !== JSON.stringify(def.layout.wordsPerLine)) continue;
    def.layout.stanzas = src.layout.stanzas.slice();
    def.stanzas = src.layout.stanzas.slice();
    aliasFixed++;
  }
}

fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');

console.log(`layout 写入完成：有阕结构 ${withStanzas} 个，仅行结构 ${noStanzas} 个`);
console.log(`别名继承分阕：${aliasFixed} 个`);
const s1 = data.tunes['浣溪沙']?.layout;
if (s1) console.log('浣溪沙 →', JSON.stringify(s1));
const s2 = data.tunes['水龙吟']?.layout;
if (s2) console.log('水龙吟 →', JSON.stringify(s2));
const s3 = data.tunes['水调歌头']?.layout;
if (s3) console.log('水调歌头 →', JSON.stringify(s3));
if (stray.length) console.log('异常 ' + stray.length + ' 处：\n  ' + stray.slice(0, 12).join('\n  '));

