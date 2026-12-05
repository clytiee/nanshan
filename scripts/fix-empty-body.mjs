// 全唐诗「正文零汉字」废记录清理（2026-12-05）。
//
// 背景：chinese-poetry 仓库的 全唐诗/poet.tang.*.json（敦煌残卷 / 全唐诗补编校注数据）
// 里有 180 条 paragraphs 只剩「。」的坏条目（诗文在数据集转换时就丢了），入库时原样带进来：
// tang 池 175 条（其中 154 条源头连标题都是空的，makeItem 兜底把首行「。」当成了标题）、
// li_yu 池 1 条、li_jing 池 1 条（该池仅此一条，整个池随之移除）。
// 另：shiji 池 7101d10653《和郭主簿二首 其一》lines 为空的重复空壳——上一行
// 90829f345b 同标题正文完整，直接删；对应 blocklist 人工拉黑条目一并移除（记录没了，拉黑失效）。
//
// 判据：正文（lines 连接）不含任何汉字。ciji 池的 □ 阙文记录是文献原貌，不在本脚本范围。
//
// 用法：node scripts/fix-empty-body.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPool, packPool, mapCollectionShards } from './lib/shards.mjs';
import { formatBlocklist } from './lib/blocklist.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const DRY = process.argv.includes('--dry');
const SHARD_SIZE = 200;

const hasCJK = (s) => /[\u4e00-\u9fff]/.test(s);

// —— 逐池定义清理动作 ——
// filter: 返回 true 保留；removeIds: 按 id 定点删
const plans = [
  { key: 'tang', filter: (it) => hasCJK((it.lines || []).join('')) },
  { key: 'li_yu', filter: (it) => hasCJK((it.lines || []).join('')) },
  { key: 'shiji', removeIds: new Set(['7101d10653']) },
];

const summary = [];
for (const plan of plans) {
  const items = readPool(DATA, plan.key);
  const keep = items.filter((it) =>
    plan.removeIds ? !plan.removeIds.has(it.id) : plan.filter(it));
  const removed = items.length - keep.length;
  summary.push({ key: plan.key, before: items.length, removed, after: keep.length, keep });
  console.log(`${plan.key}: ${items.length} -> ${keep.length}（删 ${removed}）`);
  if (removed === 0) console.log(`  ${plan.key} 无可删条目（可能已清理过）`);
}

// —— 写盘：先写后删，绕开 safe-delete shim 的延迟回收（patch-yuefu 踩过的坑） ——
if (!DRY) {
  const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  for (const s of summary) {
    const poolDir = path.join(DATA, s.key);
    const groups = packPool(s.keep, SHARD_SIZE);
    const newNames = new Set();
    for (const g of groups) {
      g.dir = s.key;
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
    console.log(`${s.key}: 写入 ${groups.length} 片，清孤儿 ${removedShards} 片`);

    const meta = index.pools.find((p) => p.key === s.key);
    if (!meta) throw new Error('index.json 里没有池 ' + s.key);
    meta.count = s.keep.length;
    meta.shards = groups.map((g) => `${s.key}/${g.name}.ndjson`);
    const collections = {};
    for (const it of s.keep) if (it.collection) collections[it.collection] = (collections[it.collection] || 0) + 1;
    meta.collections = collections;
    meta.collectionShards = mapCollectionShards(groups, s.key);
    if (meta.shardCounts) {
      meta.shardCounts = Object.fromEntries(groups.map((g) => [`${s.key}/${g.name}.ndjson`, g.items.length]));
    }
  }

  // —— li_jing 整池移除（唯一一条记录就是废数据） ——
  const ljIdx = index.pools.findIndex((p) => p.key === 'li_jing');
  if (ljIdx >= 0) {
    index.pools.splice(ljIdx, 1);
    const ljDir = path.join(DATA, 'li_jing');
    if (fs.existsSync(ljDir)) {
      fs.rmSync(ljDir, { recursive: true });
      console.log('li_jing: 池已从 index 移除，数据目录已删');
    }
  } else {
    console.log('li_jing: index 中已不存在');
  }

  index.total = index.pools.reduce((sum, p) => sum + (p.count || 0), 0);
  index.builtAt = new Date().toISOString();
  fs.writeFileSync(path.join(DATA, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
  console.log('index.total =', index.total);

  // —— blocklist：7101d10653 的拉黑条目随记录一并移除 ——
  const blPath = path.join(DATA, 'blocklist.json');
  const blRaw = fs.readFileSync(blPath, 'utf8');
  const bl = JSON.parse(blRaw);
  const arr = Array.isArray(bl) ? bl : bl.items;
  const before = arr.length;
  const after = arr.filter((x) => x.id !== '7101d10653');
  if (after.length !== before) {
    if (Array.isArray(bl)) {
      fs.writeFileSync(blPath, formatBlocklist(after), 'utf8');
    } else {
      bl.items = after;
      if (bl.updatedAt !== undefined) bl.updatedAt = new Date().toISOString();
      fs.writeFileSync(blPath, formatBlocklist(bl), 'utf8');
    }
    console.log(`blocklist: 移除 7101d10653（${before} -> ${after.length} 条）`);
  }
}

// —— 回读对账 ——
if (!DRY) {
  for (const s of summary) {
    const reread = readPool(DATA, s.key);
    const ok = reread.length === s.keep.length
      && reread.every((it) => hasCJK((it.lines || []).join('')));
    console.log(`对账 ${s.key}: 回读 ${reread.length} 条 ${ok ? '一致，正文零汉字残留 0' : '⚠️ 不一致'}`);
    if (!ok) process.exitCode = 1;
  }
}
