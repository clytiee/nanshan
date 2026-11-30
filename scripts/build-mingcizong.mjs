// 《明词综》（清·王昶编，380 家）→ 并入「词集」池
// 来源：sources/mingcizong/*.htm（子夜星整理版，GB18030 已在抓取时转 UTF-8）
// 结构：〇〔作者〕+ 小传（丢弃）→ 词牌 → 可选小标题 → 正文（每片一段）
// 用法：node scripts/build-mingcizong.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const SRC = 'sources/mingcizong';
const KEY = 'ciji';
const SIZE = 200;
const DRY = process.argv.includes('--dry');
const COLLECTION = '明词综';

const clean = s => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&middot;/g, '·').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/[（(](?:一作|又作|或作)[^（）()]{0,20}[）)]/g, '')
  .replace(/[ \t]*([，。；：？！、])[ \t]*/g, '$1')
  .replace(/[ \t\u3000]+/g, ' ')
  .trim();

const splitLines = s => (s.match(/[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g) || []).map(x => x.trim()).filter(Boolean);
const hasPunct = s => /[，。？！；]/.test(s);

/* 词话、校注混在正文里：剥掉〔…云：…〕整段与「注：…」尾注 */
const stripNotes = s => s
  .replace(/〔[^〕]*〕/g, '')
  .replace(/[（(][^（）()]{0,40}(?:云|曰)[:：][^（）()]{0,80}[）)]/g, '')
  .replace(/(?:注|案|校)[:：].*$/, '')
  .trim();

const htmlToLines = html => html
  .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|td|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/〇/g, '\n〇')          // 作者标记有时黏在上一首正文末尾
  .split('\n').map(clean).filter(Boolean);

const NOISE = /^(·子夜星网站|明词综$|明词综 卷|〔共27頁〕|下一頁|上一頁|　*$|【明】|子夜星|古代诗词|索引|简介|目录)/;
const isNoise = s => NOISE.test(s) || /^\d+$/.test(s) || /^◇/.test(s) || /^\d{4}\.\d{2}\.\d{2}$/.test(s);

const items = [];
const add = ({ title, author, stanzas, note }) => {
  const lines = stanzas.flat();
  if (!author || !title || !lines.length) return;
  if (lines.join('').replace(/[，。；：？！、]/g, '').length < 8) return;
  items.push({
    id: crypto.createHash('sha1').update(`${COLLECTION}|${title}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
    title, author, dynasty: '明', genre: '词', collection: COLLECTION,
    rhythmic: title.split('·')[0],
    ...(note ? { titleNote: note, note } : {}),
    lines, stanzas,
  });
};

const files = fs.readdirSync(SRC).filter(f => /^mingcizong_\d+\.htm$/.test(f)).sort();
let author = '', tune = '', subtitle = '', body = [], bioMode = false;
const flush = () => {
  if (author && tune && body.length) {
    const title = subtitle ? `${tune}·${subtitle}` : tune;
    const stanzas = body
      .map(p => splitLines(stripNotes(p)).filter(Boolean))
      .filter(g => g.length);
    add({ title, author, stanzas });
  }
  body = []; subtitle = ''; tune = '';
};

for (const f of files) {
  const lines = htmlToLines(fs.readFileSync(path.join(SRC, f), 'utf8'));
  for (const t of lines) {
    if (isNoise(t)) continue;

    const m = t.match(/^〇〔\s*([^〔〕，。\s]{1,10})[〕]?(.*)$/);
    if (m) {
      flush();
      author = m[1].trim();
      bioMode = true;              // 作者块后紧跟小传，直到出现词牌
      tune = ''; subtitle = '';
      continue;
    }

    if (bioMode) {                 // 小传（可能多行），以短行不带的「词牌」形态结束
      if (!hasPunct(t) && t.length <= 6 && !/^(之一|之二|卷)/.test(t)) { bioMode = false; tune = t; continue; }
      continue;
    }

    if (hasPunct(t)) { body.push(t); continue; }

    // 无标点行：词牌 / 小标题 / 页面残留
    if (body.length) flush();
    if (!tune) { tune = t; continue; }
    if (!subtitle && t.length <= 12) { subtitle = t; continue; }
    tune = t; subtitle = '';        // 兜底：还有短行就当作下一首词牌
  }
}
flush();

const byAuthor = {};
for (const it of items) byAuthor[it.author] = (byAuthor[it.author] || 0) + 1;
console.log(`解析 ${items.length} 首 / ${Object.keys(byAuthor).length} 家`);

const stray = items.filter(it => /[「」『』]|云：|字.{1,3}，.{0,10}人。|进士|官至/.test(it.lines.join('')));
console.log('疑似小传/评语混入正文', stray.length);
for (const s of stray.slice(0, 5)) console.log('  !', s.author, s.title, s.lines.join('').slice(0, 60));

const odd = items.filter(it => it.title.length > 10 || /首$|卷|序/.test(it.title));
console.log('标题可疑', odd.length);
for (const s of odd.slice(0, 5)) console.log('  ?', s.author, JSON.stringify(s.title));

const st = {};
for (const it of items) st[it.stanzas.length] = (st[it.stanzas.length] || 0) + 1;
console.log('片数分布', JSON.stringify(st));

if (DRY) {
  for (const it of items.slice(0, 6)) {
    console.log(`  ${it.author}《${it.title}》[${it.stanzas.map(s => s.length).join('/')}] ${it.lines.join('').slice(0, 46)}`);
  }
  process.exit(0);
}

/* ---------- 并入词集池（幂等：先剔掉旧版《明词综》） ---------- */
const dir = path.join(DATA, KEY);
const readPool = () => fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
  .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
const existing = readPool();
const kept = existing.filter(it => it.collection !== COLLECTION);
const seen = new Set();
const merged = [];
for (const it of [...kept, ...items]) {
  const k = `${it.collection}|${it.title}|${(it.lines || [])[0]}`;
  if (seen.has(k)) continue;
  seen.add(k); merged.push(it);
}
console.log(`词集池：原有 ${existing.length}，新增 ${merged.length - kept.length}，合计 ${merged.length}`);

for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
const shards = [];
for (let i = 0; i < merged.length; i += SIZE) {
  const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
  fs.writeFileSync(path.join(dir, name), merged.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  shards.push(`${KEY}/${name}`);
}
const collections = {};
for (const it of merged) collections[it.collection] = (collections[it.collection] || 0) + 1;

const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
meta.count = merged.length;
meta.shards = shards;
meta.collections = collections;
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log(`写入词集池 ${merged.length} 首 / ${shards.length} 片，index.total=${index.total}`);
