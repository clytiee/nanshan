// 把标注页「确认断句」的结果（TSV 最后一列，每行字数）回写进 tune-patterns.json
// 语义：def.wordsPerLine 就是该词牌人工确认后的版式，build-tune-layout 会直接采用
// 每行格式：词牌 \t 各阕行数 \t 主模板行数 \t 样本数 \t 疑难 \t 确认断句
// 用法：node scripts/apply-wpl.mjs  （幂等）
import fs from 'node:fs';

const TSV = 'scripts/tune-stanzas.tsv';
const FILE = 'extension/data/tune-patterns.json';
const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const lines = fs.readFileSync(TSV, 'utf8').split('\n').filter(Boolean);
let applied = 0;
const skipped = [];

for (const raw of lines) {
  if (raw.startsWith('#')) continue;
  const cells = raw.split('\t');
  const tune = cells[0];
  const wplRaw = cells[5];
  if (!tune || !wplRaw || !wplRaw.trim()) continue;
  const def = data.tunes[tune];
  if (!def) { skipped.push(tune + '：词牌不存在'); continue; }

  const wpl = wplRaw.split(',').map(s => parseInt(s, 10)).filter(n => Number.isFinite(n) && n > 0);
  if (!wpl.length) continue;
  const chars = def.layout ? def.layout.words : null;
  if (chars && wpl.reduce((a, b) => a + b, 0) !== chars) {
    skipped.push(tune + '：确认断句合计 ' + wpl.reduce((a, b) => a + b, 0) + ' ≠ 词牌总字数 ' + chars);
    continue;
  }

  def.wordsPerLine = wpl;
  applied++;
}

fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
console.log(`确认断句写入 ${applied} 个词牌；跳过 ${skipped.length} 个`);
if (skipped.length) console.log('  ' + skipped.slice(0, 10).join('\n  '));
