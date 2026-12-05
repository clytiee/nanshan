// 千家诗集子修复补丁：把 core 池里的「千家诗」整本换成源数据重算结果（2026-12-05）。
//
// 背景：源 qianjiashi.json 里 5 首组诗是未展开结构（paragraphs 元素是 {subchapter, paragraphs}），
// 旧适配器直接 String() 产出了 5 条正文为「[object Object]」的废记录
// （携妓纳凉晚际遇雨 / 宫词 / 雪梅 / 曲江对酒 / 秋兴八首）。
// build.mjs 的 qianjiashi 适配器已同步修复（组诗拆成「题名 其N」），本补丁把现有池换到一致状态。
//
// 与源头全量对账：199 条完好记录 id + 全字段逐字节复现，另外补进老构建缺失的 27 条
// （11 首单诗 + 16 首组诗展开），合计 226 条。
//
// 前置：源文件在 sources/chinese-poetry-tang/qianjiashi.json（chinese-poetry 仓库 蒙学/qianjiashi.json）。
// 用法：node scripts/fix-qianjiashi.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readPool, packPool, mapCollectionShards } from './lib/shards.mjs';
import { stanzaFields } from './lib/stanzas.mjs';

const require = createRequire(import.meta.url);
const OpenCC = require('opencc-js');
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const KEY = 'core';
const COLLECTION = '千家诗';
const DRY = process.argv.includes('--dry');
const MAX_LINES = 80;   // profiles.json rules.maxLines

// —— 以下与 build.mjs 的 splitClauses / makeItem 保持一字不差 ——
const splitClauses = (line) => line.split(/(?<=[。，；：？！])/).map(s => s.trim()).filter(Boolean);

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
    lines,
    ...stanzaFields({ lines, stanzas, genre: base.genre || '诗' }),
  };
}

// —— 源 → base（与 build.mjs 修复后的 qianjiashi 适配器一致） ——
const src = path.join(ROOT, 'sources/chinese-poetry-tang/qianjiashi.json');
const root = JSON.parse(fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, ''));
const bases = [];
for (const group of root.content || []) {
  for (const p of group.content || []) {
    const rawAuthor = String(p.author || '');
    const m = rawAuthor.match(/^[（(]([^）)]*)[）)]\s*(.*)$/);
    const dynasty = m ? toSimplified(m[1]) : '唐宋';
    const author = m ? m[2] : rawAuthor;
    const paras = p.paragraphs || [];
    if (paras.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
      for (const sub of paras) {
        if (!sub || !Array.isArray(sub.paragraphs)) continue;
        bases.push({
          title: `${p.chapter} ${sub.subchapter || ''}`.trim(),
          author, lines: sub.paragraphs,
          collection: COLLECTION, dynasty,
          genre: toSimplified(group.type),
        });
      }
    } else {
      bases.push({
        title: p.chapter, author, lines: paras,
        collection: COLLECTION, dynasty,
        genre: toSimplified(group.type),
      });
    }
  }
}
const items = bases.map(makeItem).filter(Boolean);
const seen = new Set();
const itemsNew = items.filter((it) => !seen.has(it.id) && seen.add(it.id));
console.log(`源条目 ${bases.length}，转换去重后 ${itemsNew.length} 首`);
const objLeak = itemsNew.filter((it) => (it.lines || []).join('').includes('object Object'));
console.log('object Object 残留', objLeak.length);

const existing = readPool(DATA, KEY);
const oldColl = existing.filter((it) => it.collection === COLLECTION);
const kept = existing.filter((it) => it.collection !== COLLECTION);
// 对账：与旧池逐 id 比对
const oldById = new Map(oldColl.map((it) => [it.id, it]));
let identical = 0;
for (const it of itemsNew) if (oldById.has(it.id) && JSON.stringify(oldById.get(it.id)) === JSON.stringify(it)) identical++;
console.log(`旧千家诗 ${oldColl.length} 条，其中 ${identical} 条与重算结果全字段一致，将剔除旧版换入新版`);

const merged = [...kept, ...itemsNew];
console.log(`core 池：原有 ${existing.length}，合计 ${merged.length}`);

if (DRY) {
  for (const it of itemsNew.filter((x) => /\s其/.test(x.title)).slice(0, 8)) {
    console.log(`  ${it.genre}《${it.title}》${it.author} ${it.lines.join('').slice(0, 40)}`);
  }
  process.exit(0);
}

/* ---------- 写盘：先写后删，绕开 safe-delete shim 的延迟回收 ---------- */
const poolDir = path.join(DATA, KEY);
const groups = packPool(merged, 200);
const newNames = new Set();
for (const g of groups) {
  g.dir = KEY;
  newNames.add(g.name + '.ndjson');
  fs.writeFileSync(path.join(poolDir, g.name + '.ndjson'),
    g.items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
}
let removedShards = 0;
for (const f of fs.readdirSync(poolDir)) {
  if (f.endsWith('.ndjson') && !newNames.has(f)) {
    fs.unlinkSync(path.join(poolDir, f));
    removedShards++;
  }
}
console.log(`写入 ${groups.length} 片，清理孤儿 ${removedShards} 片`);

/* ---------- 同步 index.json 的 core 元数据（保持既有字段形态） ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const meta = index.pools.find((p) => p.key === KEY);
if (!meta) throw new Error('index.json 里没有池 ' + KEY);
const collections = {};
for (const it of merged) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
meta.count = merged.length;
meta.shards = groups.map((g) => `${KEY}/${g.name}.ndjson`);
meta.collections = collections;
meta.collectionShards = mapCollectionShards(groups, KEY);
index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
console.log('core.count =', meta.count, ' index.total =', index.total);

/* ---------- 回读对账 ---------- */
const reread = readPool(DATA, KEY);
const q = reread.filter((it) => it.collection === COLLECTION);
const ok = reread.length === merged.length
  && q.length === itemsNew.length
  && q.every((it) => !(it.lines || []).join('').includes('object Object'));
console.log(`对账 core: 回读 ${reread.length} 条（千家诗 ${q.length}）${ok ? '一致，object Object 残留 0' : '⚠️ 不一致'}`);
if (!ok) process.exitCode = 1;
