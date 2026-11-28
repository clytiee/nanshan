// 盘点：有多少作品能按 layout（人工断句后的行结构）断行，多少只能退回原始分行
// 用法：node scripts/check-layout-coverage.mjs
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'extension/data';
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const tunes = JSON.parse(fs.readFileSync(path.join(DATA, 'tune-patterns.json'), 'utf8')).tunes;

const PUNCT = /[，。；：？！、…·—""''《》（）〈〉「」『』\s]/g;

const normTune = name => {
  const s = String(name || '');
  if (!s) return '';
  const parts = s.split(/[・·]/);
  return parts[parts.length - 1].trim();
};

const stat = {
  total: 0,          // 有词牌的作品
  hit: 0,            // 字数吻合，能按 layout 断行
  noLayout: 0,       // 词牌没有 layout
  noTune: 0,         // 词牌不在表里
  diff: { '0': 0, '±1': 0, '±2': 0, other: 0 },
  noStanza: 0,       // 能断行但无分阕（不会插阕间空行）
};
const byTune = new Map();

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
      stat.total++;
      const key = normTune(it.rhythmic);
      const def = tunes[key];
      if (!def) { stat.noTune++; continue; }
      if (!def.layout) { stat.noLayout++; continue; }
      const len = (it.lines || []).join('').replace(PUNCT, '').length;
      const want = def.layout.words;
      const d = len - want;
      if (d === 0) {
        stat.hit++;
        if (!def.layout.stanzas) stat.noStanza++;
        const rec = byTune.get(key) || { hit: 0, miss: 0, diffs: [] };
        rec.hit++;
        byTune.set(key, rec);
      } else {
        stat.diff[Math.abs(d) === 1 ? '±1' : Math.abs(d) === 2 ? '±2' : 'other']++;
        const rec = byTune.get(key) || { hit: 0, miss: 0, diffs: [] };
        rec.miss++;
        if (rec.diffs.length < 4) rec.diffs.push(d);
        byTune.set(key, rec);
      }
    }
  }
}

const pct = n => stat.total ? (n / stat.total * 100).toFixed(1) + '%' : '0%';
console.log(`有词牌的作品 ${stat.total} 首`);
console.log(`  能按 layout 断行：${stat.hit}（${pct(stat.hit)}），其中无分阕 ${stat.noStanza}`);
console.log(`  字数差 ±1：${stat.diff['±1']}，±2：${stat.diff['±2']}，其它：${stat.diff.other}`);
console.log(`  词牌缺 layout：${stat.noLayout}，词牌不在表里：${stat.noTune}`);

const worst = [...byTune.entries()]
  .filter(([, r]) => r.miss > r.hit)
  .sort((a, b) => b[1].miss - a[1].miss)
  .slice(0, 12);
if (worst.length) {
  console.log('命中率不到一半的词牌（前 12）：');
  for (const [t, r] of worst) console.log(`  ${t}：命中 ${r.hit} / 失配 ${r.miss}（字数差 ${r.diffs.join(',')}…）`);
}
