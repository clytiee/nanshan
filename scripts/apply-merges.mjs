// 【已停用】删除换行同样按“当前样本的短行号”记，换样本就错位，TSV 已不再导出这一列。
// 现在落库的是「确认断句」（apply-wpl.mjs）。保留本脚本只为兼容旧 TSV。
// 把标注页导出的"删除换行"（TSV 第 7 列）回写进 tune-patterns.json
// 语义：在第 i 个短行之后不换行，与下一短行合并（breaks 的反向操作，对句号结尾的行也有效）
// 每行格式：词牌 \t 各阕行数 \t 主模板行数 \t 样本数 \t 疑难 \t 手动换行 \t 删除换行
// 用法：node scripts/apply-merges.mjs  （幂等）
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
  if (cells.length < 8) { skipped.push('TSV 已不再导出删除换行列，跳过'); break; }
  const tune = cells[0];
  const mrgRaw = cells[6];
  if (!tune || !mrgRaw || !mrgRaw.trim()) continue;
  const def = data.tunes[tune];
  if (!def || !def.patterns || !def.patterns[0]) { skipped.push(tune + '：词牌不存在'); continue; }

  const shortRows = String(def.patterns[0].p).split('/').filter(Boolean).length;
  const mrgs = mrgRaw.split(',').map(s => parseInt(s, 10)).filter(n => Number.isFinite(n) && n > 0);
  const outOfRange = mrgs.filter(n => n >= shortRows);
  if (outOfRange.length) { skipped.push(tune + '：行号越界 ' + outOfRange.join(',') + '（共 ' + shortRows + ' 短行）'); continue; }

  def.merges = mrgs;
  // 同一处既断又合时以合并为准
  if (Array.isArray(def.breaks)) {
    def.breaks = def.breaks.filter(n => !mrgs.includes(n));
    if (!def.breaks.length) delete def.breaks;
  }
  applied++;
}

fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
console.log(`删除换行写入 ${applied} 个词牌；跳过 ${skipped.length} 个`);
if (skipped.length) console.log('  ' + skipped.slice(0, 10).join('\n  '));
