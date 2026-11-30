// 由 scripts/zhang-ke-jiu-raw.json 生成「张可久曲集」作者池，并更新 index.json
// 用法：node scripts/build-zhang-ke-jiu.mjs [--dry]
import fs from 'node:fs';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const KEY = 'zhang_ke_jiu';
const SIZE = 200;
const DRY = process.argv.includes('--dry');

const raw = JSON.parse(fs.readFileSync('scripts/zhang-ke-jiu-raw.json', 'utf8'));

/* ---------- 清洗 ---------- */
const clean = s => s
  .replace(/[（(][^（）()]{1,40}[）)]/g, '')          // 异文、注释括注
  .replace(/[ \t\u3000]+/g, ' ')
  .replace(/\s*([。，；：？！、])\s*/g, '$1')          // 标点前后不留空格
  .trim();

const CLAUSE = /[^。！？；：，、]*[。！？；：，、]+|[^。！？；：，、]+$/g;
const splitClauses = line => (line.match(CLAUSE) || []).map(s => s.trim()).filter(Boolean);

const HAS_PUNCT = /[。，；：？！、]/;
const END_PUNCT = /[。？！]$/;
const CUE = /^【|^[（(]|[〇○◇◆]|·$/;                       // 曲牌/组曲标记

/* 组曲/套数：短且无句末标点的行是小题；其后各段（正文、【梁州】【尾声】等）都归它 */
function splitGrouped(paras) {
  if (paras.length < 4) return null;
  const isHead = p => !/[。，；：？！、]$/.test(p) && p.length <= 24 && !/^【/.test(p);
  const pairs = [];
  for (const p of paras) {
    if (isHead(p)) pairs.push({ title: p, bodies: [] });
    else if (pairs.length) pairs[pairs.length - 1].bodies.push(p);
    else return null;                       // 首段就是正文：不是组曲
  }
  if (pairs.length < 2) return null;
  // 没跟正文的“标题”并回上一首
  for (let i = pairs.length - 1; i > 0; i--) {
    if (!pairs[i].bodies.length) { pairs[i - 1].bodies.push(pairs[i].title); pairs.splice(i, 1); }
  }
  return pairs.every(p => p.bodies.length) ? pairs : null;
}
// 去掉【越调】这类宫调标记，以及「双调·」这类宫调前缀
const GONGDIAO = /^(双调|越调|南吕|中吕|正宫|仙吕|黄钟|大石调|商调|般涉调|小石调|商角调|高平调)[·_\s]/;
const titleOf = t => t.replace(/^【[^】]+】/, '').replace(GONGDIAO, '').replace(/_/g, '·').trim();

/* 组曲：标题行 + 正文行交替出现，标题行短且不带句读 */
function looksGrouped(paras) {
  if (paras.length < 4 || paras.length % 2) return false;
  for (let i = 0; i < paras.length; i += 2) {
    const head = paras[i], body0 = paras[i + 1] || '';
    if (HAS_PUNCT.test(head) || head.length > 20) return false;
    if (!HAS_PUNCT.test(body0)) return false;
  }
  return true;
}

const items = [];
const seen = new Set();
function pushItem(title, paragraphs) {
  const stanzas = paragraphs.map(p => splitClauses(clean(p))).filter(g => g.length);
  const lines = stanzas.flat();
  if (!lines.length) return;
  const body = lines.join('');
  if (body.length > 1600) return;             // 极长套曲不收
  const title2 = title.replace(/\s+/g, '').trim();
  const k = `${title2}|${lines[0]}`;
  if (seen.has(k)) return;
  seen.add(k);
  items.push({
    id: crypto.createHash('sha1').update(`${KEY}|${title2}|张可久|${lines[0]}`).digest('hex').slice(0, 10),
    title: title2,
    author: '张可久',
    dynasty: '元',
    genre: '曲',
    collection: '张可久曲集',
    rhythmic: title2.split('·')[0].replace(/^【[^】]+】/, '').replace(GONGDIAO, '').trim(),
    lines,
    stanzas,
  });
}

let grouped = 0, groupedOut = 0;
for (const r of raw) {
  const title = titleOf(r.title);
  const paras = r.paragraphs.map(clean).filter(Boolean);
  const pairs = splitGrouped(paras);
  if (pairs) {
    grouped++;
    const base = title.split('·')[0].trim() || title;   // 组曲母标题只取曲牌名
    for (const p of pairs) {
      const sub = p.title.replace(/^【[^】]+】/, '').replace(/_/g, '·').trim();
      const full = sub && sub !== base ? `${base}·${sub}` : base;
      pushItem(full, p.bodies);
      groupedOut++;
    }
  } else {
    pushItem(title, paras);
  }
}

/* ---------- 与精选集去重 ---------- */
const readPool = key => {
  const dir = `${DATA}/${key}`;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(`${dir}/${f}`, 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};
const coreKeys = new Set(readPool('core').map(it => `${it.title}|${it.author || ''}|${(it.lines || [])[0] || ''}`));
const contentKey = it => `${it.title}|${it.author}|${it.lines[0]}`;
const coreDup = items.filter(it => coreKeys.has(contentKey(it)));
const kept = items.filter(it => !coreKeys.has(contentKey(it)));

console.log(`原始条目 ${raw.length}，其中组曲 ${grouped}（拆出 ${groupedOut} 首），合成 ${items.length} 首`);
console.log(`与精选集重复 ${coreDup.length} 首：${coreDup.map(x => x.title).join('、')}`);
console.log(`入库 ${kept.length} 首；最长 ${Math.max(...kept.map(x => x.lines.join('').length))} 字`);
console.log(`字数分布：<60 ${kept.filter(x => x.lines.join('').length < 60).length}，60-160 ${kept.filter(x => x.lines.join('').length >= 60 && x.lines.join('').length <= 160).length}，>160 ${kept.filter(x => x.lines.join('').length > 160).length}`);

if (DRY) {
  console.log(JSON.stringify(kept.slice(0, 4), null, 1));
  process.exit(0);
}

/* ---------- 写分片 ---------- */
const dir = `${DATA}/${KEY}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const shards = [];
for (let i = 0; i < kept.length; i += SIZE) {
  const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
  fs.writeFileSync(`${dir}/${name}`, kept.slice(i, i + SIZE).map(it => JSON.stringify(it)).join('\n') + '\n', 'utf8');
  shards.push(`${KEY}/${name}`);
}
const collections = {};
for (const it of kept) collections[it.collection] = (collections[it.collection] || 0) + 1;

/* ---------- 更新 index.json ---------- */
const indexPath = `${DATA}/index.json`;
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = { key: KEY, label: '张可久曲集', enabled: true, count: kept.length, shards, collections };
const at = index.pools.findIndex(p => p.key === KEY);
if (at >= 0) index.pools[at] = meta;
else {
  const lastAuthor = index.pools.map(p => p.key).lastIndexOf('xie_dao_yun');
  index.pools.splice(lastAuthor >= 0 ? lastAuthor + 1 : index.pools.length, 0, meta);
}
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log(`写入 ${KEY}：${kept.length} 首 / ${shards.length} 片，index.total=${index.total}`);

