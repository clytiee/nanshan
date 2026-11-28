#!/usr/bin/env node
// 把「名家名篇」从 core 拆成 23 个独立作者池（全量，不再抽样），并更新 index.json
// 数据来源：已构建的 tang / songci 分片 + scripts/xgushici-raw.json（魏晋四家）+ core 中原有曹操条目
// 用法：node scripts/build-author-pools.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const SIZE = 200;

const AUTHORS = [
  { key: 'li_qing_zhao', name: '李清照', kind: 'ci', dynasty: '宋' },
  { key: 'liu_yong', name: '柳永', kind: 'ci', dynasty: '宋' },
  { key: 'fan_zhong_yan', name: '范仲淹', kind: 'ci', dynasty: '宋' },
  { key: 'yan_shu', name: '晏殊', kind: 'ci', dynasty: '宋' },
  { key: 'jiang_kui', name: '姜夔', kind: 'ci', dynasty: '宋' },
  { key: 'zhou_bang_yan', name: '周邦彦', kind: 'ci', dynasty: '宋' },
  { key: 'yue_fei', name: '岳飞', kind: 'ci', dynasty: '宋' },
  { key: 'wen_tian_xiang', name: '文天祥', kind: 'ci', dynasty: '宋' },
  { key: 'jiang_jie', name: '蒋捷', kind: 'ci', dynasty: '宋' },
  { key: 'li_yu', name: '李煜', kind: 'ci', dynasty: '五代' },
  { key: 'wang_wei', name: '王维', kind: 'shi', dynasty: '唐' },
  { key: 'wen_ting_yun', name: '温庭筠', kind: 'shi', dynasty: '唐' },
  { key: 'cen_shen', name: '岑参', kind: 'shi', dynasty: '唐' },
  { key: 'gao_shi', name: '高适', kind: 'shi', dynasty: '唐' },
  { key: 'wei_zhuang', name: '韦庄', kind: 'shi', dynasty: '唐' },
  { key: 'xue_tao', name: '薛涛', kind: 'shi', dynasty: '唐' },
  { key: 'feng_yan_si', name: '冯延巳', kind: 'ci', dynasty: '五代' },
  { key: 'li_jing', name: '李璟', kind: 'ci', dynasty: '五代' },
  { key: 'tao_yuan_ming', name: '陶渊明', kind: 'shi', dynasty: '晋', web: true },
  { key: 'cao_cao', name: '曹操', kind: 'shi', dynasty: '魏', fromCore: true },
  { key: 'cao_pi', name: '曹丕', kind: 'shi', dynasty: '魏', web: true },
  { key: 'cao_zhi', name: '曹植', kind: 'shi', dynasty: '魏', web: true },
  { key: 'xie_dao_yun', name: '谢道韫', kind: 'shi', dynasty: '晋', web: true },
];
const labelOf = a => `${a.name}${a.kind === 'ci' ? '词集' : '诗集'}`;

const readPool = key => {
  const dir = `${DATA}/${key}`;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};

const writePool = (key, items) => {
  const dir = `${DATA}/${key}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const shards = [];
  for (let i = 0; i < items.length; i += SIZE) {
    const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
    fs.writeFileSync(`${dir}/${name}`, items.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    shards.push(`${key}/${name}`);
  }
  const collections = {};
  for (const it of items) collections[it.collection] = (collections[it.collection] || 0) + 1;
  return { key, count: items.length, shards, collections };
};

/* ---------- 1. core 剔除「名家名篇」 ---------- */
const core = readPool('core');
const removed = core.filter(it => it.collection === '名家名篇');
const kept = core.filter(it => it.collection !== '名家名篇');
console.log(`core 移除名家名篇 ${removed.length} 首，剩余 ${kept.length} 首`);
writePool('core', kept);

// 精选集里已有的同一首不再进作者池，避免同一首诗在两个池各占一份
const contentKey = it => `${it.title}|${it.author || ''}|${it.lines[0] || ''}`;
const coreKeys = new Set(kept.map(contentKey));
let dedupCount = 0;

/* ---------- 2b. 早期建好的五人词集：同样剔除与精选集重复的篇目 ---------- */
const LEGACY = [
  { key: 'su_shi', name: '苏轼' },
  { key: 'ouyang_xiu', name: '欧阳修' },
  { key: 'xin_qiji', name: '辛弃疾' },
  { key: 'yan_jidao', name: '晏几道' },
  { key: 'wu_wenying', name: '吴文英' },
];
const legacyMeta = new Map();
for (const l of LEGACY) {
  const before = readPool(l.key);
  if (!before.length) continue;
  const after = before.filter(it => !coreKeys.has(contentKey(it)));
  const removedN = before.length - after.length;
  dedupCount += removedN;
  const meta = writePool(l.key, after);
  legacyMeta.set(l.key, meta);
  console.log(`${l.name}（旧池）${before.length} → ${after.length} 首，剔除精选重复 ${removedN}`);
}

/* ---------- 2. 库内 18 位：从 tang / songci 全量抽取 ---------- */
const songci = readPool('songci');
const tang = readPool('tang');
const libraryAuthors = AUTHORS.filter(a => !a.web && !a.fromCore);

const poolMeta = [];
for (const a of libraryAuthors) {
  const items = [];
  const seen = new Set();
  for (const it of [...songci, ...tang]) {
    if (it.author !== a.name) continue;
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    if (coreKeys.has(contentKey(it))) { dedupCount++; continue; }
    items.push(it);
  }
  const meta = writePool(a.key, items);
  poolMeta.push({ ...meta, label: labelOf(a), enabled: true });
  console.log(`${a.name} ${items.length} 首 / ${meta.shards.length} 片`);
}

/* ---------- 3. 魏晋四家：scripts/xgushici-raw.json ---------- */
const raw = JSON.parse(fs.readFileSync('scripts/xgushici-raw.json', 'utf8'));
const DYNASTY = { 陶渊明: '晋', 曹丕: '魏', 曹植: '魏', 谢道韫: '晋' };
const clean = s => s
  .replace(/[（(][^（）()]{1,30}(一作|一曰|同|或作|一作：)[^（）()]{0,20}[）)]/g, '')
  .replace(/[（(][^（）()]{1,20}[）)]$/g, '')
  .trim();
const splitClauses = line => line.split(/(?<=[。，；：？！])/).map(s => s.trim()).filter(Boolean);
const PROSE_SUFFIX = /(记|传|赋|序|表|书|赞|诔|祭文|辞|论|说|疏|启|笺|碑|铭|颂|赞)$/;

function makeItem({ title, author, collection, paragraphs }) {
  const stanzas = paragraphs.map(splitClauses).filter(g => g.length);
  const lines = stanzas.flat();
  if (!lines.length) return null;
  if (lines.join('').length > 480) return null;
  if (PROSE_SUFFIX.test(title)) return null;
  return {
    id: crypto.createHash('sha1').update(`${collection}|${title}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
    title, author, dynasty: DYNASTY[author] || '', genre: '诗', collection,
    lines, stanzas,
  };
}

for (const a of AUTHORS.filter(x => x.web)) {
  const items = [];
  const seenKey = new Set();
  for (const r of raw.filter(x => x.author === a.name)) {
    const item = makeItem({
      title: clean(r.title), author: a.name, collection: `${a.name}集`,
      paragraphs: r.lines.map(clean).filter(Boolean),
    });
    if (!item) continue;
    const k = contentKey(item);
    if (coreKeys.has(k) || seenKey.has(k)) { dedupCount++; continue; }
    seenKey.add(k);
    items.push(item);
  }
  const meta = writePool(a.key, items);
  poolMeta.push({ ...meta, label: labelOf(a), enabled: true });
  console.log(`${a.name} ${items.length} 首 / ${meta.shards.length} 片（网络数据）`);
}

/* ---------- 4. 曹操：已有池优先（幂等），否则从 core 中移出的条目 ---------- */
const caoExisting = readPool('cao_cao');
const caoItems = caoExisting.length
  ? caoExisting
  : removed.filter(it => it.author === '曹操').map(it => ({ ...it, collection: '曹操诗集' }));
const caoMeta = writePool('cao_cao', caoItems);
poolMeta.push({ ...caoMeta, label: '曹操诗集', enabled: true });
console.log(`曹操 ${caoItems.length} 首 / ${caoMeta.shards.length} 片`);

/* ---------- 5. 更新 index.json ---------- */
const indexPath = `${DATA}/index.json`;
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const coreItems = readPool('core');
const coreShards = fs.readdirSync(`${DATA}/core`).filter(f => f.endsWith('.ndjson')).sort().map(f => `core/${f}`);
const coreCollections = {};
for (const it of coreItems) coreCollections[it.collection] = (coreCollections[it.collection] || 0) + 1;
const coreMeta = index.pools.find(p => p.key === 'core');
coreMeta.count = coreItems.length;
coreMeta.shards = coreShards;
coreMeta.collections = coreCollections;

const authorKeys = new Set(AUTHORS.map(a => a.key));
const keepPools = index.pools
  .filter(p => p.key !== 'core' && p.key !== 'tang' && p.key !== 'songci' && !authorKeys.has(p.key))
  .map(p => {
    const m = legacyMeta.get(p.key);
    return m ? { ...p, count: m.count, shards: m.shards, collections: m.collections } : p;
  });
const tangMeta = index.pools.find(p => p.key === 'tang');
const songciMeta = index.pools.find(p => p.key === 'songci');
index.pools = [coreMeta, ...keepPools, ...poolMeta.map(m => ({
  key: m.key, label: m.label, enabled: m.enabled, count: m.count, shards: m.shards, collections: m.collections,
})), tangMeta, songciMeta];
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');

console.log(`\ncore ${coreMeta.count} 首，新建 ${poolMeta.length} 个作者池（与精选集重复剔除 ${dedupCount} 首）`);
console.log(index.pools.map(p => `${p.key} ${p.count}`).join('\n'));
console.log('total', index.total);
