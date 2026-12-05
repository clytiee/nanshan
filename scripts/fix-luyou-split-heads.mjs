// 陆游诗全集「首句只剩 1-2 字」的原地修复。
//
// 根因：汉典 raw HTML 里下一首诗的题名常紧贴上一首末行、没有 <br>，
// parse-zdic-shi.mjs 的 splitSeg 在题尾字表上切出假题名，留下
// 《北面行台号令》首行「新，」这类残条（aa8f057088 即此例）。
//
// 口径：**并回原诗并删除残条**。
//   1. 用本机离线全宋诗的陆游作品作行索引，把残条对齐到原诗的第 idx 行；
//   2. idx=0：整首被切错题名 → 改题名、还原首行、保留记录与 id；
//   3. idx>0：残段 → 并回紧邻的前一首正常记录，删除残条；宿主 id 不变；
//   4. 无法对齐的一条（《赠徐相师》末联）按 raw 原文并回宿主。
//
// 绝不跑 build.mjs / parse-zdic-shi.mjs：前者会冲掉后置并入的集子，
// 后者当前有回归（实测 book 1202 只产出 13 首）。只改 shiji 池分片。
// 写盘沿用 patch-yuefu.mjs 的「先写新片、后清孤儿」，绕开 safe-delete shim。
//
// 用法：node scripts/fix-luyou-split-heads.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectionSlug, mapCollectionShards, readPool } from './lib/shards.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const KEY = 'shiji';
const COLLECTION = '陆游诗全集';
const DRY = process.argv.includes('--dry');
const SHARD_SIZE = 200;

const norm = (s) => String(s || '').replace(/[，。；！？：、,. \s\u3000]/g, '');
const PUNC = /^([\u4e00-\u9fff]{1,2})[，。；！？：、]/;
const isBad = (r) => !!(r.lines && r.lines.length && PUNC.test(r.lines[0]));
const baseTitle = (t) => String(t || '').replace(/\s*(其[一二三四五六七八九十百]+|[一二三四五六七八九十百]+首(各[一二三四五六七八九十百]+韵)?)\s*$/, '').trim();

/** LCS 相似度：对「二十来年/二十年来」这类倒字比编辑距离更宽容 */
function lcsLen(a, b) {
  if (!a.length || !b.length) return 0;
  let prev = new Array(b.length + 1).fill(0);
  for (const ca of a) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = ca === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return prev[b.length];
}
const sim = (a, b) => (!a.length && !b.length ? 1 : (2 * lcsLen(a, b)) / (a.length + b.length));

/** 全宋诗陆游作品的行索引 */
const qpoems = [];
const exact = new Map();       // norm(line) -> [{ pi, idx }]
const fuzzy = [];              // 供精确未命中时的兜底
const offlineDir = path.join(DATA, 'offline', 'quansongshi');
if (!fs.existsSync(offlineDir)) throw new Error('缺少本机离线全宋诗：' + offlineDir);
for (const f of fs.readdirSync(offlineDir).filter((x) => x.endsWith('.ndjson'))) {
  for (const line of fs.readFileSync(path.join(offlineDir, f), 'utf8').split('\n')) {
    if (!line) continue;
    const d = JSON.parse(line);
    if (d.author !== '陆游') continue;
    const pi = qpoems.length;
    qpoems.push(d);
    (d.lines || []).forEach((x, idx) => {
      const k = norm(x);
      if (!exact.has(k)) exact.set(k, []);
      exact.get(k).push({ pi, idx });
      if (k.length >= 2 && k.length <= 18) fuzzy.push({ k, pi, idx });
    });
  }
}
console.log(`全宋诗陆游作品 ${qpoems.length} 首，精确行 ${exact.size}，模糊行 ${fuzzy.length}`);

/** 找残条前 n 行与 full 行的最佳吻合；n 可能为 2（「激；」「烈，」合成一行） */
function fitLine(rec, full) {
  const t = norm(rec.title);
  const suffixes = [];
  for (let i = 0; i <= t.length; i++) suffixes.push(t.slice(i));
  const target = norm(full);
  let acc = '', best = { s: 0, n: 0 };
  (rec.lines || []).forEach((x, i) => {
    acc += norm(x);
    for (const s of suffixes) {
      const v = sim(s + acc, target);
      if (v > best.s) best = { s: v, n: i + 1 };
    }
  });
  return best.s >= 0.66 ? best.n : null;
}
function followScore(rec, qp, idx, n) {
  const b = (rec.lines || []).slice(n).map(norm);
  const q = (qp.lines || []).slice(idx + 1).map(norm);
  let hit = 0;
  for (let i = 0; i < Math.min(b.length, q.length); i++) if (b[i] === q[i]) hit++;
  return [hit, Math.min(b.length, q.length)];
}
function titleAffinity(qp, host) {
  if (!host) return 0;
  const a = baseTitle(qp.title), b = baseTitle(host.title);
  if (a === b) return 2;
  if (a && b && (a.startsWith(b) || b.startsWith(a))) return 1;
  return 0;
}

/** 宿主有 stanzas 时同步重建；没有就不新增（与 tang 池修复同口径） */
/** 少数老记录 stanzas[0][0] 只剩「，」而 lines 是完整的；按原分片长度对齐回去 */
function syncStanzas(rec) {
  if (!Array.isArray(rec.stanzas)) return;
  const flat = rec.stanzas.flat();
  if (flat.join('\u0000') === (rec.lines || []).join('\u0000')) return;
  const lens = rec.stanzas.map((s) => s.length);
  let p = 0;
  rec.stanzas = lens.map((n) => (rec.lines || []).slice(p, (p += n)));
}

function rebuildStanzas(stanzas, n, full) {
  const out = stanzas.map((s) => [...s]);
  let remaining = n, inserted = false;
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

/* ---------- 读池：只动陆游诗全集，其余集子原样保留 ---------- */
const poolAll = readPool(DATA, KEY);
const otherCollections = poolAll.filter((r) => r.collection !== COLLECTION);
const recs = poolAll.filter((r) => r.collection === COLLECTION).map((x) => ({ ...x }));
const bad = recs.filter(isBad);
const hostOf = new Map();
let lastGood = null;
for (const r of recs) {
  if (isBad(r)) hostOf.set(r, lastGood);
  else lastGood = r;
}
console.log(`shiji 共 ${poolAll.length} 首，其中陆游诗全集 ${recs.length} 首，短首句残条 ${bad.length} 条`);

/* ---------- 逐条对齐到全宋诗原诗 ---------- */
const mapped = [];
const unmatched = [];
for (const rec of bad) {
  const key = norm(rec.title + rec.lines[0].match(PUNC)[1]);
  const host = hostOf.get(rec);
  const cand = [];
  const addCandidates = (list) => {
    for (const { pi, idx } of list) {
      const qp = qpoems[pi];
      const full = (qp.lines || [])[idx];
      if (full == null) continue;
      const n = fitLine(rec, full);
      if (!n) continue;
      const [score, tot] = followScore(rec, qp, idx, n);
      const sm = sim(norm(rec.title + rec.lines.slice(0, n).join('')), norm(full));
      cand.push({ score, tot, sm, ta: titleAffinity(qp, host), pi, idx, n });
    }
  };
  addCandidates(exact.get(key) || []);
  if (!cand.length) {
    const near = fuzzy.filter((x) => Math.abs(x.k.length - key.length) <= 2 && sim(key, x.k) >= 0.66);
    addCandidates(near);
  }
  if (!cand.length) {
    unmatched.push(rec);
    continue;
  }
  cand.sort((a, b) => (b.score - a.score) || (b.tot - a.tot) || (b.sm - a.sm) || (b.ta - a.ta) || (a.n - b.n));
  mapped.push({ rec, qp: qpoems[cand[0].pi], idx: cand[0].idx, n: cand[0].n });
}
console.log(`已定位 ${mapped.length} 条（首行错切 ${mapped.filter((m) => m.idx === 0).length} · 中段残段 ${mapped.filter((m) => m.idx > 0).length}），未定位 ${unmatched.length} 条`);
for (const r of unmatched) console.log('  未定位：', r.id, `《${r.title}》`, r.lines.slice(0, 3).join(' '), '宿主', hostOf.get(r)?.title || '(无)');

/* ---------- 并回：首行错切改正题名；残段并入宿主并标记删除 ---------- */
const deleted = new Set();
const touched = new Set();
let retitled = 0, merged = 0;
const samples = [];
for (const { rec, qp, idx, n } of mapped) {
  const full = (qp.lines || [])[idx];
  const newLines = [full, ...(rec.lines || []).slice(n)];
  if (idx === 0) {
    rec.title = qp.title;
    rec.lines = newLines;
    if (Array.isArray(rec.stanzas)) rec.stanzas = rebuildStanzas(rec.stanzas, n, full);
    touched.add(rec);
    retitled++;
  } else {
    const host = hostOf.get(rec);
    if (!host) throw new Error('残条没有宿主：' + rec.id);
    if (Array.isArray(host.stanzas)) {
      const add = Array.isArray(rec.stanzas) ? rebuildStanzas(rec.stanzas, n, full) : [newLines];
      host.stanzas = host.stanzas.concat(add);
    }
    host.lines = [...(host.lines || []), ...newLines];
    touched.add(host);
    deleted.add(rec);
    merged++;
  }
  if (samples.length < 8) samples.push({ id: rec.id, idx, old: rec.title, new: qp.title, full });
}
// 未定位的一条：《赠徐相师》末联，raw 原文确认「半头布袋挑诗卷，也道游京卖术归。」
for (const rec of unmatched) {
  const full = rec.title + rec.lines[0];
  const newLines = [full, ...(rec.lines || []).slice(1)];
  const host = hostOf.get(rec);
  if (!host) throw new Error('未定位残条没有宿主：' + rec.id);
  if (Array.isArray(host.stanzas)) {
    const add = Array.isArray(rec.stanzas) ? rebuildStanzas(rec.stanzas, 1, full) : [newLines];
    host.stanzas = host.stanzas.concat(add);
  }
  host.lines = [...(host.lines || []), ...newLines];
  touched.add(host);
  deleted.add(rec);
}
console.log(`改题名 ${retitled} 条，并回后删除 ${merged + unmatched.length} 条`);

/* ---------- 质检 ---------- */
const keptLuyou = recs.filter((r) => !deleted.has(r));
const mergedAll = [...otherCollections, ...keptLuyou];
const leftover = keptLuyou.filter(isBad);
const ids = mergedAll.map((r) => r.id);
console.log(`修复后 ${mergedAll.length} 首，残留短首句 ${leftover.length} 条，重复 id ${ids.length - new Set(ids).size} 个`);
if (leftover.length) {
  for (const r of leftover.slice(0, 10)) console.log('  残留：', r.id, `《${r.title}》`, r.lines[0]);
  throw new Error('仍有短首句残留，拒绝写盘');
}
for (const r of touched) {
  syncStanzas(r);
  if (Array.isArray(r.stanzas) && r.stanzas.flat().join('\u0000') !== (r.lines || []).join('\u0000')) {
    throw new Error('本次改动的记录 stanzas 与 lines 不一致：' + r.id);
  }
}
for (const s of samples) console.log(`  ${s.id} idx=${s.idx} 《${s.old}》→《${s.new}》首行「${s.full}」`);
const has = (id) => mergedAll.find((r) => r.id === id);
for (const id of ['aa8f057088', '23e1190032', 'e98f7e58e0', '4fdc1ce95a']) {
  const r = has(id);
  console.log('  核对', id, r ? `《${r.title}》${(r.lines || []).slice(0, 3).join('')}` : '已删除');
}

if (DRY) {
  console.log('=== 预览（--dry 未写盘；去掉 --dry 才会写盘）===');
  process.exit(0);
}

/* ---------- 写盘：新模式 perCollection —— tail 也按集子 ----------
 * 旧口径把各集子余数混进 _tail-*；新模式（shards.mjs 的 perCollection）
 * 是每本集子自己的末片就是短片，不再把余数汇总到池级尾片。
 * 改单本集子时：① 重写该集子全部片（含短末片）；② 只从旧尾片里摘掉该集子的
 * 记录，其余行原样保留、不重新分桶换片号；③ 多出来的旧片 rename 挪走
 * （safe-delete shim 的 unlink 不可靠）。这样 diff 只落在目标集子的片
 * 和真正含它的那几片尾片，不会平白重排整个池的尾片。 */
const poolDir = path.join(DATA, KEY);
const readJson = (p) => fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x));
const writeJson = (p, items) => fs.writeFileSync(p, items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

const slug = collectionSlug(COLLECTION);
const luShardCount = Math.ceil(keptLuyou.length / SHARD_SIZE);
const luNames = new Set();
for (let i = 0; i < luShardCount; i++) {
  const name = `${slug}-${String(i + 1).padStart(3, '0')}.ndjson`;
  luNames.add(name);
  writeJson(path.join(poolDir, name), keptLuyou.slice(i * SHARD_SIZE, (i + 1) * SHARD_SIZE));
}

// 旧尾片：只摘陆游，其余记录逐行原样保留（不重排、不换片号）
let tailRemoved = 0;
for (const f of fs.readdirSync(poolDir).filter((x) => x.startsWith('_tail-') && x.endsWith('.ndjson'))) {
  const p = path.join(poolDir, f);
  const items = readJson(p);
  const kept = items.filter((x) => x.collection !== COLLECTION);
  if (kept.length === items.length) continue;
  tailRemoved += items.length - kept.length;
  writeJson(p, kept);
}

// 孤儿片（HEAD 46 片 → 新模式 45 片）：rename 挪走，不用 unlink
const trashDir = path.join(ROOT, '.workbuddy', 'tmp', 'luyou-orphans');
fs.mkdirSync(trashDir, { recursive: true });
let removed = 0;
for (const f of fs.readdirSync(poolDir)) {
  if (!f.startsWith(slug + '-') || !f.endsWith('.ndjson') || luNames.has(f)) continue;
  fs.renameSync(path.join(poolDir, f), path.join(trashDir, f));
  removed++;
}
console.log(`写入陆游 ${luShardCount} 片（末片 ${keptLuyou.length - (luShardCount - 1) * SHARD_SIZE} 首），旧尾片摘除 ${tailRemoved} 条，孤儿片挪走 ${removed} 片`);

/* ---------- 按实际文件同步 index.json ---------- */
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
