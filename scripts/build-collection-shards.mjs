// 给 index.json / index.offline.json 的每个池补 collectionShards：集子 → 代表分片
//
// 只改元数据，不动任何分片文件。为什么需要它：设置页想按「本」判断数据文件在不在，
// 但分片里一本诗可能散在多片，索引原先只有 collections 的计数，没有文件归属。
//
// 用法：node scripts/build-collection-shards.mjs   （幂等，可重复跑）
//
// 口径：
//   - 每个集子记「首片 + 末片」，体积小，又能发现整本被删（首或尾缺一片即判定）
//   - 集子自己的分片是 <slug>-NNN；小集子的余数落在混合的 _tail 片里。
//     只有完全没有自己分片的集子才记尾片——否则删一个尾片会把一堆小集子全判缺失。
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'extension/data';

function collectionsOf(file) {
  const set = new Set();
  if (!fs.existsSync(file)) return set;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let it;
    try { it = JSON.parse(line); } catch { continue; }
    if (it.collection) set.add(it.collection);
  }
  return set;
}

const isTail = rel => /(^|\/)_tail-[^/]*\.ndjson$/.test(rel);

function buildOne(indexName) {
  const p = path.join(DATA, indexName);
  if (!fs.existsSync(p)) return null;
  const index = JSON.parse(fs.readFileSync(p, 'utf8'));
  let pools = 0;
  let books = 0;
  for (const pool of index.pools) {
    if (pool.custom || !Array.isArray(pool.shards) || !pool.shards.length) continue;
    const byCollection = {};
    for (const rel of pool.shards) {
      for (const c of collectionsOf(path.join(DATA, rel))) {
        (byCollection[c] = byCollection[c] || []).push(rel);
      }
    }
    const out = {};
    for (const [c, files] of Object.entries(byCollection)) {
      const own = files.filter(f => !isTail(f));
      const tails = files.filter(isTail);
      const keep = own.length ? [own[0], own[own.length - 1]] : tails.slice(0, 1);
      out[c] = [...new Set(keep)];
    }
    pool.collectionShards = out;
    pools++;
    books += Object.keys(out).length;
  }
  fs.writeFileSync(p, JSON.stringify(index, null, 2), 'utf8');
  console.log(`${indexName}：${pools} 池、${books} 本，${(fs.statSync(p).size / 1024).toFixed(0)} KB`);
  return { pools, books };
}

buildOne('index.json');
buildOne('index.offline.json');
