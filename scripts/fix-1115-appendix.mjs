// 清理 1115《王右丞集笺注》三个非诗词附录页误收的「诗」。
//
// 来源页（版式与正文诗题/诗句相同，被 parse-zdic-shi.mjs 按诗解析）：
//   - 32972 附录二「诗评五十二则」：20 个条目 → 落库 18 条（两条评语被并入前一条）
//   - 32973 附录三「画录一百十九则」：3 个条目 → 落库 2 条（第三条 652 行超限未收）
//   - 32974 附录四「右丞年谱」：20 个条目 → 落库 20 条
// 共 22 条入库记录。解析器已整卷跳过（SKIP_VOL 1115 → 32972/32973/32974），
// 本脚本清理已落库记录与中间产物：
//   - sources/zdic-shi/poems/1115.json        （按 vol 删除）
//   - sources/zdic-shi/poems.ndjson           （23 条）
//   - extension/data/shiji/_{tail-14,wangyouchengjijianzhu-002}.ndjson（22 条）
//   - index.json / blocklist.json / search-index.json / sources/zdic-shi/stat.json
//
// 用法：node scripts/fix-1115-appendix.mjs [--dry]
import fs from 'node:fs';
import { readPool } from './lib/shards.mjs';
import { formatBlocklist } from './lib/blocklist.mjs';

const DATA = 'extension/data';
const SRC = 'sources/zdic-shi';
const DRY = process.argv.includes('--dry');
const VOLS = ['32972', '32973', '32974'];

// 落库的 22 条
const IDS = [
  // 32972 诗评（18）
  '456a4f1c19', '9a3c2985cd', 'e4a61f8300', 'd436f81cc3', 'daa9e26226', 'b8ac2c29b2',
  '2865fbb037', '6f433d47ba', 'a4544a0a28', '08843ca44c', 'c40b4096d5', 'ade8b9e701',
  'd0b9a0785c', '7c5d66cf21', 'ece8513f52', '1ff9c78685', '28f4be4111', 'a898b0c769',
  // 32973 画录（2）
  '317e5c823a', 'd482b751bc',
  // 32974 年谱（20）
  'ddac70d44f', '90ec01d708', '6932c6f864', '070fcae703', '75fc0644a7', '6f97f5e226',
  '9234373670', '6e4c14f499', '7c89403575', 'f166924744', '206b858224', '0f0e58d87c',
  '02e9b190d7', '888258944a', '1743c15773', '8ea249fa40', '3ad22ee098', '63a870b0d9',
  '288938f67b', 'b1505a8b04',
];

// poems.ndjson 里的 23 个对应条目：[标题, 首句前缀]。首句前缀区分同题的正文条目（如「右丞诗」）。
const PARSE_TARGETS = [
  // 32972（20）
  ['臞翁诗', '评：王右丞'],
  ['王摩诘诗', '，浑厚闲雅'],
  ['顾长康善画而不能诗', '，杜子美善诗'],
  ['诗非苦吟', '不工，信乎'],
  ['韦苏州诗', '，韵高而气清'],
  ['王维诗', '典重靓深'],
  ['王维诗', '，高者似禅'],
  ['右丞“远树带行', '客，孤城当落晖'],
  ['右丞《终南别业》诗', '，有一唱三叹'],
  ['读王摩诘诗', '，爱其“散发'],
  ['崔涂旅中诗', '：“渐与骨肉'],
  ['王摩诘《燕子龛》诗', '，雄奇苍郁'],
  ['韦给事《山居》诗', '善用韵'],
  ['右丞诗', '长于山林'],
  ['右丞《汉江临泛》诗', '中两联'],
  ['王右丞诗', '云：“江流'],
  ['摩诘《辋川》诗', '，余深爱之'],
  ['高棅选《唐诗', '品汇》，五古'],
  ['唐人倡和之诗', '，多是感激'],
  ['诗人之诗', '，字句不苟'],
  // 32973（3）
  ['右丞诗', '云：“宿世谬词客'],
  ['仆为夏县令', '，寄居司马文季朴家'],
  ['王辋川以“凝碧”诗', '见知当世'],
  // 32974（20）
  ['大足元年辛丑', '冬十月'],
  ['神龙三年丁未', '九月，改元景龙'],
  ['景龙二年戊申', '景龙三年己酉'],
  ['景龙四年庚戌', '六月，改元唐隆'],
  ['景云三年壬子', '正月，改元太极'],
  ['先天二年癸丑', '十二月，改元开元'],
  ['开元二年甲寅', '开元三年乙卯'],
  ['开元十二年甲子', '开元十三年乙丑'],
  ['开元二十年壬申', '开元二十一年癸酉'],
  ['开元二十六年戊寅', '开元二十七年己卯'],
  ['天宝元年壬午', '正月，改元'],
  ['天宝三载甲申', '正月，改元为载'],
  ['天宝四载乙酉', '天宝五载丙戌'],
  ['按三篇', '所称尊号'],
  ['天宝十载辛卯', '天宝十一载壬辰'],
  ['天宝十三载甲午', '天宝十四载乙未'],
  ['肃宗', '天宝十五载丙申七月'],
  ['至德三载戊戌', '二月，改元乾元'],
  ['据《送韦大夫东京留守》诗', '云：“给事黄门省'],
  ['乾元三年庚子', '闰四月，改元上元'],
];

let changed = 0;

/* ---------- 1. 解析中间产物：1115.json ---------- */
const parsedPath = `${SRC}/poems/1115.json`;
const parsed = JSON.parse(fs.readFileSync(parsedPath, 'utf8'));
const parsedLeft = parsed.filter(p => !VOLS.includes(String(p.vol)));
if (parsedLeft.length !== parsed.length) {
  console.log(`poems/1115.json：${parsed.length} → ${parsedLeft.length} 条（删 ${parsed.length - parsedLeft.length}）`);
  if (!DRY) fs.writeFileSync(parsedPath, JSON.stringify(parsedLeft, null, 1), 'utf8');
  changed++;
} else {
  console.log(`poems/1115.json：无 ${VOLS.join('/')} 条目`);
}

/* ---------- 2. 中间产物：poems.ndjson ---------- */
const poemLines = fs.readFileSync(`${SRC}/poems.ndjson`, 'utf8').split('\n');
const keptLines = [];
let removedRows = 0;
for (const line of poemLines) {
  if (!line) continue;
  const row = JSON.parse(line);
  const hit = row.bookId === '1115'
    && PARSE_TARGETS.some(([t, head]) => row.title === t && (row.lines[0] || '').startsWith(head));
  if (hit) removedRows++; else keptLines.push(line);
}
if (removedRows > PARSE_TARGETS.length) {
  throw new Error(`poems.ndjson 命中 ${removedRows} 条，多于目标数 ${PARSE_TARGETS.length}，中止`);
}
console.log(`poems.ndjson：删除 ${removedRows} 条`);
if (removedRows && !DRY) fs.writeFileSync(`${SRC}/poems.ndjson`, keptLines.join('\n') + '\n', 'utf8');
if (removedRows) changed++;

/* ---------- 3. 入库数据：只动包含目标 id 的分片 ---------- */
const shardDir = `${DATA}/shiji`;
const changedShards = [];
let removedRecords = 0;
for (const f of fs.readdirSync(shardDir)) {
  if (!f.endsWith('.ndjson')) continue;
  const p = `${shardDir}/${f}`;
  const rows = fs.readFileSync(p, 'utf8').split('\n');
  let removed = 0;
  const next = rows.filter(line => {
    if (!line) return false;
    const rec = JSON.parse(line);
    if (!IDS.includes(rec.id)) return true;
    if (rec.collection !== '王右丞集笺注') throw new Error(`id ${rec.id} 集子不符：${rec.collection}`);
    removed++;
    removedRecords++;
    return false;
  });
  if (!removed) continue;
  console.log(`${p}：删除 ${removed} 条`);
  if (!DRY) fs.writeFileSync(p, next.join('\n') + '\n', 'utf8');
  changedShards.push(f);
  changed++;
}
if (removedRecords > IDS.length) {
  throw new Error(`分片里删到 ${removedRecords} 条，多于目标数 ${IDS.length}，中止`);
}
console.log(`shiji 分片：共删除 ${removedRecords} 条`);

/* ---------- 4. index.json ---------- */
const indexPath = `${DATA}/index.json`;
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find(p => p.key === 'shiji');
const oldCount = meta.count;
if (DRY) {
  console.log(`index.json：[dry] 将按实际池重算（本次删 ${removedRecords} 条）`);
} else {
  const pool = readPool(DATA, 'shiji');
  meta.count = pool.length;
  meta.collections['王右丞集笺注'] = pool.filter(x => x.collection === '王右丞集笺注').length;
  for (const f of changedShards) {
    meta.shardCounts[`shiji/${f}`] = fs.readFileSync(`${shardDir}/${f}`, 'utf8').split('\n').filter(Boolean).length;
  }
  index.total += meta.count - oldCount;
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
  console.log(`index.json：shiji ${oldCount} → ${meta.count}；王右丞 → ${meta.collections['王右丞集笺注']}；total → ${index.total}`);
}

/* ---------- 5. blocklist.json ---------- */
const blPath = `${DATA}/blocklist.json`;
const bl = JSON.parse(fs.readFileSync(blPath, 'utf8'));
const blLeft = bl.items.filter(x => !IDS.includes(x.id));
if (blLeft.length !== bl.items.length) {
  console.log(`blocklist.json：删除 ${bl.items.length - blLeft.length} 条`);
  if (!DRY) {
    bl.items = blLeft;
    bl.updatedAt = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(blPath, formatBlocklist(bl), 'utf8');
  }
  changed++;
}

/* ---------- 6. search-index.json ---------- */
const siPath = `${DATA}/search-index.json`;
const si = JSON.parse(fs.readFileSync(siPath, 'utf8'));
const siLeft = si.filter(x => !IDS.includes(x.i));
if (siLeft.length !== si.length) {
  console.log(`search-index.json：删除 ${si.length - siLeft.length} 条`);
  if (!DRY) fs.writeFileSync(siPath, JSON.stringify(siLeft) + '\n', 'utf8');
  changed++;
}

/* ---------- 7. stat.json ---------- */
const statPath = `${SRC}/stat.json`;
const stat = JSON.parse(fs.readFileSync(statPath, 'utf8'));
const book = stat.find(x => x.id === '1115');
if (book && book.poems !== parsedLeft.length) {
  console.log(`stat.json：1115 poems ${book.poems} → ${parsedLeft.length}`);
  if (!DRY) {
    book.poems = parsedLeft.length;
    fs.writeFileSync(statPath, JSON.stringify(stat, null, 2), 'utf8');
  }
  changed++;
}

console.log(`\n${DRY ? '[dry] 将改动' : '已改动'} ${changed} 处`);
