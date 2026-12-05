// ciji / zdic 两池的汉典内联标记清理补丁：删除 `//`（注释/词题/宫调分隔符）
// 与 `|《调名》|`（集曲借调标注）。清理规则见 lib/zdic-markers.mjs。
// 文字一律保留原位（注的边界在原站已丢失，无法无损还原），id 不变。
//
// 治本：parse-zdic-ciji.mjs / parse-zdic-quansongci.mjs 的 extractBody 已接入清理，
// 源 ndjson 重建后干净；池是构建产物，走外科手术。
//
// 前置：node scripts/parse-zdic-ciji.mjs && node scripts/parse-zdic-quansongci.mjs
// 用法：node scripts/fix-slash-markers.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPool, packPool, mapCollectionShards } from './lib/shards.mjs';
import { scrubZdic, cleanZdicMarkers } from './lib/zdic-markers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const POOLS = ['ciji', 'zdic'];
const DRY = process.argv.includes('--dry');
const SHARD_SIZE = 200; // profiles.json shardSize

let tChanged = 0, tHits = 0;
for (const KEY of POOLS) {
  const items = readPool(DATA, KEY);
  let changed = 0, hits = 0;
  const patched = items.map(it => {
    const after = scrubZdic(it);
    // 标记删除后可能留下空行（如全宋词的 || 脚注标记独占一行）
    for (const k of ['lines', 'stanzas']) {
      if (Array.isArray(after[k])) after[k] = after[k].map(x => Array.isArray(x) ? x.filter(s => String(s).trim()) : x).filter(x => Array.isArray(x) ? x.length : String(x).trim());
    }
    if (JSON.stringify(after) !== JSON.stringify(it)) {
      changed++;
      hits += (JSON.stringify(it).match(/\/\/|\|《/g) || []).length;
    }
    return after;
  });
  console.log(`${KEY} 池 ${items.length} 条，改动 ${changed} 条（${hits} 处标记）`);
  tChanged += changed; tHits += hits;

  const demo = patched.filter(it => JSON.stringify(it).match(/\/\/|\|《/));
  if (demo.length) {
    console.log('  仍残留', demo.length, '条（应为 0）：');
    for (const d of demo.slice(0, 3)) console.log('   !', d.title);
  }
  if (DRY) {
    for (const it of patched.filter(it => /泛声同此|般涉调|诗曰|醉蓬莱|锦园春/.test(JSON.stringify(it))).slice(0, 6)) {
      console.log('  ', it.title, '|', (it.lines || [])[0], '| preface:', (it.preface || '').slice(0, 30));
    }
    continue;
  }

  /* ---------- 写盘：先写后删（同 patch-yuefu） ---------- */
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

  /* ---------- index 同步 ---------- */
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
  fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');

  const recheck = readPool(DATA, KEY);
  console.log(`  写入 ${groups.length} 片，孤儿 ${removed}，回读 ${recheck.length} 条${recheck.length === patched.length ? '，对账一致' : '，!!! 对账不一致'}`);
}

if (!DRY) {
  const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
  index.builtAt = new Date().toISOString();
  fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
  console.log('index.total =', index.total);
}
console.log(`合计改动 ${tChanged} 条 / ${tHits} 处`);
