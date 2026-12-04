// 只读扫描 v2：用"长句占比"识别散文尾巴（序/注释/译文/赏析），统计规模与体积。
import fs from 'fs';
import path from 'path';

const ROOT = 'extension/data';
const pools = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).filter(n => n !== 'meta');

const out = [];
for (const pool of pools) {
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp); else if (e.name.endsWith('.ndjson')) files.push(fp);
    }
  };
  walk(path.join(ROOT, pool));
  let poems = 0, prosePoems = 0, proseChars = 0;
  for (const fp of files) {
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const lines = o.lines || []; poems++;
      const long = lines.filter(l => l.replace(/[，。、；：！？“…」』）】]/g, '').length >= 9);
      if (long.length >= 3) {
        prosePoems++; proseChars += long.join('').length;
        if (out.length < 25) out.push({ pool, id: o.id, t: o.title, n: lines.length, long: long.length, first: long[0].slice(0, 20) });
      }
    }
  }
  if (prosePoems) console.log(`${pool}\t${poems} 首\t长句≥3 行的 ${prosePoems} 首\t${(proseChars / 10000).toFixed(1)} 万字`);
}
console.log('--- 样本');
console.log(out.map(o => `${o.pool} ${o.id} ${o.t} [${o.long}/${o.n}] ${o.first}`).join('\n'));
