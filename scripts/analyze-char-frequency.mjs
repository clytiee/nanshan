// 统计每个字在「单篇作品内」的分布：出现多少篇、篇内平均几次、单篇最多几次
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'extension/data';
const OUT = 'analysis/char-frequency.json';

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ndjson')) files.push(p);
  }
})(ROOT);

const stat = new Map(); // char -> {docs,total,max,maxTitle,maxId}
let poems = 0;
let totalChars = 0;
const lenBuckets = [];

for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const line of txt.split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const body = [o.preface || '', ...(o.lines || [])].join('');
    if (!body) continue;
    poems++;
    totalChars += body.length;
    const local = new Map();
    for (const ch of body) {
      const c = ch.codePointAt(0);
      if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) {
        local.set(ch, (local.get(ch) || 0) + 1);
      }
    }
    lenBuckets.push(local.size);
    for (const [ch, n] of local) {
      let s = stat.get(ch);
      if (!s) { s = { docs: 0, total: 0, max: 0, title: '', id: '' }; stat.set(ch, s); }
      s.docs++;
      s.total += n;
      if (n > s.max) {
        s.max = n;
        s.title = o.title || '';
        s.id = o.id || '';
      }
    }
  }
}

const rows = [...stat.entries()]
  .filter(([, s]) => s.docs >= 2)
  .map(([ch, s]) => [ch, s.docs, s.total, s.max, s.title])
  .sort((a, b) => b[2] - a[2]);

lenBuckets.sort((a, b) => a - b);
const avgLen = lenBuckets.reduce((a, b) => a + b, 0) / lenBuckets.length;

const data = {
  builtAt: new Date().toISOString().slice(0, 10),
  poems,
  charKinds: stat.size,
  totalChars,
  avgDistinct: +avgLen.toFixed(1),
  medianDistinct: lenBuckets[Math.floor(lenBuckets.length / 2)],
  rows
};
fs.mkdirSync('analysis', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(data));

console.log(`诗 ${poems} 首，字种 ${stat.size}，总字数 ${totalChars}`);
console.log(`每首平均 ${data.avgDistinct} 个不同字，中位 ${data.medianDistinct}`);
console.log(`入库 ${rows.length} 行（docs>=2），JSON ${(fs.statSync(OUT).size / 1024).toFixed(0)}KB`);
console.log('\n总次数前 12：', rows.slice(0, 12).map(r => `${r[0]}(${r[2]})`).join(' '));
const byDup = [...rows].filter(r => r[1] >= 200).sort((a, b) => b[2] / b[1] - a[2] / a[1]);
console.log('篇内重复度前 12：', byDup.slice(0, 12).map(r => `${r[0]}(${(r[2] / r[1]).toFixed(1)}×/${r[1]}篇)`).join(' '));
