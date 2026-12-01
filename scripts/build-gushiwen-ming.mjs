// 明中后期十五家（古诗文网按作者抓取的 sources/gushiwen/*.json）→ 并入「诗集」「词集」两个池
//
// 用法：node scripts/build-gushiwen-ming.mjs [--dry] [作者...]
//   不带作者时处理 sources/gushiwen 下全部文件
//
// 口径：
//   - 作者取自文件名，朝代固定「明」
//   - 集子名按体裁分：<作者>诗集 / <作者>词集
//   - 体裁判定：标题（去掉「·」后半）命中词牌表即算词，其余算诗
//   - 一首诗里每个自然段当一片；词同样按段分片（一般一段即一阕）
//   - 重复按「集子 + 标题 + 首句」去重，重跑是幂等的

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPool, finalizeIndex, readPool } from './lib/shards.mjs';
import { stanzaFields } from './lib/stanzas.mjs';

const DATA = 'extension/data';
const RAW = 'sources/gushiwen';
const DYNASTY = '明';
const DRY = process.argv.includes('--dry');

const TUNE_DB = JSON.parse(fs.readFileSync(path.join(DATA, 'tune-patterns.json'), 'utf8')).tunes || {};
const TUNES = new Set(Object.keys(TUNE_DB));

/** 词牌名 → 各体式的句长序列（如 浣溪沙「7,7,7,7,7,7」） */
const tuneLenSets = new Map();
for (const [name, v] of Object.entries(TUNE_DB)) {
  const sets = new Set();
  for (const { p } of v.patterns || []) {
    if (typeof p !== 'string') continue;
    sets.add(p.split('/').map(t => (t.match(/^\d+/) || ['0'])[0]).join(','));
  }
  tuneLenSets.set(name, sets);
}

const CLAUSE = /[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g;

const clean = s => s
  .replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '《').replace(/&gt;/g, '》')
  .replace(/[（(][^（）()]{0,40}[）)]/g, '')      // 正文里夹的异文、注
  .replace(/【[^】]*】/g, '')
  .replace(/[ \t\u3000]+/g, ' ')
  .trim();

const isVerse = s => /[，。？！；]/.test(s) && s.replace(/[，。；：？！、·（）()\s“”"「」]/g, '').length >= 4;

// 古诗文网按作者抓的列表里混着文：赋、行状、墓志、序这类长篇一律不要。
// 只按「标题以文体收尾 + 长」判定，避免误伤《…赋得…》《醉赋》这些诗题。
const PROSE_TAIL = /(赋|行状|墓志铭?|墓表|神道碑|碑铭|祭文|哀辞|序|跋|书后)$/;
const isProse = (title, lines) => PROSE_TAIL.test(title.replace(/^.{0,20}[·・]/, '').trim()) && lines.length > 40;


/** 标题 + 句长 → { genre, tune }：标题命中词牌且句长合某一体式，才算词（《虞美人》这种七绝不误判） */
function genreOf(title, lines) {
  const bare = title.replace(/^[《「]|[》」]$/g, '').trim();
  const head = bare.split(/[·・]/)[0].trim();
  if (!TUNES.has(head)) return { genre: '诗', tune: '' };
  const lens = lines.map(s => s.replace(/[，。；：？！、“”「」\s]/g, '').length).join(',');
  if (tuneLenSets.get(head)?.has(lens)) return { genre: '词', tune: head };
  return { genre: '诗', tune: '' };
}

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const files = fs.existsSync(RAW)
  ? fs.readdirSync(RAW).filter(f => f.endsWith('.json')).filter(f => !args.length || args.includes(f.replace(/\.json$/, '')))
  : [];

if (!files.length) {
  console.error('sources/gushiwen 下没有数据，先跑 scripts/fetch-gushiwen-author.mjs');
  process.exit(1);
}

const shi = [];
const ci = [];
const seen = new Set();
let skipped = 0;

for (const file of files) {
  const author = file.replace(/\.json$/, '');
  const works = JSON.parse(fs.readFileSync(path.join(RAW, file), 'utf8'));
  let kept = 0;

  for (const w of works) {
    const title = clean(w.title || '').replace(/^[《「]|[》」]$/g, '');
    const groups = (w.paragraphs || [])
      .map(p => clean(p))
      .filter(p => p && isVerse(p))
      .map(p => (p.match(CLAUSE) || []).map(s => s.trim()).filter(Boolean))
      .filter(g => g.length);
    if (!title || !groups.length) { skipped++; continue; }

    const lines = groups.flat();
    if (lines.join('').replace(/[，。；：？！、]/g, '').length < 8) { skipped++; continue; }
    if (isProse(title, lines)) { skipped++; continue; }

    const { genre } = genreOf(title, lines);
    const collection = `${author}${genre === '词' ? '词集' : '诗集'}`;
    const key = `${collection}|${title}|${lines[0]}`;
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);

    const item = {
      id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10),
      title, author, dynasty: DYNASTY, genre, collection,
      lines,
      ...stanzaFields({ lines, stanzas: groups, genre }),
    };
    (genre === '词' ? ci : shi).push(item);
    kept++;
  }
  console.log(`${author}：${kept} 首（原 ${works.length}）`);
}

console.log(`合计 诗 ${shi.length} 首、词 ${ci.length} 首，跳过 ${skipped}`);

if (DRY) {
  const sample = [...shi.slice(0, 2), ...ci.slice(0, 2)];
  for (const it of sample) console.log(`  ${it.author}《${it.title}》 ${it.genre} ${it.lines.join('').slice(0, 40)}`);
  process.exit(0);
}

/* ---------- 并入池：同集子的旧版先剔除，保证可重跑 ---------- */
function merge(poolKey, fresh) {
  if (!fresh.length) return null;
  const collections = new Set(fresh.map(it => it.collection));
  const existing = readPool(DATA, poolKey);
  const kept = existing.filter(it => !collections.has(it.collection));
  const all = [...kept, ...fresh];
  console.log(`${poolKey}：原有 ${existing.length}，剔除旧版 ${existing.length - kept.length}，新增 ${fresh.length}，合计 ${all.length}`);
  return { poolKey, all };
}

const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
for (const job of [merge('shiji', shi), merge('ciji', ci)]) {
  if (!job) continue;
  const { shards } = applyPool(index, DATA, job.poolKey, job.all);
  console.log(`${job.poolKey} 写入 ${shards.length} 片`);
}
console.log('index.total =', finalizeIndex(index, DATA));
