// 把新增词集（花间集、尊前集、东山词、惜香乐府、山中白云词）与「全宋词」辑出的宋人别集
// 追加进「词集」池（extension/data/ciji），并更新 index.json / search-index.json
// 用法：node scripts/build-ciji-additions.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readPool, packPool, mapCollectionShards, finalizeIndex } from './lib/shards.mjs';
import { stanzaFields } from './lib/stanzas.mjs';

const DATA = 'extension/data';
const SRC = 'sources/ciji-add';
const DRY = process.argv.includes('--dry');
const KEY = 'ciji';

const PUNCT = '[，。；：？！、]';
const CLAUSE = /[^，。；：？！、]*[，。；：？！、]+|[^，。；：？！、]+$/g;
const isBody = s => /[，。？！；]/.test(s) && s.replace(/[，。；：？！、·（）\s]/g, '').length >= 6;

/* HTML 实体与合体字标记统一走 lib/entities.mjs（典藏网正文里混着 &ldquo; 等
 * 实体，另有 &lt;黑宛&gt; 一类合体字标记，见 lib/entities.mjs 注释） */
import { decodeEntities, resolveComposites } from './lib/entities.mjs';

const clean = s => resolveComposites(decodeEntities(s))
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
const TUNES = new Set([
  ...[...readPool(DATA, 'ciji'), ...readPool(DATA, 'songci')].map(it => it.rhythmic).filter(Boolean),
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
    lines,
    ...stanzaFields({ lines, stanzas, genre: '词' }),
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

/* ---------- 3. 宋人别集（典藏网）：词牌　副题 + 序 + 正文 ----------
 * 典藏网把词的每片各放一个 <p>（长调单片 60+ 字也不折行），散文序却按固定宽度硬换行，
 * 碎片结尾可带可不带句读，纯文本启发式分不开序和词（《虞美人》余昔赋柳儿词那条就是序
 * 三段混进正文、只收走第一段）。
 * 切法：无标点且命中词牌集的段落起一个块；块内先取开头连续的无标点短段作副题；
 * 序/词边界用词牌句式签名判定——典藏网对词和序一视同仁按宽度硬换行（「西风万宝生 /
 * 涯。」连词的片都折成两段），段落是否带句读只是折行运气，唯一可靠的信号是格律：
 * 把段落贪心拼装，拼到某片的「每句汉字数」序列命中该词牌（取自汉典词 / 全宋词池）即一片拼完，
 * 整块恰好拼成合法片序才算成功，拼装起点之前的段落全部并作序。
 * 词牌查不到签名时退回旧启发式（行为与旧版完全一致，不猜）。 */
const EXCL_BOOKS = new Set(['山中白云词', '东山词', '惜香乐府']);
/* 张炎 / 贺铸用的词牌别名：查签名时归一到通行名 */
const TUNE_ALIAS = {
  '壶中天': '念奴娇', '甘州': '八声甘州', '红情': '暗香', '绿意': '疏影',
  '瑶台聚八仙': '新雁过妆楼', '西子妆慢': '西子妆', '台城路': '齐天乐', '鬥婵娟': '霜花腴',
};
/* 本集子已识别的词牌并进词牌集（别名调名不在通用表里，如 国香 / 庆春宫） */
const TUNES_ALL = new Set(TUNES);
for (const c of EXCL_BOOKS) {
  for (const it of readPool(DATA, 'ciji')) {
    if (it.collection !== c) continue;
    if (it.rhythmic) TUNES_ALL.add(it.rhythmic);
    const t0 = String(it.title || '').split('·')[0].trim();
    if (t0) TUNES_ALL.add(t0);
  }
}
/* 词牌 → { sigs: 各片「每句汉字数-」序列集合, maxLen: 最长片汉字数 }。行内顿号不切（与池内口径一致） */
const cjkN = s => (String(s).match(/[\u4e00-\u9fff]/g) || []).length;
const SIGS = (() => {
  const out = {};
  for (const key of ['ciji', 'zdic', 'songci']) {
    for (const it of readPool(DATA, key)) {
      if (EXCL_BOOKS.has(it.collection)) continue;
      const rawTune = (it.rhythmic || String(it.title || '').split('·')[0] || '').trim();
      if (!rawTune) continue;
      const tune = TUNE_ALIAS[rawTune] || rawTune;
      for (const st of (it.stanzas || [])) {
        if (!st || !st.length) continue;
        // 池里个别记录的 stanzas 分组是碎片（折行残段被当一片），签名单片 <14 字或
        // 只有一句的不可信（最短的十六字令单片也有 16 字），过滤掉
        const total = st.reduce((a, l) => a + cjkN(l), 0);
        if (total < 14 || st.length < 2) continue;
        const sig = st.map(cjkN).join('-');
        const o = out[tune] = out[tune] || { sigs: new Set(), maxLen: 0 };
        o.sigs.add(sig);
        o.maxLen = Math.max(o.maxLen, total);
      }
    }
  }
  return out;
})();

/** 从段落序列贪心重构词的各片：累积到某片签名命中即完成一片；全部段落恰好拼完才成功 */
function tryStanzas(paras, info) {
  const texts = [];
  let buf = '';
  for (const p of paras) {
    buf += p;
    const cur = buf.split(/[。，；：？！]/).map(cjkN).filter(n => n > 0);
    if (info.sigs.has(cur.join('-'))) { texts.push(buf); buf = ''; continue; }
    if (cur.reduce((a, b) => a + b, 0) >= info.maxLen) return null;   // 拼满还不像任何一片 → 死路
  }
  return buf.trim() ? null : (texts.length ? texts : null);
}

/** 在块内容里找最小序文前缀，使余下段落拼成合法片序。
 *  两道护栏防误切：
 *  - 段落含 □（缺字占位）时签名数会错，整块退回兜底；
 *  - 拼出的片数必须等于该词牌在池里的众数片数（长调上下片折成两段的，贪心会拼出 4「片」）。 */
const STANZA_N = (() => {
  const cnt = {};
  for (const key of ['ciji', 'zdic', 'songci']) {
    for (const it of readPool(DATA, key)) {
      if (EXCL_BOOKS.has(it.collection)) continue;
      const rawTune = (it.rhythmic || String(it.title || '').split('·')[0] || '').trim();
      if (!rawTune) continue;
      const tune = TUNE_ALIAS[rawTune] || rawTune;
      // stanzas 字段只在 2–4 片时才写（单片词没有该字段），只在带字段的记录里取众数，
      // 否则「无字段的双调词」会把众数冲成 1，片数约束反而把正确的双片切分拒掉
      const k = it.stanzas && it.stanzas.length;
      if (!k) continue;
      const m = cnt[tune] = cnt[tune] || new Map();
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  const out = {};
  for (const [tune, m] of Object.entries(cnt)) {
    let bn = 0, bc = 0;
    for (const [k, v] of m) if (v > bc) { bc = v; bn = k; }
    if (bc >= 3) out[tune] = bn;   // 少于 3 例的词牌不可信
  }
  return out;
})();

/** 全宋词基准：同作者在汉典全宋词里的原词（纯汉字文本），给候选切分打分用。
 *  序混进正文会稀释相似度、切丢半首会让相似度暴跌，Jaccard 一比就分出优劣。 */
const REFS = (() => {
  const out = {};
  for (const key of ['zdic', 'songci']) {
    for (const it of readPool(DATA, key)) {
      if (!it.author) continue;
      (out[it.author] = out[it.author] || []).push((it.lines || []).join('').replace(/[^\u4e00-\u9fff]/g, ''));
    }
  }
  return out;
})();
const grams = s => { const set = new Set(); for (let i = 0; i + 6 <= s.length; i++) set.add(s.slice(i, i + 6)); return set; };
const jaccard = (a, b) => { const A = grams(a), B = grams(b); if (!A.size || !B.size) return 0; let n = 0; for (const g of A) if (B.has(g)) n++; return n / (A.size + B.size - n); };
const refScore = (author, text) => {
  const rs = REFS[author];
  if (!rs || text.length < 12) return 0;
  let best = 0;
  for (const r of rs) {
    if (r.length < text.length * 0.35 || r.length > text.length * 2.2) continue;
    const s = jaccard(text, r);
    if (s > best) best = s;
  }
  return best;
};

/** 收集所有能拼成合法片序的候选切分（含兜底切分），按词部分与全宋词基准的相似度择优 */
function chooseSplit(body, tuneKey, author) {
  const cands = [];
  const info = SIGS[tuneKey];
  if (info && !body.some(p => p.includes('□'))) {
    const n = STANZA_N[tuneKey];
    for (let s = 0; s < body.length; s++) {
      const texts = tryStanzas(body.slice(s), info);
      if (texts && (n === undefined || texts.length === n)) {
        cands.push({ s, note: body.slice(0, s).join(''), rest: texts });
      }
    }
  }
  // 兜底：与旧版完全一致的短题记启发式，也作为候选参与打分
  const rest = [...body];
  let fnote = '';
  if (rest.length >= 2 && rest[0].length <= 30 && !/[，。？！、]$/.test(rest[0])) { fnote = rest.shift(); }
  else if (rest.length >= 3 && rest[0].length <= 20 && !/[，。].*[，。]/.test(rest[0])) { fnote = rest.shift(); }
  cands.push({ s: body.length, note: fnote, rest });
  let best = null;
  for (const c of cands) {
    c.score = refScore(author, c.rest.join(''));
    if (!best || c.score > best.score || (c.score === best.score && c.s < best.s)) best = c;
  }
  return best;
}

/** 词牌头：无标点，且按全角空格拆后某一段命中词牌集（东山词是「题名　调名」次序） */
function tuneHeadOf(p) {
  if (/[，。；：？！]/.test(p)) return null;
  const parts = p.split('\u3000').map(s => s.trim()).filter(Boolean);
  const bare = s => s.replace(/[（(].*$/, '').replace(/【[^】]*】/g, '').trim();
  if (/^(又|同前|前调)/.test(bare(parts[0]))) return { tune: bare(parts[0]) };
  if (TUNES_ALL.has(bare(parts[0]))) return { tune: bare(parts[0]) };
  if (parts.length >= 2 && TUNES_ALL.has(bare(parts[1]))) return { tune: bare(parts[1]) };
  return null;
}

function parseDiancangBook(dir, collection, author, dynasty = '宋') {
  const d = path.join(SRC, dir);
  const chapters = JSON.parse(fs.readFileSync(path.join(d, 'chapters.json'), 'utf8'));
  let n = 0;
  for (const ch of chapters) {
    const file = path.join(d, `${ch.id}.html`);
    if (!fs.existsSync(file)) continue;
    const ps = paragraphsOf(fs.readFileSync(file, 'utf8'), 'diancang').map(x => x.text);
    let prevTitle = '', prevTune = '', cur = null;
    const flushBlock = () => {
      if (!cur || !cur.body.length) { cur = null; return; }
      // 块开头连续的无标点短段是副题（题序碎片都带标点，不会被误收）
      const subs = [];
      let i = 0;
      while (i < cur.body.length && !/[，。；：？！]/.test(cur.body[i]) && cur.body[i].length <= 12) subs.push(cur.body[i++]);
      const body = cur.body.slice(i);
      const t = titleOf([cur.raw, ...subs], prevTitle);
      const isRepeat = /^(又|同前|前调)/.test(cur.tune);
      const tuneKey = TUNE_ALIAS[isRepeat ? prevTune : cur.tune] || (isRepeat ? prevTune : cur.tune);
      let note = '', stanzas;
      const hit = chooseSplit(body, tuneKey, author);
      note = hit.note;
      stanzas = hit.rest.flatMap(toStanzas);
      add({ title: t, author, dynasty, collection, stanzas, note });
      if (!isRepeat) { prevTitle = t; prevTune = cur.tune; }
      n++; cur = null;
    };
    for (const p of ps) {
      if (/^【[^】]{1,10}】/.test(p)) continue;                     // 「【赵长卿】惜香乐府」这类书内页眉
      const head = tuneHeadOf(p);
      if (head) { flushBlock(); cur = { tune: head.tune, raw: p, body: [] }; continue; }
      if (cur) cur.body.push(p);
      // 词牌头之前的散段（目录残片等）丢弃
    }
    flushBlock();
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
const existing = readPool(DATA, KEY);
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

// 复核通道：把生成结果倒出来逐条比对，不写池
if (process.argv.includes('--dump')) {
  fs.writeFileSync('analysis/ciji-additions-new.json', JSON.stringify(dedup, null, 1), 'utf8');
  console.log('已导出 analysis/ciji-additions-new.json');
  process.exit(0);
}

// 统计
const byBook = {};
for (const it of dedup) byBook[it.collection] = (byBook[it.collection] || 0) + 1;
console.log('新增书目：', NEW_BOOKS.map(b => `${b} ${byBook[b]}`).join('、'));

if (DRY) {
  for (const b of NEW_BOOKS) {
    const list = dedup.filter(x => x.collection === b);
    const st = {};
    for (const it of list) { const n = it.stanzas ? it.stanzas.length : 1; st[n] = (st[n] || 0) + 1; }
    console.log(`\n【${b}】${list.length} 首，片数分布 ${JSON.stringify(st)}`);
    const au = {};
    for (const it of list) au[it.author] = (au[it.author] || 0) + 1;
    console.log(`  作者 ${Object.entries(au).map(([k, v]) => `${k}${v}`).join(' ')}`);
    for (const it of list.slice(0, 3)) {
      console.log(`  ${it.author}《${it.title}》[] ${it.lines.join('').slice(0, 50)}`);
    }
    const odd = list.filter(it => /首|卷|序|集$/.test(it.title) || it.title.length > 14).slice(0, 3);
    for (const it of odd) console.log(`   ? ${it.author}《${it.title}》`);
  }
  process.exit(0);
}

/* ---------- 并入池（先写后删，绕开 safe-delete shim 的延迟回收；
 * lib 的 writePoolPack 是先 unlink 全部旧片再写新片，ciji 池 100+ 片规模会把新片一起吞掉） ---------- */
const index = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const groups = packPool(dedup, 200);
const newNames = new Set();
for (const g of groups) {
  g.dir = KEY;
  newNames.add(g.name + '.ndjson');
  fs.writeFileSync(path.join(DATA, KEY, g.name + '.ndjson'),
    g.items.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
}
let removedShards = 0;
for (const f of fs.readdirSync(path.join(DATA, KEY))) {
  if (f.endsWith('.ndjson') && !newNames.has(f)) { fs.unlinkSync(path.join(DATA, KEY, f)); removedShards++; }
}
console.log(`写入 ${groups.length} 片，清理孤儿 ${removedShards} 片、${dedup.length} 首`);
// index 同步（与 applyPool 同口径）
const meta = index.pools.find(p => p.key === KEY);
if (!meta) throw new Error('index.json 里没有池 ' + KEY);
meta.count = dedup.length;
meta.shards = groups.map(g => `${KEY}/${g.name}.ndjson`);
meta.shardCounts = Object.fromEntries(groups.map(g => [`${KEY}/${g.name}.ndjson`, g.items.length]));
meta.collections = {};
for (const it of dedup) if (it.collection) meta.collections[it.collection] = (meta.collections[it.collection] || 0) + 1;
meta.collectionShards = mapCollectionShards(groups, KEY);
console.log('index.total =', finalizeIndex(index, DATA));


