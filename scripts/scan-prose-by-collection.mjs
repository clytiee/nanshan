// 只读：按集子（collection）统计"疑似散文尾巴"命中率，找出整本同源污染
import fs from 'fs';
import path from 'path';

const ROOT = 'extension/data';
const pools = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).filter(n => n !== 'meta');
const byColl = new Map();

const strip = s => s.replace(/[，。、；：！？“…「」『』（）【】·—\s]/g, '');

for (const pool of pools) {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const fp = path.join(d, e.name); if (e.isDirectory()) walk(fp); else if (e.name.endsWith('.ndjson')) files.push(fp); } };
  walk(path.join(ROOT, pool));
  for (const fp of files) {
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const lines = o.lines || [];
      const key = pool + '/' + (o.collection || '��');
      if (!byColl.has(key)) byColl.set(key, { n: 0, hit: 0, chars: 0 });
      const s = byColl.get(key);
      s.n++;
      // 判据收紧：句长 ≥12 且以句号收尾（散文特征），至少 3 句
      const prose = lines.filter(l => strip(l).length >= 12 && /[。！？”]$/.test(l));
      if (prose.length >= 3 && prose.join('').length >= lines.join('').length * 0.2) {
        s.hit++; s.chars += prose.join('').length;
      }
    }
  }
}
const rows = [...byColl].filter(([, v]) => v.hit > 0).sort((a, b) => b[1].hit / b[1].n - a[1].hit / a[1].n);
for (const [k, v] of rows) console.log(`${(v.hit / v.n * 100).toFixed(1)}%\t${v.hit}/${v.n}\t${(v.chars / 10000).toFixed(1)}万字\t${k}`);
