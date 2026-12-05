// shiji 池反斜杠清理补丁：汉典古籍 raw 里的 `\` 是站内链接标记
// （生僻字后挂词典链接「琅玕\实」、出处路径分隔「書名\篇名」），入库时没滤掉。
// 本补丁对池内所有条目的字符串字段做剔除，**id 保持不变**（避免收藏/历史引用失效）。
//
// 治本已在 make-shi-ndjson.mjs 加 stripBs（源 ndjson 已重建干净）；
// 池是构建产物且不能整池重建（后置并入的集子会丢），故走外科手术。
//
// 用法：node scripts/fix-backslash.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPool, packPool, mapCollectionShards } from './lib/shards.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const KEY = 'shiji';
const DRY = process.argv.includes('--dry');
const SHARD_SIZE = 200; // profiles.json shardSize

const stripBs = (s) => s.replace(/\\/g, '');

/** 深度剔除字符串值里的反斜杠；id 不动（十进制 hex 无反斜杠，保险起见跳过） */
function scrub(v) {
  if (typeof v === 'string') return stripBs(v);
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = k === 'id' ? x : scrub(x);
    return out;
  }
  return v;
}

const items = readPool(DATA, KEY);
let changed = 0; let hits = 0;
const patched = items.map(it => {
  const after = scrub(it);
  if (JSON.stringify(after) !== JSON.stringify(it)) {
    changed++;
    hits += (JSON.stringify(it).match(/\\\\/g) || []).length;
  }
  return after;
});
console.log(`shiji 池 ${items.length} 条，改动 ${changed} 条（约 ${hits} 处反斜杠）`);

const sample = patched.filter(it => JSON.stringify(it).includes('\\\\'));
if (sample.length) {
  console.log('仍残留', sample.length, '条（应为 0）：');
  for (const s of sample.slice(0, 3)) console.log('  !', s.title);
}
if (DRY) {
  const demo = patched.filter(it => /琅玕|锦堂春|诚斋杂记|李自成传/.test(JSON.stringify(it)));
  for (const d of demo.slice(0, 6)) console.log('  ', d.title, '|', (d.lines || [])[0]);
  process.exit(0);
}

/* ---------- 写盘：先写后删，绕开 safe-delete shim 的延迟回收（同 patch-yuefu） ---------- */
const poolDir = path.join(DATA, KEY);
const groups = packPool(patched, SHARD_SIZE);
const newNames = new Set();
for (const g of groups) {
  g.dir = KEY;
  newNames.add(g.name + '.ndjson');
  fs.writeFileSync(path.join(poolDir, g.name + '.ndjson'), g.items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
}
let removed = 0;
for (const f of fs.readdirSync(poolDir)) {
  if (f.endsWith('.ndjson') && !newNames.has(f)) { fs.unlinkSync(path.join(poolDir, f)); removed++; }
}
console.log(`写入 ${groups.length} 片，清理孤儿 ${removed} 片`);

/* ---------- 同步 index.json ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
if (!meta) throw new Error('index.json 里没有池 ' + KEY);
const collections = {};
for (const it of patched) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
meta.count = patched.length;
meta.shards = groups.map(g => `${KEY}/${g.name}.ndjson`);
meta.shardCounts = Object.fromEntries(groups.map(g => [`${KEY}/${g.name}.ndjson`, g.items.length]));
meta.collections = collections;
meta.collectionShards = mapCollectionShards(groups, KEY);
index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
console.log('index.total =', index.total);

// 回读对账
const recheck = readPool(DATA, KEY);
console.log('回读', recheck.length, '条，', recheck.length === patched.length ? '对账一致' : '!!! 对账不一致');
