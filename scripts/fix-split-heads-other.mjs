// shiji 池其它集子「首句只剩 1-2 字」错切残条的修复。
//
// 与 fix-luyou-split-heads.mjs 同口径、同源（汉典 raw HTML 题名紧贴正文被误切），
// 泛化点：陆游脚本只处理陆游诗全集、用离线全宋诗作源；本脚本处理 shiji 全部
// 集子，用 tang/songci/zdic/ciji/offline quansongshi 作权威源。
//
// 判据（严格，避免误伤合法格律）：
//   1. 首行形如「1-2 汉字 + 句读」；
//   2. 「标题 + 首行」拼成的完整行，精确命中权威源某首诗的第 idx 行；
//   3. 残条后续行与原诗 idx+1 起至少 2 行吻合（过滤词牌名巧合）；
//   4. idx>0 时，紧邻前一首正常记录的末行须在原诗 idx 行之前（确认宿主）。
// 处置：
//   idx=0：整首被切错题名 → 改题名、还原首行、保留 id；
//   idx>0：残段 → 并回宿主、删除残条；宿主 id 不变。
//
// 写盘：perCollection —— 每集子自己的末片是短片，并从 _tail-* 摘掉该集子记录，
// 不再把不同集子的余数混进池级尾片（用户 2026-12-06 明确的新模式）。
//
// 用法：node scripts/fix-split-heads-other.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectionSlug, mapCollectionShards, readPool } from './lib/shards.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const KEY = 'shiji';
const DRY = process.argv.includes('--dry');
const SHARD_SIZE = 200;
const MIN_FOLLOW = 2;

const norm = (s) => String(s || '').replace(/[，。；！？：、,. \s\u3000“”"《》\[\]]/g, '');
const PUNC = /^([\u4e00-\u9fff]{1,2})[，。；！？：、]/;
const isBad = (r) => !!(r.lines && r.lines.length && PUNC.test(r.lines[0]));

/** 少数老记录 stanzas[0][0] 只剩「，」而 lines 完整；按原分片长度对齐回去 */
function syncStanzas(rec) {
  if (!Array.isArray(rec.stanzas)) return;
  const lens = rec.stanzas.map((s) => s.length);
  if (rec.stanzas.flat().join('\u0000') === (rec.lines || []).join('\u0000')) return;
  let p = 0;
  rec.stanzas = lens.map((n) => (rec.lines || []).slice(p, (p += n)));
}

function rebuildStanzas(stanzas, full) {
  const out = stanzas.map((s) => [...s]);
  let remaining = 1, inserted = false;
  for (const st of out) {
    if (remaining <= 0) break;
    if (!inserted) {
      const take = Math.min(remaining, st.length);
      st.splice(0, take, full);
      remaining -= take;
      inserted = true;
    } else {
      const take = Math.min(remaining, st.length);
      st.splice(0, take);
      remaining -= take;
    }
  }
  if (remaining > 0 && out.length) out[0].unshift(full);
  return out;
}

/* ---------- 权威源：行 -> [{pi, idx}] ---------- */
const poems = [];
const auth = new Map();
function addPoem(o) {
  const lines = o.lines || [];
  if (lines.length < 3) return;
  const pi = poems.length;
  poems.push(o);
  lines.forEach((ln, idx) => {
    const n = norm(ln);
    if (n.length >= 4) {
      if (!auth.has(n)) auth.set(n, []);
      auth.get(n).push({ pi, idx });
    }
  });
}
for (const pool of ['tang', 'songci', 'zdic', 'ciji']) {
  const dir = path.join(DATA, pool);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ndjson'))) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      try { addPoem(JSON.parse(line)); } catch { /* skip */ }
    }
  }
}
const offDir = path.join(DATA, 'offline', 'quansongshi');
if (fs.existsSync(offDir)) {
  for (const f of fs.readdirSync(offDir).filter((x) => x.endsWith('.ndjson'))) {
    for (const line of fs.readFileSync(path.join(offDir, f), 'utf8').split('\n')) {
      if (!line) continue;
      try { addPoem(JSON.parse(line)); } catch { /* skip */ }
    }
  }
}
console.log(`权威源 ${poems.length} 首 / 行索引 ${auth.size}`);

/* ---------- 读池、定位残条 ---------- */
const poolAll = readPool(DATA, KEY);
const bad = poolAll.filter(isBad);
console.log(`shiji ${poolAll.length} 首，短首句残条 ${bad.length} 条`);

const hostOf = new Map();
let lastGood = null;
for (const r of poolAll) {
  if (isBad(r)) hostOf.set(r, lastGood);
  else lastGood = r;
}

/* ---------- 逐条匹配 ---------- */
const plans = [];
const rejects = { noHit: 0, lowFollow: 0, noHost: 0, hostMismatch: 0 };
for (const rec of bad) {
  const key = norm(String(rec.title || '') + String(rec.lines[0]));
  const cands = auth.get(key) || [];
  if (!cands.length) { rejects.noHit++; continue; }
  let best = null;
  for (const { pi, idx } of cands.slice(0, 40)) {
    const p = poems[pi];
    let hit = 0;
    for (let i = 1; i < rec.lines.length; i++) {
      const j = idx + i;
      if (j >= p.lines.length) break;
      if (norm(rec.lines[i]) === norm(p.lines[j])) hit++;
    }
    if (!best || hit > best.hit) best = { pi, idx, hit };
  }
  if (!best || best.hit < MIN_FOLLOW) { rejects.lowFollow++; continue; }
  const poem = poems[best.pi];
  const fullLine = String(rec.title || '') + String(rec.lines[0]);
  if (best.idx === 0) {
    plans.push({ rec, action: 'retitle', poem, idx: 0, fullLine, hit: best.hit });
    continue;
  }
  const host = hostOf.get(rec);
  if (!host) { rejects.noHost++; continue; }
  const hostLast = norm(host.lines?.[host.lines.length - 1] || '');
  if (!poem.lines.slice(0, best.idx).some((x) => norm(x) === hostLast)) {
    rejects.hostMismatch++; continue;
  }
  plans.push({ rec, action: 'merge', poem, idx: best.idx, fullLine, hit: best.hit, host });
}
const retitle = plans.filter((p) => p.action === 'retitle');
const merge = plans.filter((p) => p.action === 'merge');
console.log(`判定：高置信 ${plans.length} 条（改题名 ${retitle.length} / 并回 ${merge.length}）；` +
  `拒绝：无命中 ${rejects.noHit} / 后续不足 ${rejects.lowFollow} / 无宿主 ${rejects.noHost} / 宿主不符 ${rejects.hostMismatch}`);
const byCol = new Map();
for (const p of plans) byCol.set(p.rec.collection, (byCol.get(p.rec.collection) || 0) + 1);
console.log('受影响集子：');
for (const [c, n] of [...byCol].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${c}`);
console.log('\n样本（前 12 条）：');
for (const p of plans.slice(0, 12)) {
  console.log(`  [${p.action}] 《${p.rec.title}》「${p.rec.lines[0]}」→「${p.fullLine}」 idx=${p.idx} follow=${p.hit} 原诗《${p.poem.title}》宿主《${p.host?.title || ''}》`);
}

if (DRY) {
  console.log('\n=== 预览（--dry 未写盘）===');
  process.exit(0);
}

/* ---------- 执行处置 ---------- */
const deleted = new Set();
for (const p of merge) {
  const host = p.host;
  const extra = [p.fullLine, ...p.rec.lines.slice(1)];
  if (Array.isArray(host.stanzas)) {
    const add = Array.isArray(p.rec.stanzas)
      ? [rebuildStanzas(p.rec.stanzas, p.fullLine)]
      : [extra];
    host.stanzas = host.stanzas.concat(add);
  }
  host.lines = [...(host.lines || []), ...extra];
  deleted.add(p.rec);
}
for (const p of retitle) {
  p.rec.title = p.poem.title;
  p.rec.lines = [p.fullLine, ...p.rec.lines.slice(1)];
  if (Array.isArray(p.rec.stanzas)) {
    p.rec.stanzas = rebuildStanzas(p.rec.stanzas, p.fullLine);
  }
}

/* ---------- 质检 ---------- */
const kept = poolAll.filter((r) => !deleted.has(r));
const ids = kept.map((r) => r.id);
const planIds = new Set(plans.map((p) => p.rec.id));
// 本轮只修高置信的 N 条；剩余短首句是合法格律或无权威源者，不在本轮范围。
// 质检目标是：本轮目标残条全部消失（retitle 改了首行 / merge 删除），且全池无重复 id、条数吻合。
const stillBadAmongPlans = plans.filter((p) => !deleted.has(p.rec) && isBad(p.rec)).length;
console.log(`\n修复后 ${kept.length} 首（删除 ${deleted.size} 条），本轮目标仍短首 ${stillBadAmongPlans} 条，` +
  `全池剩余短首句 ${kept.filter(isBad).length} 条（合法格律/无源），重复 id ${ids.length - new Set(ids).size} 个`);
for (const p of plans) {
  if (p.action === 'retitle' && Array.isArray(p.rec.stanzas) &&
      p.rec.stanzas.flat().join('\u0000') !== (p.rec.lines || []).join('\u0000')) {
    throw new Error('stanzas 未对齐：' + p.rec.id);
  }
}
if (stillBadAmongPlans) throw new Error('本轮目标仍有短首句残留，拒绝写盘');
if (ids.length !== new Set(ids).size) throw new Error('存在重复 id，拒绝写盘');
if (kept.length !== poolAll.length - merge.length) throw new Error('删除条数不符，拒绝写盘');

/* ---------- 写盘：perCollection，只动受影响集子 ---------- */
const poolDir = path.join(DATA, KEY);
const readJson = (p) => fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x));
const writeJson = (p, items) => fs.writeFileSync(p, items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

const affected = new Set(plans.map((p) => p.rec.collection));
const trashDir = path.join(ROOT, '.workbuddy', 'tmp', 'split-heads-orphans');
fs.mkdirSync(trashDir, { recursive: true });

let written = 0, moved = 0;
for (const col of affected) {
  const slug = collectionSlug(col);
  const list = kept.filter((r) => r.collection === col);
  const n = Math.ceil(list.length / SHARD_SIZE);
  const names = new Set();
  for (let i = 0; i < n; i++) {
    const name = `${slug}-${String(i + 1).padStart(3, '0')}.ndjson`;
    names.add(name);
    writeJson(path.join(poolDir, name), list.slice(i * SHARD_SIZE, (i + 1) * SHARD_SIZE));
    written++;
  }
  // 孤儿片 rename 挪走
  for (const f of fs.readdirSync(poolDir)) {
    if (f.startsWith(slug + '-') && f.endsWith('.ndjson') && !names.has(f)) {
      fs.renameSync(path.join(poolDir, f), path.join(trashDir, f));
      moved++;
    }
  }
}
// 旧尾片：只摘掉受影响集子的记录，其余逐字节保留
let tailRemoved = 0;
for (const f of fs.readdirSync(poolDir).filter((x) => x.startsWith('_tail-') && x.endsWith('.ndjson'))) {
  const p = path.join(poolDir, f);
  const items = readJson(p);
  const remain = items.filter((x) => !affected.has(x.collection));
  if (remain.length === items.length) continue;
  tailRemoved += items.length - remain.length;
  writeJson(p, remain);
}
console.log(`写入 ${written} 片，孤儿挪走 ${moved} 片，尾片摘除 ${tailRemoved} 条`);

/* ---------- 同步 index.json ---------- */
const files = fs.readdirSync(poolDir).filter((f) => f.endsWith('.ndjson')).sort((a, b) => {
  const oa = a.startsWith('_tail-') ? '1' + a : '0' + a;
  const ob = b.startsWith('_tail-') ? '1' + b : '0' + b;
  return oa < ob ? -1 : 1;
});
const groups = [], collections = {}, shardCounts = {};
for (const f of files) {
  const items = readJson(path.join(poolDir, f));
  const cols = [...new Set(items.map((x) => x.collection).filter(Boolean))];
  groups.push({ name: f.replace(/\.ndjson$/, ''), dir: KEY, collections: cols, items });
  shardCounts[`${KEY}/${f}`] = items.length;
  for (const it of items) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
}
const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find((p) => p.key === KEY);
if (!meta) throw new Error('index.json 里没有池 ' + KEY);
meta.count = Object.values(shardCounts).reduce((a, b) => a + b, 0);
meta.shards = files.map((f) => `${KEY}/${f}`);
meta.shardCounts = shardCounts;
meta.collections = collections;
meta.collectionShards = mapCollectionShards(groups, KEY);
delete meta.collectionsOrder;
index.total = index.pools.reduce((s, p) => s + (p.count || 0), 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log('index.total =', index.total, '| shiji.count =', meta.count);
