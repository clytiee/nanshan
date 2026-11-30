import { getCustomPool } from './custom-pools.js';

let indexCache = null;
let basePools = [];
let customPools = [];
const shardCache = new Map();

async function loadIndexFile(name) {
  try {
    const res = await fetch(chrome.runtime.getURL('data/' + name));
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function loadIndex() {
  if (indexCache) return indexCache;
  const [main, offline] = await Promise.all([
    loadIndexFile('index.json'),
    loadIndexFile('index.offline.json'),
  ]);
  // 离线索引不存在（未安装离线库）时等同于只有常规库，行为与原来一致
  const pools = [...(main?.pools || []), ...(offline?.pools || [])];
  indexCache = {
    ...(main || {}),
    pools,
    total: pools.reduce((s, p) => s + (p.count || 0), 0),
  };
  basePools = pools;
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
  try {
    const res = await fetch(chrome.runtime.getURL('data/' + relPath));
    const text = await res.text();
    const items = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
    shardCache.set(relPath, items);
    return items;
  } catch (e) {
    console.warn('分片读取失败', relPath, e);
    return [];
  }
}

/** 精选集（core）的命中概率：其余概率才落到其他已启用池 */
const CORE_PICK_PROB = 0.75;

/**
 * 非精选池的随机权重：按篇数开平方，而不是线性篇数。
 * 线性加权时一个 25 万首的超大池会独占 others 的一半以上（全宋诗约 64%），
 * 开方后压到约 30%，既保留「大池更常出现」，又不会让个别集子霸占随机。
 */
const poolWeight = pool => Math.sqrt(pool.count) || 0;

/** 给条目附上来源池，供页面显示；不改动分片缓存里的原对象 */
function withPool(item, pool) {
  if (!item) return item;
  // 一个池里有多个来源（精选集各选集、词集各本）时，来源标签显示具体那一项
  const multi = !pool.custom && pool.collections && Object.keys(pool.collections).length > 1;
  const label = pool.custom
    ? (pool.label || pool.author)
    : (multi && item.collection ? item.collection : (pool.label || pool.key));
  return { ...item, poolKey: pool.key, poolLabel: label };
}

/** 池内子项是否启用（「诗集」这类池可按单本关掉） */
function itemAllowed(item, pool, settings) {
  const cfg = settings && settings.poolItems && settings.poolItems[pool.key];
  if (!cfg) return true;
  const name = item.collection;
  if (!name) return true;
  return cfg[name] !== false;
}

/** 超长诗文的门槛：正文（标题作者不计）去标点空白后超过这个字数就不随机 */
const LONG_TEXT_LIMIT = 160;

function textChars(item) {
  const text = Array.isArray(item.stanzas) && item.stanzas.length
    ? item.stanzas.flat().join('')
    : (item.lines || []).join('');
  return (text.replace(/\s/g, '').replace(/\p{P}/gu, '').length);
}

function tooLong(item) {
  return textChars(item) > LONG_TEXT_LIMIT;
}

/** 一项是否可进入随机：子项开关 + 超长过滤 */
function accept(item, pool, settings) {
  if (!itemAllowed(item, pool, settings)) return false;
  if (settings && settings.hideLong !== false && tooLong(item)) return false;
  return true;
}

/**
 * 随机取一首。
 * 优先在精选集里挑（CORE_PICK_PROB），剩下的概率按首数在其他池间加权；
 * 同池内先随机片、再随机首；excludeIds 用于避开最近读过的，最多重试 12 次。
 */
const shardSetCache = new Map();

/** 池内按本关掉了部分书时，很多片会整片为空，先算出有可用条目的片（结果缓存） */
async function usableShards(pool, settings) {
  const cfg = settings && settings.poolItems && settings.poolItems[pool.key];
  const hasOff = cfg && Object.values(cfg).some(v => v === false);
  if (!hasOff) return pool.shards || [];
  const key = pool.key + '|' + Object.entries(cfg).filter(([, v]) => v === false).map(([k]) => k).join(',');
  if (shardSetCache.has(key)) return shardSetCache.get(key);
  const list = [];
  for (const s of pool.shards || []) {
    if ((await loadShard(s)).some(it => accept(it, pool, settings))) list.push(s);
  }
  shardSetCache.set(key, list);
  return list;
}

export async function pickPoem(index, settings, excludeIds = new Set()) {
  const pools = activePools(index, settings);
  if (!pools.length) return null;
  const core = pools.find(p => p.key === 'core') || null;
  const others = pools.filter(p => p.key !== 'core');
  const weights = others.map(poolWeight);
  const total = weights.reduce((s, w) => s + w, 0);

  const choosePool = () => {
    if (core && (!others.length || Math.random() < CORE_PICK_PROB)) return core;
    if (!others.length) return core;
    let r = Math.random() * total;
    for (let i = 0; i < others.length; i++) {
      if (r < weights[i]) return others[i];
      r -= weights[i];
    }
    return others[others.length - 1];
  };

  for (let attempt = 0; attempt < 32; attempt++) {
    const pool = choosePool();
    if (!pool) continue;
    if (pool.custom) {
      const items = await getCustomPool(pool.key);
      const ok = items.filter(it => !(settings.hideLong !== false && tooLong(it)));
      if (!ok.length) continue;
      const item = ok[Math.floor(Math.random() * ok.length)];
      if (!excludeIds.has(item.id)) return withPool(item, pool);
      continue;
    }
    const list = await usableShards(pool, settings);
    if (!list.length) continue;
    const shardPath = list[Math.floor(Math.random() * list.length)];
    const items = (await loadShard(shardPath)).filter(it => accept(it, pool, settings));
    if (!items.length) continue;
    const item = items[Math.floor(Math.random() * items.length)];
    if (!excludeIds.has(item.id)) return withPool(item, pool);
  }
  // 兜底：忽略去重，跨所有启用池逐片找第一条可取的（池内按单本关掉的书目也要跳过）
  for (const pool of core ? [core, ...others] : others) {
    if (pool.custom) {
      const items = await getCustomPool(pool.key);
      const ok = items.filter(it => !(settings.hideLong !== false && tooLong(it)));
      if (ok.length) return withPool(ok[0], pool);
      continue;
    }
    for (const shard of pool.shards || []) {
      const hit = (await loadShard(shard)).find(it => accept(it, pool, settings));
      if (hit) return withPool(hit, pool);
    }
  }
  return null;
}

/** 按 id 精确找回一首（全页/历史跳转用），走索引全池扫描 */
export async function findById(index, id) {
  for (const pool of index.pools) {
    for (const shard of pool.shards || []) {
      const items = await loadShard(shard);
      const hit = items.find(x => x.id === id);
      if (hit) return withPool(hit, pool);
    }
  }
  // 自定义作者池没有分片，直接查本地库
  for (const p of customPools) {
    const items = await getCustomPool(p.key);
    const hit = items.find(x => x.id === id);
    if (hit) return withPool(hit, p);
  }
  return null;
}
