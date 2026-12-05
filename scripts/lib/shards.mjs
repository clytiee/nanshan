// 分片打包：按集子切片 + 余数汇总成尾片
//
// 为什么按集子切：分片是随机抽样的单位（pick.js 先随机片、再随机一首命中），
// 所以片长必须接近一致，否则小集子会被放大。整池顺序每 200 首切一片虽然片长均匀，
// 但只要插入一本新集子，插入点之后的每一片内容都会顺移，diff 变成 O(整个池)。
// 按集子切：每本书自己切整片，各自的余数凑成尾片，改一本书只重写它自己和尾片。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { COLLECTION_SLUGS } from './collection-slugs.mjs';

export const SHARD_SIZE = 200;

/** 集子名 → 文件名前缀；未登记的集子回退成 c+哈希 */
export function collectionSlug(name) {
  const key = String(name || '');
  if (COLLECTION_SLUGS[key]) return COLLECTION_SLUGS[key];
  return 'c' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 6);
}

/**
 * 切成 [{ name, items }]：
 * - 每个集子按 size 切整片，命名 <slug>-001 <slug>-002 …
 * - 默认 perCollection=true：不汇总余数，每本集子自己的末片就是短片（如 181 首 → <slug>-001），
 *   一本书的增删只动它自己的片；片长不齐的抽样偏置由 pick.js 按 shardCounts 加权抵消。
 * - perCollection=false 时各集子不足一片的余数汇总，按 size 填满，命名 _tail-01 _tail-02 …（旧口径）。
 */
export function packPool(items, size = SHARD_SIZE, { perCollection = true } = {}) {
  const byCollection = new Map();
  for (const it of items) {
    const key = it.collection || '未分类';
    if (!byCollection.has(key)) byCollection.set(key, []);
    byCollection.get(key).push(it);
  }
  const groups = [];
  const tails = [];
  for (const [collection, list] of byCollection) {
    const slug = collectionSlug(collection);
    let n = 0;
    for (let i = 0; i < list.length; i += size) {
      const chunk = list.slice(i, i + size);
      if (!perCollection && chunk.length < size) { tails.push(...chunk); continue; }
      groups.push({
        name: `${slug}-${String(++n).padStart(3, '0')}`,
        items: chunk,
        collections: [collection],
      });
    }
  }
  let buf = [];
  let t = 0;
  const flushTail = () => {
    const cols = new Set();
    for (const it of buf) if (it.collection) cols.add(it.collection);
    groups.push({ name: `_tail-${String(++t).padStart(2, '0')}`, items: buf, collections: [...cols] });
    buf = [];
  };
  for (const it of tails) {
    buf.push(it);
    if (buf.length === size) flushTail();
  }
  if (buf.length) flushTail();
  return groups;
}

/**
 * 集子 → 分片：每本留首片和末片（去重），体积小又能发现整本缺失。
 * 整片是指该集子自己的 <slug>-NNN；小集子的余数落在混合的 _tail 片里，
 * 只有完全没有整片的集子才记尾片——否则删一个尾片会把一堆小集子全判缺失。
 */
export function mapCollectionShards(groups, relDir = '') {
  const all = {};
  for (const g of groups) {
    for (const c of g.collections || []) (all[c] = all[c] || []).push({ name: g.name, dir: g.dir || relDir });
  }
  const out = {};
  for (const [c, list] of Object.entries(all)) {
    const own = list.filter(x => !x.name.startsWith('_tail-'));
    const tails = list.filter(x => x.name.startsWith('_tail-'));
    const keep = own.length ? [own[0], own[own.length - 1]] : tails.slice(0, 1);
    const seen = new Set();
    out[c] = keep
      .filter(x => (seen.has(x.name) ? false : (seen.add(x.name), true)))
      .map(x => `${(x.dir || '').replace(/\\/g, '/')}${x.dir ? '/' : ''}${x.name}.ndjson`);
  }
  return out;
}

/** 读回某个池的全部条目（按文件名排序，与写盘顺序一致） */
export function readPool(dataDir, poolKey) {
  const dir = path.join(dataDir, poolKey);
  if (!fs.existsSync(dir)) return [];
  // 尾片（_tail-*）必须排在最后读：它是各集子的余数，重写时会被放回各自集子的末尾。
  // 按字节序 '_' 会排在字母前面，余数就会被倒到集子开头，整池顺序全变（diff 变 O(整池)）。
  const order = f => (f.startsWith('_tail-') ? '1' + f : '0' + f);
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort((a, b) => (order(a) < order(b) ? -1 : 1))
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

/** 重写某个池的全部分片，返回 shards 列表（相对 dataDir 的路径） */
export function writePool(dataDir, poolKey, items, { size = SHARD_SIZE, perCollection = true } = {}) {
  return writePoolPack(dataDir, poolKey, items, { size, perCollection }).shards;
}

/** 同 writePool，另外把分片分组交出去（applyPool 用它算 collectionShards）
 *  collectionDirs：{ 集子名: 子目录 }，让某本的分片落到独立的 data/<子目录>/ 下；
 *  余数尾片若只含这一个集子，也跟着走；剩下的一律放 data/<poolKey>/。
 */
export function writePoolPack(dataDir, poolKey, items, { size = SHARD_SIZE, collectionDirs = {}, perCollection = true } = {}) {
  const groups = packPool(items, size, { perCollection });
  for (const g of groups) {
    const dirs = new Set((g.collections || []).map(c => collectionDirs[c]).filter(Boolean));
    g.dir = dirs.size === 1 ? [...dirs][0] : poolKey;
  }
  // 清理范围要覆盖池目录与所有登记过的集子目录，否则集子变少后旧分片残留会被 readPool 读进来
  const writeDirs = new Set([poolKey, ...Object.values(collectionDirs).filter(Boolean), ...groups.map(g => g.dir)]);
  for (const d of writeDirs) {
    const dir = path.join(dataDir, d);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
  }
  for (const g of groups) {
    fs.writeFileSync(
      path.join(dataDir, g.dir, g.name + '.ndjson'),
      g.items.map(x => JSON.stringify(x)).join('\n') + '\n',
      'utf8',
    );
  }
  const shards = groups.map(g => `${g.dir}/${g.name}.ndjson`);
  return { shards, groups };
}

/** 写盘 + 同步 index.json 里该池的 count / shards / collections / collectionShards */
export function applyPool(index, dataDir, poolKey, items, options) {
  const meta = index.pools.find(p => p.key === poolKey);
  if (!meta) throw new Error('index.json 里没有池 ' + poolKey);
  const { shards, groups } = writePoolPack(dataDir, poolKey, items, options);
  const collections = {};
  for (const it of items) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
  // 每片的首数：pick.js 用它把「随机片」改成按片内首数加权，片长不齐也不会偏置
  const shardCounts = {};
  for (const g of groups) shardCounts[`${g.dir}/${g.name}.ndjson`] = g.items.length;
  meta.count = items.length;
  meta.shards = shards;
  meta.shardCounts = shardCounts;
  meta.collections = collections;
  meta.collectionShards = mapCollectionShards(groups, poolKey);
  return { count: items.length, shards, collections, shardCounts };
}

/** 重算 total 并写回 index.json */
export function finalizeIndex(index, dataDir) {
  index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
  index.builtAt = new Date().toISOString();
  fs.writeFileSync(path.join(dataDir, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
  return index.total;
}
