import { getCustomPool } from './custom-pools.js';

let indexCache = null;
let basePools = [];
let customPools = [];
const shardCache = new Map();

export async function loadIndex() {
  if (indexCache) return indexCache;
  const res = await fetch(chrome.runtime.getURL('data/index.json'));
  indexCache = await res.json();
  basePools = indexCache.pools || [];
  return indexCache;
}

/** 设置页新增/删除自定义作者池后调用，把它们并入可随机池 */
export function registerCustomPools(list = []) {
  customPools = list.map(p => ({ ...p, custom: true, label: p.author, shards: [] }));
  if (indexCache) indexCache.pools = [...basePools, ...customPools];
}

export function activePools(index, settings) {
  return index.pools.filter(p => p.count > 0 && settings.pools?.[p.key] !== false);
}

async function loadShard(relPath) {
  if (shardCache.has(relPath)) return shardCache.get(relPath);
  const res = await fetch(chrome.runtime.getURL('data/' + relPath));
  const text = await res.text();
  const items = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  shardCache.set(relPath, items);
  return items;
}

/** 精选集（core）的命中概率：其余概率才落到其他已启用池 */
const CORE_PICK_PROB = 0.75;

/**
 * 随机取一首。
 * 优先在精选集里挑（CORE_PICK_PROB），剩下的概率按首数在其他池间加权；
 * 同池内先随机片、再随机首；excludeIds 用于避开最近读过的，最多重试 12 次。
 */
export async function pickPoem(index, settings, excludeIds = new Set()) {
  const pools = activePools(index, settings);
  if (!pools.length) return null;
  const core = pools.find(p => p.key === 'core') || null;
  const others = pools.filter(p => p.key !== 'core');
  const total = others.reduce((s, p) => s + p.count, 0);

  const choosePool = () => {
    if (core && (!others.length || Math.random() < CORE_PICK_PROB)) return core;
    if (!others.length) return core;
    let r = Math.random() * total;
    for (const p of others) {
      if (r < p.count) return p;
      r -= p.count;
    }
    return others[others.length - 1];
  };

  for (let attempt = 0; attempt < 12; attempt++) {
    const pool = choosePool();
    if (!pool) continue;
    if (pool.custom) {
      const items = await getCustomPool(pool.key);
      if (!items.length) continue;
      const item = items[Math.floor(Math.random() * items.length)];
      if (!excludeIds.has(item.id)) return item;
      continue;
    }
    const shardPath = pool.shards[Math.floor(Math.random() * pool.shards.length)];
    const items = await loadShard(shardPath);
    if (!items.length) continue;
    const item = items[Math.floor(Math.random() * items.length)];
    if (!excludeIds.has(item.id)) return item;
  }
  // 兜底：忽略去重，优先精选
  const pool = (core && !core.custom) ? core : (pools.find(p => !p.custom) || pools[0]);
  if (pool.custom) {
    const items = await getCustomPool(pool.key);
    return items[0] || null;
  }
  const items = await loadShard(pool.shards[0]);
  return items[0] || null;
}

/** 按 id 精确找回一首（全页/历史跳转用），走索引全池扫描 */
export async function findById(index, id) {
  for (const pool of index.pools) {
    for (const shard of pool.shards || []) {
      const items = await loadShard(shard);
      const hit = items.find(x => x.id === id);
      if (hit) return hit;
    }
  }
  // 自定义作者池没有分片，直接查本地库
  for (const p of customPools) {
    const items = await getCustomPool(p.key);
    const hit = items.find(x => x.id === id);
    if (hit) return hit;
  }
  return null;
}
