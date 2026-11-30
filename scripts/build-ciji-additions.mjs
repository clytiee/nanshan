// 把新增词集（花间集、尊前集、东山词、惜香乐府、山中白云词）与「全宋词」辑出的宋人别集
// 追加进「词集」池（extension/data/ciji），并更新 index.json / search-index.json
// 用法：node scripts/build-ciji-additions.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const SRC = 'sources/ciji-add';
const SIZE = 200;
const DRY = process.argv.includes('--dry');
const KEY = 'ciji';

const PUNCT = '[，。；：？！、]';
const CLAUSE = /[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g;
const isBody = s => /[，。？！；]/.test(s) && s.replace(/[，。；：？！、·（）\s]/g, '').length >= 6;

const clean = s => s
  .replace(/&middot;/g, '·').replace(/&nbsp;/g, ' ')
  .replace(/[（(](?:一作|又作|或作)[^（）()]{0,20}[）)]/g, '')
  .replace(/[ \t]*([，。；：？！、])[ \t]*/g, '$1')
  .replace(/[ \t]+/g, ' ')
  .trim();

const splitLines = s => (s.match(CLAUSE) || []).map(x => x.trim()).filter(Boolean);

function paragraphsOf(html, mode) {
  let area = html;
  if (mode === 'gushiwen') {
    const i = html.indexOf('class="contson"');
    area = html.slice(i, html.indexOf('</div>', i));
    return [...area.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => {
      const strong = /<strong>([\s\S]*?)<\/strong>/.exec(m[1]);
      const text = m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
      return { text: clean(text), strong: strong ? clean(strong[1].replace(/<[^>]+>/g, '')) : '' };
    }).filter(p => p.text);
  }
  const i = html.indexOf('<div id="content"');
  area = html.slice(i, html.indexOf('</div>', i));
  return [...area.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => ({
    text: clean(m[1].replace(/<[^>]+>/g, '')),
    strong: '',
  })).filter(p => p.text);
}

/** 正文段落（含 \u3000 分隔上下片的）拆成片 */
const toStanzas = para => para.split('\u3000').map(s => splitLines(s)).filter(g => g.length);

function titleOf(header, prevTitle) {
  const parts = header.flatMap(h => h.split('\u3000')).map(s => s.trim()).filter(Boolean);
  if (!parts.length) return prevTitle;
  if (/^(又|同前|前调)/.test(parts[0])) return prevTitle;
  const tune = parts[0].replace(/[（(].*$/, '').replace(/【[^】]*】/g, '').trim();
  const rest = parts.slice(1).join('·').replace(/[（()）]/g, '').trim();
  return rest ? `${tune}·${rest}` : tune;
}

/* ---------- 词牌表：用于区分「词牌N首」与「作者N首」 ---------- */
const readPool = key => {
  const dir = path.join(DATA, key);
  return fs.readdirSync(dir).filter(f => f.endsWith('.ndjson')).sort()
    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
};
const TUNES = new Set([
  ...[...readPool('ciji'), ...readPool('songci')].map(it => it.rhythmic).filter(Boolean),
  '竹枝', '杨柳枝', '浪淘沙', '清平调', '抛球乐', '三台', '宫中三台', '江南三台', '宫中调笑',
  '调笑', '纥那曲', '潇湘神', '忆江南', '宴桃源', '渔父', '浣溪沙', '菩萨蛮', '清平乐',
  '巫山一段云', '定西番', '南歌子', '春光好', '西江月', '赤枣子', '女冠子', '玉楼春', '更漏子',
  '江城子', '生查子', '谒金门', '拨棹子', '南乡子', '定风波', '西溪子', '望江南', '罗敷艳歌',
  '虞美人', '子夜啼', '木兰花', '怨回纥', '怨王孙', '中兴乐', '好时光', '一叶落', '醉花间',
  '河传', '应天长', '荷叶杯', '天仙子', '何满子', '甘州子', '献衷心', '黄钟乐', '接贤宾',
].map(t => t.replace(/[一二三四五六七八九十]+首$/, '')));

const items = [];
const add = ({ title, author, dynasty, collection, stanzas, note }) => {
  const lines = stanzas.flat();
  if (!lines.length || !title) return;
  if (lines.join('').replace(/[，。；：？！、]/g, '').length < 8) return;
  const t = title.replace(/（[^）]*）/g, '').replace(/［[^］]*］/g, '')
    .replace(/别本.*$/, '').replace(/案.{0,12}$/, '').replace(/[一二三四五六七八九十]*首$/, '')
    .replace(/[·、，]$/, '').trim();
  if (!t) return;
  items.push({
    id: crypto.createHash('sha1').update(`${collection}|${t}|${author}|${lines[0]}`).digest('hex').slice(0, 10),
    title: t, author, dynasty, genre: '词', collection,
    rhythmic: t.split('·')[0],
    ...(note ? { titleNote: note, note } : {}),
    lines, stanzas,
  });
};

/* ---------- 1. 花间集（古诗文网）：<strong>词牌</strong> + 其一/其二 ---------- */
function parseHuajianji() {
  const dir = path.join(SRC, 'huajianji');
  const chapters = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf8'));
  let n = 0;
  for (const ch of chapters) {
    const file = path.join(dir, `${ch.id}.html`);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const h1 = (html.match(/<h1[^>]*>([\s\S]{0,300}?)<\/h1>/) || [])[1] || '';
    const author = (h1.replace(/<[^>]+>/g, '').match(/·\s*([^·\s]+)/) || [])[1] || ch.title.split('·').pop();
    const ps = paragraphsOf(html, 'gushiwen');
    let tune = '', ordinal = '', body = [];
    const flush = () => {
      if (!tune || !body.length) return;
      const t = ordinal ? `${tune}·${ordinal}` : tune;
      add({ title: t, author, dynasty: '五代', collection: '花间集', stanzas: body.flatMap(toStanzas) });
      n++; body = [];
    };
    for (const p of ps) {
      if (p.strong) { flush(); tune = p.strong; ordinal = ''; continue; }
      if (/^其[一二三四五六七八九十百]+$/.test(p.text)) { flush(); ordinal = p.text; continue; }
      if (!isBody(p.text)) { flush(); tune = p.text; ordinal = ''; continue; }
      body.push(p.text);
    }
    flush();
  }
  console.log(`花间集 ${n} 首`);
}

/* ---------- 2. 尊前集（典藏网）：作者块「明皇一首」+ 小传 + 词牌 + 正文 ---------- */
function parseZunqianji() {
  const dir = path.join(SRC, 'zunqianji');
  const chapters = JSON.parse(fs.readFileSync(path.join(dir, 'chapters.json'), 'utf8'));
  let n = 0;
  for (const ch of chapters) {
    const file = path.join(dir, `${ch.id}.html`);
    if (!fs.existsSync(file)) continue;
    const ps = paragraphsOf(fs.readFileSync(file, 'utf8'), 'diancang');
    let author = '', tune = '', body = [], prevTitle = '';
    const TANG = new Set(['明皇', '昭宗', '李白', '韦应物', '王健', '杜牧', '刘禹锡', '白居易', '卢贞', '司空图', '韩偓', '薛能', '成文干', '温飞卿', '皇甫松', '刘侍读', '庾传素', '欧阳彬', '许岷', '林楚烟', '薛昭蕴', '徐昌图']);
    const ALIAS = { 明皇: '唐玄宗', 昭宗: '唐昭宗', 庄宗: '后唐庄宗', 李王: '李煜', 温飞卿: '温庭筠' };
    const flush = () => {
      if (!tune || !body.length) return;
      add({
        title: tune, author: ALIAS[author] || author,
        dynasty: TANG.has(author) ? '唐' : '五代',
        collection: '尊前集', stanzas: body.flatMap(toStanzas),
      });
      prevTitle = tune; n++; body = []; tune = '';
    };
    for (let i = 0; i < ps.length; i++) {
      const t = ps[i].text;
      const m = t.match(/^([^\s，。]{2,5})([一二三四五六七八九十百]+)首$/);
      if (m) {
        flush();
        let base = m[1];
        while (base.length > 2 && !TUNES.has(base) && /[一二三四五六七八九十百]$/.test(base)) base = base.slice(0, -1);
        if (TUNES.has(base)) { tune = base; prevTitle = base; } else { author = base; }
        continue;
      }
      if (author && t.length < 40 && /^[^，。]{2,6}，/.test(t) && t.startsWith(author.slice(0, 2))) continue; // 小传
      if (/^(中吕宫|大石调|双调|高平调|歇指调|商调|般涉调|仙吕调|越调|正宫|小石调|道调|黄钟宫|南吕|林钟商|般涉)$/.test(t)) continue;
      if (!isBody(t)) { flush(); tune = /^(又|同前)/.test(t) ? prevTitle : t.replace(/^【[^】]*】/, '').trim(); continue; }
      body.push(t);
    }
    // 段末混进来的他人小传
    while (body.length > 0 && /生卒年|^(?:[^，。]{2,6})，(?:字|自号|号)/.test(body[body.length - 1])) body.pop();
    flush();
  }
  console.log(`尊前集 ${n} 首`);
}

/* ---------- 3. 宋人别集（典藏网）：词牌　副题 + 正文 ---------- */
function parseDiancangBook(dir, collection, author, dynasty = '宋') {
  const d = path.join(SRC, dir);
  const chapters = JSON.parse(fs.readFileSync(path.join(d, 'chapters.json'), 'utf8'));
  let n = 0;
  for (const ch of chapters) {
    const file = path.join(d, `${ch.id}.html`);
    if (!fs.existsSync(file)) continue;
    const ps = paragraphsOf(fs.readFileSync(file, 'utf8'), 'diancang');
    let header = [], body = [], prevTitle = '';
    const flush = () => {
      if (!header.length || !body.length) return;
      const t = titleOf(header, prevTitle);
      // 「南浦 / 春水 / 正文×2」里的短小序被当成正文段：整段只有一两句且很短时收作题记
      let note = '';
      if (body.length >= 2 && body[0].length <= 30 && !/[，。？！、]$/.test(body[0])) { note = body.shift(); }
      else if (body.length >= 3 && body[0].length <= 20 && !/[，。].*[，。]/.test(body[0])) { note = body.shift(); }
      add({ title: t, author, dynasty, collection, stanzas: body.flatMap(toStanzas), note });
      prevTitle = t; n++; body = []; header = [];
    };
    for (const p of ps) {
      const t = p.text;
      if (/^【[^】]{1,10}】/.test(t)) continue;                     // 「【赵长卿】惜香乐府」这类书内页眉
      if (isBody(t)) { body.push(t); continue; }
      if (body.length) flush();
      header.push(t);
      if (header.length > 3) header = header.slice(-2);
    }
    flush();
  }
  console.log(`${collection} ${n} 首`);
}

/* ---------- 4. 全宋词辑出：按作者取词 ---------- */
function fromQuanSongCi(author, collection, dynasty = '宋', note = '') {
  const idx = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  const pool = idx.pools.find(p => p.key === 'songci');
  const all = pool.shards.flatMap(s => fs.readFileSync(path.join(DATA, s), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
  const list = all.filter(it => it.author === author);
  for (const it of list) {
    items.push({
      ...it,
      id: crypto.createHash('sha1').update(`${collection}|${it.title}|${author}|${it.lines[0]}`).digest('hex').slice(0, 10),
      collection, dynasty, genre: '词',
      ...(note ? { note, titleNote: note } : {}),
    });
  }
  console.log(`${collection}（${author}）${list.length} 首`);
}

parseHuajianji();
parseZunqianji();
parseDiancangBook('dongshan', '东山词', '贺铸');
parseDiancangBook('xishang', '惜香乐府', '赵长卿');
parseDiancangBook('shanzhong', '山中白云词', '张炎');
fromQuanSongCi('张孝祥', '于湖词');
fromQuanSongCi('陈亮', '龙川词');
fromQuanSongCi('朱敦儒', '樵歌');
fromQuanSongCi('刘克庄', '后村长短句');
fromQuanSongCi('刘辰翁', '须溪词');
fromQuanSongCi('王沂孙', '花外集');
fromQuanSongCi('周密', '草窗词', '宋', '含《萍洲渔笛谱》');

/* ---------- 5. 并入词集池 ---------- */
const existing = readPool(KEY);
const NEW_BOOKS = [...new Set(items.map(i => i.collection))];
const kept = existing.filter(it => !NEW_BOOKS.includes(it.collection));   // 幂等：重跑先剔掉旧版
const seen = new Set();
const dedup = [];
for (const it of [...kept, ...items]) {
  const k = `${it.collection}|${it.title}|${(it.lines || [])[0]}`;
  if (seen.has(k)) continue;
  seen.add(k);
  dedup.push(it);
}
console.log(`词集池：原有 ${existing.length}，剔除旧版 ${existing.length - kept.length}，新增 ${items.length}，合计 ${dedup.length}`);

// 统计
const byBook = {};
for (const it of dedup) byBook[it.collection] = (byBook[it.collection] || 0) + 1;
console.log('新增书目：', NEW_BOOKS.map(b => `${b} ${byBook[b]}`).join('、'));

if (DRY) {
  for (const b of NEW_BOOKS) {
    const list = dedup.filter(x => x.collection === b);
    const st = {};
    for (const it of list) st[it.stanzas.length] = (st[it.stanzas.length] || 0) + 1;
    console.log(`\n【${b}】${list.length} 首，片数分布 ${JSON.stringify(st)}`);
    const au = {};
    for (const it of list) au[it.author] = (au[it.author] || 0) + 1;
    console.log(`  作者 ${Object.entries(au).map(([k, v]) => `${k}${v}`).join(' ')}`);
    for (const it of list.slice(0, 3)) {
      console.log(`  ${it.author}《${it.title}》[${it.stanzas.map(s => s.length).join('/')}] ${it.lines.join('').slice(0, 50)}`);
    }
    const odd = list.filter(it => /首|卷|序|集$/.test(it.title) || it.title.length > 14).slice(0, 3);
    for (const it of odd) console.log(`   ? ${it.author}《${it.title}》`);
  }
  process.exit(0);
}

const dir = path.join(DATA, KEY);
for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
const shards = [];
for (let i = 0; i < dedup.length; i += SIZE) {
  const name = `shard-${String(Math.floor(i / SIZE)).padStart(3, '0')}.ndjson`;
  fs.writeFileSync(path.join(dir, name), dedup.slice(i, i + SIZE).map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  shards.push(`${KEY}/${name}`);
}
const collections = {};
for (const it of dedup) collections[it.collection] = (collections[it.collection] || 0) + 1;

const indexPath = path.join(DATA, 'index.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const meta = index.pools.find(p => p.key === KEY);
meta.count = dedup.length;
meta.shards = shards;
meta.collections = collections;
index.total = index.pools.reduce((s, p) => s + p.count, 0);
index.builtAt = new Date().toISOString();
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
console.log(`写入词集池 ${dedup.length} 首 / ${shards.length} 片，index.total=${index.total}`);

