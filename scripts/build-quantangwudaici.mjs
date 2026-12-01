// 《全唐五代词》→ 并入「词集」池
// 来源：sources/daizhige/全唐五代词.txt（殆知阁整理本，UTF-8）
// 版式：作者（顶格）→ 小传与辑录说明（缩进）→ 【词牌】→ 正文（上片/下片各一段）
// 「【又】」「【其二】」沿用上一首的词牌
// 用法：node scripts/build-quantangwudaici.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPool, finalizeIndex } from './lib/shards.mjs';
import { cleanText, stripNotes, hasPunct, shapeStanzas, loadTuneStanzas } from './lib/ci-parse.mjs';

const DATA = 'extension/data';
const SRC = 'sources/daizhige/全唐五代词.txt';
const KEY = 'ciji';
const DRY = process.argv.includes('--dry');
const COLLECTION = '全唐五代词';
const DYNASTY = '唐五代';

const tuneStanzas = loadTuneStanzas(DATA);

const TUNE_LINE = /^[\s　]*【([^】]{1,20})】\s*(.*)$/;
const REPEAT = /^(又|又一首|其二|其三|其四|其五|其六|其七|其八|其九|其十|其十一|其十二|其二首)$/;

const items = [];
const skipped = { empty: 0, short: 0, bio: 0 };

let author = '';
let tune = '';
let titleNote = '';
let paragraphs = [];
let buf = '';
let lastTune = '';
let section = '';

const add = () => {
  const lines = paragraphs.length ? paragraphs.flatMap(p => [p]) : [];
  const tuneName = tune;
  const title = titleNote ? `${tuneName}·${titleNote}` : tuneName;
  const { stanzas } = shapeStanzas(paragraphs, tuneName, tuneStanzas);
  const flat = stanzas.flat();
  const plain = flat.join('').replace(/[，。；：？！、]/g, '');
  if (!author || !tuneName || !flat.length) { skipped.empty++; return; }
  if (plain.length < 6) { skipped.short++; return; }
  const item = {
    id: crypto.createHash('sha1').update(`${COLLECTION}|${title}|${author}|${flat[0]}`).digest('hex').slice(0, 10),
    title, author, dynasty: DYNASTY, genre: '词', collection: COLLECTION,
    rhythmic: tuneName,
    lines: flat, stanzas,
  };
  if (titleNote) { item.titleNote = titleNote; item.note = titleNote; }
  items.push(item);
};

const flushParagraph = () => {
  const p = stripNotes(cleanText(buf));
  buf = '';
  if (!p) return;
  if (!tune) { skipped.bio++; return; }              // 词牌之前是小传/辑录说明
  paragraphs.push(p);
};

const flushItem = () => {
  flushParagraph();
  if (tune) add();
  tune = ''; titleNote = ''; paragraphs = [];
};

const text = fs.readFileSync(SRC, 'utf8').replace(/\r/g, '');
for (const raw of text.split('\n')) {
  const line = raw.replace(/\u3000/g, '').trimEnd();
  const body = line.trim();

  if (!body) { flushParagraph(); continue; }

  const tm = body.match(TUNE_LINE);
  if (tm) {
    flushItem();
    const name = cleanText(tm[1]).replace(/[（(][^）)]*[）)]/g, '').trim();
    const rest = tm[2] ? cleanText(tm[2]) : '';
    // 【云谣集杂曲子】这类是卷内门类（一部小集子），不是词牌；词牌在下面的 ○ 行
    if (/集|卷/.test(name) || name.length > 6) {
      section = name;
      lastTune = '';
      continue;
    }
    if (REPEAT.test(name)) {
      tune = lastTune || '';
      titleNote = REPEAT.test(name) && name !== '又' ? name : '';
    } else {
      tune = name;
      lastTune = name;
      titleNote = '';
    }
    if (rest) buf += rest;
    continue;
  }

  // ○ 行有两种用法：敦煌词里是词牌（○凤归云（闺怨）），《兵要望江南》里是门目（○委任第一、○其二）
  const sm = body.match(/^○\s*(.+)$/);
  if (sm) {
    let t = cleanText(sm[1]);
    let note = '';
    const pm = t.match(/^([^（()）]+)[（(]([^）)]*)[）)]\s*$/);
    if (pm) { t = pm[1].trim(); note = pm[2].trim(); }
    flushItem();
    if (/其[一二三四五六七八九十百]+$|第[一二三四五六七八九十百]+$/.test(t)) {
      tune = lastTune;                     // 门目：仍挂在上一首词牌下
      titleNote = t;
    } else if (t === '又') {
      tune = lastTune;
      titleNote = note;
    } else {
      tune = t;
      lastTune = t;
      titleNote = note;
    }
    continue;
  }

  // 卷内目录行（卷四·敦煌词（１９９首））不是作者，但敦煌部分要落到统一的作者名下
  if (/^卷[一二三四五六七八九十]+[·．.]/.test(body)) {
    flushItem();
    section = body;
    if (/敦煌/.test(body)) author = '敦煌曲子词';
    lastTune = '';
    continue;
  }

  // 顶格、非括注行 → 作者
  if (!/^[\s\u3000]/.test(raw) && !/^[【《〔（(]/.test(body) && body.length <= 14 && !hasPunct(body)) {
    flushItem();
    author = body;
    lastTune = '';
    continue;
  }

  buf += body;
}
flushItem();

/* ---------- 自检 ---------- */
const byAuthor = {};
for (const it of items) byAuthor[it.author] = (byAuthor[it.author] || 0) + 1;
console.log(`解析 ${items.length} 首 / ${Object.keys(byAuthor).length} 家（跳过：小传行 ${skipped.bio}、空 ${skipped.empty}、过短 ${skipped.short}）`);

const one = items.filter(it => it.stanzas.length === 1).length;
console.log(`单片 ${one} 首（${(one / items.length * 100).toFixed(0)}%），多片 ${items.length - one} 首`);

const sus = items.filter(it => /^[，。；：？！、]|[（(]|据|校|卷第/.test(it.lines.join('')));
console.log('疑似小传/校记混入', sus.length);
for (const s of sus.slice(0, 5)) console.log('  !', s.author, s.title, s.lines.join('').slice(0, 50));

const odd = items.filter(it => !it.title || it.title.length > 16 || /^·/.test(it.title));
console.log('标题可疑', odd.length);
for (const s of odd.slice(0, 5)) console.log('  ?', s.author, JSON.stringify(s.title));

const st = {};
for (const it of items) st[it.stanzas.length] = (st[it.stanzas.length] || 0) + 1;
console.log('片数分布', JSON.stringify(st));

if (DRY) {
  for (const it of items.slice(0, 8)) {
    console.log(`  ${it.author}《${it.title}》[${it.stanzas.map(s => s.length).join('/')}] ${it.lines.join('').slice(0, 40)}`);
  }
  process.exit(0);
}

/* ---------- 并入词集池（幂等） ---------- */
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
