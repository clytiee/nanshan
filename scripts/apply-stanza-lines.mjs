// 把 scripts/tune-stanzas.tsv 的分阕行数写成词牌元数据（行口径，就是标注页里看到的行）
// 写入字段：def.stanzas = [4,5]（各阕行数，按模板行，不含标点）
// 兼容旧 TSV：若合计等于"短行数"，先换算成行再写；并把 TSV 就地改写成行口径。
// 用法：node scripts/apply-stanza-lines.mjs
import fs from 'node:fs';

const TSV = 'scripts/tune-stanzas.tsv';
const JSON_PATH = 'extension/data/tune-patterns.json';

const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const raw = fs.readFileSync(TSV, 'utf8').split(/\r?\n/);
const head = [];
const body = [];
for (const line of raw) {
  if (!line) continue;
  if (line.startsWith('#')) head.push(line); else body.push(line);
}

/** 模板行（块）：连续以 C 结尾的短行合并成一行，人工断行处不合并。返回每块占用的短行数 */
function blocksOf(def) {
  const rows = String(def.patterns[0].p).split('/').filter(Boolean);
  const brk = new Set((Array.isArray(def.breaks) ? def.breaks : []).map(n => n - 1));
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    let used = 1;
    while (i < rows.length - 1 && /C$/.test(rows[i]) && !brk.has(i)) { i++; used++; }
    out.push(used);
  }
  return out;
}

let written = 0;
let migrated = 0;
const skipped = [];
const outBody = [];

for (const line of body) {
  const cells = line.split('\t');
  const tune = (cells[0] || '').trim();
  const shapeText = (cells[1] || '').trim();
  if (!tune) continue;
  const def = data.tunes[tune];
  if (!def) { skipped.push(tune + '（词牌表里没有）'); outBody.push(line); continue; }

  const blocks = blocksOf(def);
  const shortRows = String(def.patterns[0].p).split('/').filter(Boolean).length;

  if (!shapeText) { outBody.push(line); continue; }

  let parts = shapeText.split(',').map(s => parseInt(s, 10));
  if (parts.some(n => !Number.isFinite(n) || n <= 0)) { skipped.push(tune + '（行数解析失败：' + shapeText + '）'); outBody.push(line); continue; }

  const sum = parts.reduce((a, b) => a + b, 0);

  // 旧口径（短行）：换算成行数，落在块中间的就近吸附到块边界
  // 已确认断句（def.wordsPerLine）的词牌，TSV 第 2 列一定是行口径，绝不能按短行再换一次
  const hasWpl = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length > 0;
  if (!hasWpl && sum === shortRows && sum !== blocks.length) {
    const lines = [];
    let prev = 0;
    let rowFrom = 0;
    let blockFrom = 0;
    for (const n of parts) {
      const rowTo = rowFrom + n;
      // 找距离 rowTo 最近的块边界
      let blockTo = blockFrom;
      let acc = rowFrom;
      while (blockTo < blocks.length && acc < rowTo) { acc += blocks[blockTo]; blockTo++; }
      if (acc !== rowTo && blockTo > blockFrom + 1) {
        // 落在块中间：比较前后边界，取近的
        const prevAcc = acc - blocks[blockTo - 1];
        if (rowTo - prevAcc < acc - rowTo) blockTo--;
      }
      lines.push(blockTo - blockFrom);
      rowFrom = rowTo;
      blockFrom = blockTo;
      prev = blockTo;
    }
    parts = lines;
    migrated++;
  }

  const sumNow = parts.reduce((a, b) => a + b, 0);
  // 行数基准：已确认断句的词牌以 wordsPerLine 的行数为准（模板行数只是旧口径兜底）
  const expected = Array.isArray(def.wordsPerLine) && def.wordsPerLine.length
    ? def.wordsPerLine.length : blocks.length;
  if (sumNow !== expected) {
    skipped.push(`${tune}：各阕合计 ${sumNow} 行，当前行数 ${expected}`);
    outBody.push(line);
    continue;
  }
  if (parts.length < 2) { skipped.push(tune + '（只有一阕）'); outBody.push(line); continue; }
  if (parts.length > 6) { skipped.push(tune + '（分了 ' + parts.length + ' 阕）'); outBody.push(line); continue; }

  def.stanzas = parts;
  delete def.stanzaLines;
  written++;
  outBody.push([tune, parts.join(','), cells[2] ?? blocks.length, cells[3] ?? '', cells[4] ?? '', cells[5] ?? ''].join('\t'));
}

// 清掉其余词牌上遗留的短行口径字段
for (const def of Object.values(data.tunes)) {
  if (def.stanzaLines && !def.stanzas) delete def.stanzaLines;
}

fs.writeFileSync(JSON_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
// TSV 常被标注页占用着文件句柄，写回失败不影响元数据；需要时在页面重新导出即可
let tsvNote = '';
try {
  fs.writeFileSync(TSV, [...head, ...outBody].join('\n') + '\n', 'utf8');
  tsvNote = '（TSV 已同步为行口径）';
} catch {
  tsvNote = '（TSV 正被标注页占用，未回写；请在页面重新导出一次）';
}

console.log(`写入 ${written} 个词牌的 stanzas（行口径），其中由短行换算 ${migrated} 个 ${tsvNote}`);
if (skipped.length) console.log('跳过：\n  ' + skipped.join('\n  '));
