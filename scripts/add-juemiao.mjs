#!/usr/bin/env node
// 把《绝妙好词》收录、且能在全宋词里对上的作品并进精选集（collection = 绝妙好词）
// 用法：node scripts/add-juemiao.mjs
import fs from 'node:fs';
import path from 'node:path';
import * as shardLib from './lib/shards.mjs';
import { applyPool, finalizeIndex } from './lib/shards.mjs';

const DATA = 'extension/data';

const matchIds = new Set(JSON.parse(fs.readFileSync('scripts/juemiao-matched.json', 'utf8')));

// 全宋词条目索引
const pool = new Map();
for (const f of fs.readdirSync(`${DATA}/songci`)) {
  if (!f.endsWith('.ndjson')) continue;
  for (const line of fs.readFileSync(`${DATA}/songci/${f}`, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const it = JSON.parse(line);
    if (matchIds.has(it.id)) pool.set(it.id, it);
  }
}

// 现有精选集：按 index 里登记的分片路径读（分片可能在 data/core/ 也可能在数据源子目录）
const prevIndex = JSON.parse(fs.readFileSync(`${DATA}/index.json`, 'utf8'));
const coreShards = prevIndex.pools.find(p => p.key === 'selected')?.shards || [];
const core = [];
for (const s of coreShards) {
  const f = path.join(DATA, s);
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    core.push(JSON.parse(line));
  }
}

const ids = new Set(core.map(it => it.id));
const keys = new Set(core.map(it => `${it.title}|${it.author}|${it.lines[0]}`));
let added = 0, dup = 0;
for (const it of pool.values()) {
  const key = `${it.title}|${it.author}|${it.lines[0]}`;
  if (ids.has(it.id) || keys.has(key)) { dup++; continue; }
  core.push({ ...it, collection: '绝妙好词' });
  ids.add(it.id);
  keys.add(key);
  added++;
}
console.log(`绝妙好词命中 ${pool.size} 首，并入 ${added} 首，与精选集已有重复 ${dup} 首`);

/* ---------- 并入精选集（按集子切分片，规则见 scripts/lib/shards.mjs） ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
// 集子独立子目录（与 profiles.json 保持一致，否则精选集重建会把《宋词三百首》挪回 data/core/）
const profiles = JSON.parse(fs.readFileSync('profiles.json', 'utf8'));
const collectionDirs = {};
for (const cfg of (profiles.pools.find(p => p.key === 'selected')?.collections || [])) {
  if (cfg.dir) collectionDirs[cfg.collection] = cfg.dir;
}
const shards = applyPool(index, DATA, 'selected', core, { collectionDirs }).shards;
console.log(`精选集合计 ${core.length} 首 / ${shards.length} 片`);
console.log(JSON.stringify(index.pools.find(p => p.key === 'selected').collections));
console.log('index.total =', finalizeIndex(index, DATA));
