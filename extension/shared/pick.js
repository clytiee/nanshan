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
    hasIndex: !!main,
  };
  basePools = pools;
  return indexCache;
}

/** 池内抽 3 片（首、中、末）探测，返回第一个缺失的分片路径；都在则 null */
async function probePool(pool) {
  const shards = pool.shards || [];
  if (!shards.length) return null;
  const sample = [...new Set([0, Math.floor((shards.length - 1) / 2), shards.length - 1])];
  for (const i of sample) {
    const rel = shards[i];
    let ok = false;
    try {
      const res = await fetch(chrome.runtime.getURL('data/' + rel), { cache: 'no-store' });
      ok = res.ok;
      if (res.body) res.body.cancel().catch(() => {});
    } catch { ok = false; }
    if (!ok) return rel;
  }
  return null;
}

let validated = false;

/** 并发探测一批文件，返回缺失项对应的 key 集合 */
async function probeFiles(jobs, limit = 16) {
  const missing = new Set();
  let i = 0;
  const run = async () => {
    while (i < jobs.length) {
      const [key, rel] = jobs[i++];
      let ok = false;
      try {
        const res = await fetch(chrome.runtime.getURL('data/' + rel), { cache: 'no-store' });
        ok = res.ok;
        if (res.body) res.body.cancel().catch(() => {});
      } catch { ok = false; }
      if (!ok) missing.add(key);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, run));
  return missing;
}

/**
 * 校验索引与实际文件：缺失的池/集子只在内存里打标记，不写用户设置。
 * 数据补回来后刷新页面即恢复，不会留下「被关掉」的残留。
 */
export async function validateIndex(index) {
  if (!index || validated) return index;
  validated = true;
  await Promise.all(index.pools.map(async p => {
    if (p.custom || p.missing || !(p.count > 0)) return;
    const bad = await probePool(p);
    if (bad) { p.missing = bad; return; }
    const jobs = [];
    for (const [name, files] of Object.entries(p.collectionShards || {})) {
      for (const rel of files) jobs.push([name, rel]);
    }
    if (!jobs.length) return;
    const missing = await probeFiles(jobs);
    if (missing.size) p.missingCollections = missing;
  }));
  return index;
}

/** 设置页新增/删除自定义作者池后调用，把它们并入可随机池 */
export function registerCustomPools(list = []) {
  customPools = list.map(p => ({ ...p, custom: true, label: p.author, shards: [] }));
  if (indexCache) indexCache.pools = [...basePools, ...customPools];
}

export function activePools(index, settings) {
  return index.pools.filter(p => p.count > 0 && !p.missing && settings.pools?.[p.key] !== false);
}

async function loadShard(relPath) {
  if (shardCache.has(relPath)) return shardCache.get(relPath);
  try {
    const res = await fetch(chrome.runtime.getURL('data/' + relPath));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const items = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
    shardCache.set(relPath, items);
    return items;
  } catch (e) {
    console.warn('分片读取失败', relPath, e);
    shardCache.set(relPath, []);   // 缺失时缓存空，避免一次随机反复 404
    return [];
  }
}

/** 精选集（core）的命中概率：其余概率才落到其他已启用池 */
const CORE_PICK_PROB = 0.25;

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

/** 池内子项是否启用（「诗集」这类池可按单本关掉；整本文件缺失也按关掉处理） */
function itemAllowed(item, pool, settings) {
  if (pool.missingCollections && item.collection && pool.missingCollections.has(item.collection)) return false;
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

/** 取不到诗时的文案：区分「数据文件缺失」与「用户没启用池」 */
export async function emptyReason(index, settings) {
  if (!index || !index.hasIndex) return '找不到 data/index.json，诗库数据缺失，请重新拉取或构建数据目录';
  await validateIndex(index);
  const missing = index.pools.filter(p => p.missing).length;
  const usable = index.pools.filter(p => p.count > 0 && !p.missing);
  const enabled = usable.filter(p => settings?.pools?.[p.key] !== false);
  if (!enabled.length) {
    return missing
      ? `找不到数据文件（${missing} 个池缺失），请重新拉取 data 目录`
      : '诗库为空，请到设置里启用至少一个池';
  }
  return '没有取到可读的诗，请检查数据文件是否完整';
}

/** 按 id 精确找回一首（全页/历史跳转用），走索引全池扫描 */export async function findById(index, id) {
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
