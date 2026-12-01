// 《全金元词》（唐圭璋辑）→ 并入「词集」池
// 来源：sources/daizhige/全金元词.txt（殆知阁整理本，UTF-8）
// 版式：【作者：词作N首】→ ○词牌 → 可选小标题 → 正文（整首多为一整段，按词牌谱切上下片）
// 用法：node scripts/build-quanjinyuanci.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPool, finalizeIndex } from './lib/shards.mjs';
import { cleanText, stripNotes, hasPunct, shapeStanzas, loadTuneStanzas } from './lib/ci-parse.mjs';

const DATA = 'extension/data';
const SRC = 'sources/daizhige/全金元词.txt';
const KEY = 'ciji';
const DRY = process.argv.includes('--dry');
const COLLECTION = '全金元词';

const tuneStanzas = loadTuneStanzas(DATA);

/* 版式里混着的整理者按语：以上…卷…首、某丛书某本…校补、滹南遗老集卷四十…引某词 */
const isEditorNote = s =>
  /^(以上|右|据|按|案|校|见|兹从|此据)/.test(s)
  || /本[，,]?\s*兹据|丛书|旧钞本|原刻|兹据|参校/.test(s)
  || /卷[一二三四五六七八九十百千\d]+/.test(s) && s.length < 60 && !/[，。].*[，。].*[，。]/.test(s);

const AUTHOR_LINE = /^【\s*([^：:】]{1,12})\s*[：:]?\s*词作\s*(\d+)\s*首\s*】$/;
const TUNE_LINE = /^[\s　]*[○●〇◯]\s*(.+)$/;

const items = [];
const skipped = { note: 0, empty: 0, short: 0 };

const add = ({ title, author, titleNote, paragraphs, dynasty }) => {
  const tune = title.split('·')[0];
  const { stanzas, pre } = shapeStanzas(paragraphs, tune, tuneStanzas);
  const lines = stanzas.flat();
  const plain = lines.join('').replace(/[，。；：？！、]/g, '');
  if (!author || !title || !lines.length) { skipped.empty++; return; }
  if (plain.length < 8) { skipped.short++; return; }
  // 谱切出来的题序（长序、编者按语）并入 note，不占正文
  const extra = pre.length ? cleanText(pre.join('')) : '';
  const note = [titleNote, extra].filter(Boolean).join('　');
  const item = {
    id: crypto.createHash('sha1').update(`${COLLECTION}|${title}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
    title, author, dynasty, genre: '词', collection: COLLECTION,
    rhythmic: tune,
    lines, stanzas,
  };
  if (note) { item.titleNote = note; item.note = note; }
  items.push(item);
};

const text = fs.readFileSync(SRC, 'utf8').replace(/\r/g, '');
let author = '';
let tune = '';
let titleNote = '';
let paragraphs = [];
let buf = '';

const flushParagraph = () => {
  const p = cleanText(buf);
  buf = '';
  if (!p) return;
  if (!tune) return;                                  // 词牌之前混进来的残行
  if (isEditorNote(p)) { skipped.note++; return; }
  if (!hasPunct(p)) {
    // 无标点：词牌后第一行且短 → 小标题；否则当正文（少数残缺句）
    if (!paragraphs.length && !titleNote && p.length <= 24) { titleNote = stripNotes(p); return; }
    if (p.length <= 24) { skipped.note++; return; }
  }
  paragraphs.push(stripNotes(p));
};

const flushItem = () => {
  flushParagraph();
  if (tune) {
    const title = titleNote ? `${tune}·${titleNote}` : tune;
    add({ title, author, titleNote, paragraphs, dynasty: '金元' });
  }
  tune = ''; titleNote = ''; paragraphs = [];
};

for (const raw of text.split('\n')) {
  const line = raw.replace(/\u3000/g, '').trim();
  if (!line) { flushParagraph(); continue; }            // 空行：段落（片）分隔

  if (/^《全金元词》/.test(line)) continue;
  const am = line.match(AUTHOR_LINE);
  if (am) { flushItem(); author = am[1].trim(); continue; }

  const tm = line.match(TUNE_LINE);
  if (tm) {
    flushItem();
    tune = cleanText(tm[1]).replace(/[（(][^）)]*[）)]/g, '').trim();
    continue;
  }

  buf += line;
}

flushItem();

/* ---------- 自检 ---------- */
const byAuthor = {};
for (const it of items) byAuthor[it.author] = (byAuthor[it.author] || 0) + 1;
console.log(`解析 ${items.length} 首 / ${Object.keys(byAuthor).length} 家（跳过：校记 ${skipped.note}、空 ${skipped.empty}、过短 ${skipped.short}）`);

const oneStanza = items.filter(it => it.stanzas.length === 1).length;
console.log(`单片 ${oneStanza} 首（${(oneStanza / items.length * 100).toFixed(0)}%），多片 ${items.length - oneStanza} 首`);

const sus = items.filter(it => /^[，。；：？！、]|[（(]|以上|卷[一二三四五六七八九十]|丛书/.test(it.lines.join('')));
console.log('疑似校记/残行混入', sus.length);
for (const s of sus.slice(0, 5)) console.log('  !', s.author, s.title, s.lines.join('').slice(0, 50));

const odd = items.filter(it => !it.title || it.title.length > 14 || /[，。]/.test(it.title));
console.log('标题可疑', odd.length);
for (const s of odd.slice(0, 5)) console.log('  ?', s.author, JSON.stringify(s.title));

const st = {};
for (const it of items) st[it.stanzas.length] = (st[it.stanzas.length] || 0) + 1;
console.log('片数分布', JSON.stringify(st));

const dup = {};
for (const it of items) { const k = [it.collection, it.author, it.title, (it.lines || []).join('')].join('|'); dup[k] = (dup[k] || 0) + 1; }
console.log('池内重复', Object.values(dup).filter(n => n > 1).length, '组');

if (DRY) {
  for (const it of items.slice(0, 8)) {
    console.log(`  ${it.author}《${it.title}》[${it.stanzas.map(s => s.length).join('/')}] ${it.lines.join('').slice(0, 40)}`);
  }
  process.exit(0);
}

/* ---------- 并入词集池（幂等：先剔掉旧版《全金元词》） ---------- */
const dir = path.join(DATA, KEY);
const existing = fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
  .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
const kept = existing.filter(it => it.collection !== COLLECTION);
const seen = new Set();
const merged = [];
for (const it of [...kept, ...items]) {
  const k = [it.collection, it.author, it.title, (it.lines || []).join('')].join('|');
  if (seen.has(k)) continue;
  seen.add(k); merged.push(it);
}
console.log(`词集池：原有 ${existing.length}，新增 ${merged.length - kept.length}，合计 ${merged.length}`);

const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const shards = applyPool(index, DATA, KEY, merged).shards;
console.log(`写入 ${shards.length} 片、${merged.length} 首`);
console.log('index.total =', finalizeIndex(index, DATA));
