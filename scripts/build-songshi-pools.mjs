// 宋人别集五种（杨万里、范成大、黄庭坚、王安石、陈与义）→ 并入「诗集」池
// 来源：sources/quansongshi/poems.ndjson（chinese-poetry《全宋诗》，繁体，按作者辑出）
// 用法：node scripts/build-songshi-pools.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import OpenCC from 'opencc-js';

const DATA = 'extension/data';
const FULL = 'sources/quansongshi/poems.ndjson';
const KEY = 'shiji';
const SIZE = 200;
const DRY = process.argv.includes('--dry');
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });
const MAX_LINES = 80;

const BOOKS = [
  { author: '楊萬里', name: '杨万里', collection: '诚斋集' },
  { author: '范成大', name: '范成大', collection: '石湖诗集' },
  { author: '黄庭堅', name: '黄庭坚', collection: '山谷诗集' },
  { author: '王安石', name: '王安石', collection: '临川集' },
  { author: '陳與義', name: '陈与义', collection: '简斋集' },
];
const NAMES = new Set(BOOKS.map(b => b.author));

const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);

const items = [];
const dropped = { long: 0, empty: 0 };

function add(o, book) {
  const raw = (o.paragraphs || []).map(s => toSimplified(String(s || '').trim())).filter(Boolean);
  if (!raw.length) { dropped.empty++; return; }
  const stanzas = raw.map(splitClauses).map(g => g.filter(Boolean)).filter(g => g.length);
  const lines = stanzas.flat();
  if (!lines.length) { dropped.empty++; return; }
  if (lines.length > MAX_LINES) { dropped.long++; return; }
  const title = (toSimplified(String(o.title || '').trim()).replace(/\s+/g, ' ') || lines[0].slice(0, 12));
  items.push({
    id: crypto.createHash('sha1').update(`${book.collection}|${title}|${book.name}|${lines[0]}`).digest('hex').slice(0, 10),
    title,
    author: book.name,
    dynasty: '宋',
    genre: '诗',
    collection: book.collection,
    lines,
    stanzas,
  });
}

if (!fs.existsSync(FULL)) {
  console.error(
    '找不到宋诗源文件：' + FULL + '（gitignore，仅本机保留，约 141MB）\n' +
    '需要重新推导时可从公开源重建：\n' +
    '  node scripts/fetch-quansongshi.mjs   # 下载 chinese-poetry 全宋诗原始 JSON\n' +
    '  node scripts/parse-quansongshi.mjs   # 合并为 ' + FULL
  );
  process.exit(1);
}

const rl = readline.createInterface({ input: fs.createReadStream(FULL), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line.trim()) continue;
  const o = JSON.parse(line);
  if (!NAMES.has(o.author)) continue;
  add(o, BOOKS.find(b => b.author === o.author));
}

const byBook = {};
for (const it of items) byBook[it.collection] = (byBook[it.collection] || 0) + 1;
console.log('新收', JSON.stringify(byBook), '| 跳过：超长', dropped.long, '空', dropped.empty);

const readPool = key => {
  const dir = path.join(DATA, key);
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};

const COLLS = BOOKS.map(b => b.collection);
const existing = readPool(KEY);
const kept = existing.filter(it => !COLLS.includes(it.collection));
// 与池内已有篇目去重（同题同首句），避免与《十八家诗抄》等重复
const seen = new Set(kept.map(it => `${it.title}|${(it.lines || [])[0]}`));
let dup = 0;
const fresh = [];
for (const it of items) {
  const k = `${it.title}|${it.lines[0]}`;
  if (seen.has(k)) { dup++; continue; }
  seen.add(k);
  fresh.push(it);
}
const all = [...kept, ...fresh];
console.log(`诗集池：原有 ${existing.length}，新增 ${fresh.length}（与既有重复 ${dup}），合计 ${all.length}`);

if (DRY) {
  for (const b of COLLS) {
    const s = fresh.find(x => x.collection === b);
    if (s) console.log(`  ${s.author}《${s.title}》 片${s.stanzas.length} ${s.lines.join('').slice(0, 40)}`);
  }
  process.exit(0);
}

const dir = path.join(DATA, KEY);
for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
const shards = [];
for (let i = 0; i < all.length; i += SIZE) {
  const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
  fs.writeFileSync(path.join(dir, name), all.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  shards.push(`${KEY}/${name}`);
}
const collections = {};
for (const it of all) collections[it.collection] = (collections[it.collection] || 0) + 1;

const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
meta.count = all.length;
meta.shards = shards;
meta.collections = collections;
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log(`写入诗集池 ${all.length} 首 / ${shards.length} 片，index.total=${index.total}`);
