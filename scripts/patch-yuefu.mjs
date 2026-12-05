// 《乐府诗集》解析修正的池内补丁：只把 shiji 池里的「乐府诗集」整本换成本地新解析结果。
//
// 为什么不跑 build.mjs --pool=shiji：那会从 zdic ndjson 整体重建 shiji 池，
// 把后置并入的集子（明诗别裁集 / 子夜星作者 / 古诗文网作者等）一并抹掉，
// 其中子夜星 9 家的 raw 不在本机、无法重造。改一本集子就走 lib/shards.mjs 的外科手术路径。
//
// 前置链路：node scripts/parse-zdic-shi.mjs --book=1227 && node scripts/make-shi-ndjson.mjs
// 用法：node scripts/patch-yuefu.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { applyPool, finalizeIndex, readPool } from './lib/shards.mjs';
import { stanzaFields } from './lib/stanzas.mjs';

const require = createRequire(import.meta.url);
const OpenCC = require('opencc-js');
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const KEY = 'shiji';
const COLLECTION = '乐府诗集';
const DRY = process.argv.includes('--dry');
const MAX_LINES = 80;   // profiles.json rules.maxLines

// —— 以下与 build.mjs 的 splitClauses / shi 适配器 / makeItem 保持一字不差 ——
const splitClauses = (line) => line.split(/(?<=[。，；：？！])/).map(s => s.trim()).filter(Boolean);
const pair = (sents) => {
  const out = [];
  for (let i = 0; i < sents.length; i += 2) out.push(sents.slice(i, i + 2).join(''));
  return out;
};

function makeItem(base) {
  const raw = (base.lines || []).map(s => toSimplified(String(s || '').trim())).filter(Boolean);
  if (!raw.length) return null;
  const stanzas = raw.map(splitClauses).map(g => g.filter(Boolean)).filter(g => g.length);
  const lines = stanzas.flat();
  if (lines.length > MAX_LINES) return null;
  const title = toSimplified(String(base.title || '').trim()) || toSimplified(lines[0].slice(0, 12));
  const author = toSimplified(String(base.author || '').trim());
  const idSource = lines[0];
  const idAuthor = author;
  const key = `${base.collection}|${title}|${idAuthor}|${idSource}`;
  return {
    id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10),
    title,
    author,
    dynasty: base.dynasty || '',
    genre: base.genre || '诗',
    collection: base.collection || '',
    note: [base.preface, base.titleNote].filter(Boolean).join(' ') ? toSimplified([base.preface, base.titleNote].filter(Boolean).join(' ')) : undefined,
    preface: base.preface ? toSimplified(base.preface) : undefined,
    titleNote: base.titleNote ? toSimplified(base.titleNote) : undefined,
    lines,
    ...stanzaFields({ lines, stanzas, genre: base.genre || '诗' }),
  };
}

// ndjson 是 make-shi-ndjson 的产物，乐府诗集的行就是新解析结果，句级切分已就绪
const ndjson = path.join(ROOT, 'sources/zdic-shi/poems.ndjson');
const rows = fs.readFileSync(ndjson, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const yuefu = rows.filter(r => r.collection === COLLECTION);
console.log(`ndjson 中《${COLLECTION}》${yuefu.length} 首`);

const items = [];
for (const o of yuefu) {
  const base = {
    title: o.title,
    author: o.author,
    lines: pair((o.lines || []).filter(Boolean)),
    collection: COLLECTION,
    dynasty: o.dynasty,
    genre: o.genre,
    preface: o.preface || undefined,
    titleNote: o.titleNote || undefined,
  };
  const it = makeItem(base);
  if (it) items.push(it);
}
console.log(`转换后 ${items.length} 首`);

// 质检：序混入正文残留（当年就是这个 bug）
const stray = items.filter(it => /曰[：:]|》曰|其取諸此/.test(it.lines.join('')));
console.log('正文残留解题语', stray.length);
for (const s of stray.slice(0, 5)) console.log('  !', s.author, s.title, s.lines.join('').slice(0, 60));
const withAuthor = items.filter(it => it.author).length;
console.log(`有作者 ${withAuthor} / 无作者 ${items.length - withAuthor}`);

if (DRY) {
  for (const it of items.slice(0, 8)) {
    console.log(`  ${it.dynasty}·${it.author || '无名氏'}《${it.title}》 ${it.lines.join('').slice(0, 40)}`);
  }
  process.exit(0);
}

/* ---------- 并入 shiji 池（幂等：先剔掉旧版《乐府诗集》） ---------- */
const existing = readPool(DATA, KEY);
const kept = existing.filter(it => it.collection !== COLLECTION);
// 新条目内部按 id 去重；不与全池做内容去重，免得跨集子的同文诗被误杀
const seen = new Set();
const itemsNew = [];
for (const it of items) {
  if (seen.has(it.id)) continue;
  seen.add(it.id); itemsNew.push(it);
}
const merged = [...kept, ...itemsNew];
console.log(`shiji 池：原有 ${existing.length}，旧乐府剔除 ${existing.length - kept.length}，新增去重后 ${itemsNew.length}，合计 ${merged.length}`);

/* ---------- 写盘：先写后删，绕开 safe-delete shim 的延迟回收 ----------
 * 本机 Node 的 unlink 会被劫持成「进回收站」且队列回收有延迟，lib/shards.mjs 的
 * 「先 unlink 全部旧片再写新片」在几百片的规模下会把刚写好的新片一起回收掉
 * （实测吞掉 49 片 / 9800 首）。这里反过来：新片全部落盘后，只删新集合之外的孤儿，
 * 孤儿文件名与新片名不相交，回收慢也不会伤到新数据。 */
const { packPool, mapCollectionShards } = await import('./lib/shards.mjs');
const SHARD_SIZE = 200;
const poolDir = path.join(DATA, KEY);
const groups = packPool(merged, SHARD_SIZE);
const newNames = new Set();
for (const g of groups) {
  g.dir = KEY;
  newNames.add(g.name + '.ndjson');
  fs.writeFileSync(path.join(poolDir, g.name + '.ndjson'), g.items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
}
// 写完再清孤儿（旧片名不在新集合里的）
let removed = 0;
for (const f of fs.readdirSync(poolDir)) {
  if (f.endsWith('.ndjson') && !newNames.has(f)) { fs.unlinkSync(path.join(poolDir, f)); removed++; }
}
console.log(`写入 ${groups.length} 片，清理孤儿 ${removed} 片`);

/* ---------- 同步 index.json 的 shiji 元数据（与 applyPool 同口径） ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
if (!meta) throw new Error('index.json 里没有池 ' + KEY);
const collections = {};
for (const it of merged) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
const shardCounts = {};
for (const g of groups) shardCounts[`${KEY}/${g.name}.ndjson`] = g.items.length;
meta.count = merged.length;
meta.shards = groups.map(g => `${KEY}/${g.name}.ndjson`);
meta.shardCounts = shardCounts;
meta.collections = collections;
meta.collectionShards = mapCollectionShards(groups, KEY);
meta.collectionsOrder = undefined;
delete meta.collectionsOrder;
index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
console.log('index.total =', index.total);
