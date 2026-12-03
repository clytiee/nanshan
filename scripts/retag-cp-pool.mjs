#!/usr/bin/env node
/**
 * 把「精选集」里来自 chinese-poetry 的六本拆到独立池 chinese_poetry，
 * 精选集只留其它来源（如《绝妙好词》）。
 *
 * 用途：本机没有 chinese-poetry 源仓库、跑不了 build.mjs 时，
 * 直接对已构建的 extension/data 做同构重排（分片命名与 build 一致）。
 * 有源时仍以 `node scripts/build.mjs` 为准。
 *
 * 用法：node scripts/retag-cp-pool.mjs [dataDir=extension/data]
 */
import fs from 'node:fs';
import path from 'node:path';
import { packPool, mapCollectionShards } from './lib/shards.mjs';

const DATA = process.argv[2] || 'extension/data';
const CP_BOOKS = new Set(['唐诗三百首', '宋词三百首', '千家诗', '诗经', '楚辞', '水墨唐诗']);
const SRC_POOL = 'core';
const DST_POOL = 'chinese_poetry';
const DST_LABEL = 'chinese-poetry';

const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const core = index.pools.find(p => p.key === SRC_POOL);
if (!core) throw new Error('index.json 里没有 core 池');

const readPoolItems = pool =>
  (pool.shards || []).flatMap(s =>
    fs.readFileSync(path.join(DATA, s), 'utf8').split('\n').filter(Boolean).map(JSON.parse),
  );

const items = readPoolItems(core);
const cp = items.filter(it => CP_BOOKS.has(it.collection));
const rest = items.filter(it => !CP_BOOKS.has(it.collection));
console.log(`core 共 ${items.length} 首：chinese-poetry ${cp.length} 首，其余 ${rest.length} 首`);
if (!cp.length) { console.log('没有可拆分的内容，退出'); process.exit(0); }

function writePoolDir(poolKey, list) {
  const dir = path.join(DATA, poolKey);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const groups = packPool(list);
  const shards = [];
  for (const g of groups) {
    fs.writeFileSync(path.join(dir, g.name + '.ndjson'), g.items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    shards.push(`${poolKey}/${g.name}.ndjson`);
  }
  const collections = {};
  for (const it of list) collections[it.collection] = (collections[it.collection] || 0) + 1;
  return { shards, collections, collectionShards: mapCollectionShards(groups, poolKey), count: list.length };
}

const cpMeta = writePoolDir(DST_POOL, cp);
const restMeta = writePoolDir(SRC_POOL, rest);

const newCore = {
  ...core,
  count: restMeta.count,
  shards: restMeta.shards,
  collections: restMeta.collections,
  collectionShards: restMeta.collectionShards,
};
delete newCore.bookAuthors;

const cpPool = {
  key: DST_POOL,
  label: DST_LABEL,
  enabled: true,
  count: cpMeta.count,
  shards: cpMeta.shards,
  collections: cpMeta.collections,
  collectionShards: cpMeta.collectionShards,
};

const at = index.pools.findIndex(p => p.key === SRC_POOL);
index.pools.splice(at, 1, newCore, cpPool);
index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');

console.log(`精选集剩 ${restMeta.count} 首（${Object.keys(restMeta.collections).join('、') || '空'}）`);
console.log(`chinese-poetry ${cpMeta.count} 首，${cpMeta.shards.length} 片`);
console.log(`索引已更新：${indexPath}`);
