// 拆分附属文字：把误入 lines 的「序 / 注释 / 译文 / 赏析」从正文里剥出来。
//   node scripts/split-meta.mjs            出候选差异表（只读）
//   node scripts/split-meta.mjs --apply    按 analysis/meta-split-candidates.tsv 动手改数据
//
// 只在 --apply 时写文件：正文 ndjson 就地收窄 lines / 补 preface，
// 附属文字落到 data/meta/<pool>/<同分片名>.ndjson（稀疏，只存有内容的 id）。
import fs from 'fs';
import path from 'path';

const ROOT = path.join('extension', 'data');
const REPORT_TSV = path.join('analysis', 'meta-split-candidates.tsv');
const REPORT_MD = path.join('analysis', 'meta-split-report.md');

const strip = s => s.replace(/[，。、；：！？“…‘’「」『』（）()《》〈〉【】·—\s0-9a-zA-Z]/g, '');

// ── 判据 ────────────────────────────────────────────────
// 行首编号：1《迈陂塘》： / 1 莲根： / （一） / ②
const NUM_HEAD = /^[（(【]?\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[】\]）)．.、:：]/;
// 行首小标题：【注释】—只有内含 注/释/赏/译/析/评/解/背景 才算附属文字；【梁州】这类是曲牌结构标记，属正文
const BRACKET_HEAD = /^【([^】]{1,8})】/;
const BRACKET_ANNO = /^(注|释|赏|译|析|评|解|背景|题解|简析|鉴赏|译文|注释|赏析)/;
const KW_HEAD = /^(注释|注解|译注|译文|翻译|赏析|鉴赏|评析|简析|题解|创作背景|写作背景)[：:]/;
// 出处校记：（此诗见《永乐大典》… / 案此诗载《全唐文》…
const SOURCE_HEAD = /^[（(]*\s*(此诗|此词|此首|此篇|此作|案此|按此|前引|又此|此诗又|以上)/;
const SOURCE_IN = /(见|载|据)《[^》]{2,20}》/;
// 赏析话语：出现这些词的行基本是讲解文，不是诗词
const ESSAY_WORD = /(这是一首|这首词|这首诗|此词|此诗|本词|本诗|全词|全诗|上片|下片|过片|起句|结句|作者认为|词人认为|借景抒情|托物言志|以景结情)/;
// 序的典型开头：年号纪年 / 干支 / 小序标记
const PREF_HEAD = /^((泰和|元祐|元丰|绍圣|元符|崇宁|大观|政和|重和|宣和|靖康|建炎|绍兴|隆兴|乾道|淳熙|绍熙|庆元|嘉泰|开禧|嘉定|宝庆|绍定|端平|嘉熙|淳祐|宝祐|开庆|景定|咸淳|德祐|祥兴|至元|元贞|大德|至大|皇庆|延祐|至治|泰定|天历|至顺|洪武|永乐|宣德|正统|景泰|天顺|成化|弘治|正德|嘉靖|隆庆|万历|天启|崇祯)[一二三四五六七八九十〇元]{0,4}年)|^(序|并序|小序|自序|序曰|有序|题记)|^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]年/;

const isProse = l => strip(l).length >= 12 && /[。！？]”$|[。！？]$/.test(l);
const isVerse = l => { const n = strip(l).length; return n >= 1 && n <= 9; };
const verseShare = ls => ls.filter(isVerse).length / Math.max(1, ls.length);

function kindOf(tailText) {
  const first = (tailText.split('\n')[0] || '').trim();
  if (/^[（(]/.test(first) && SOURCE_IN.test(first)) return 'source';
  if (/^(案|按|前引)/.test(first)) return 'source';
  const hasNote = /注释|注解|〔\d+〕|【注】/.test(tailText) || tailText.split('\n').filter(l => NUM_HEAD.test(l)).length >= 3;
  const hasTr = /译文|翻译|逐句/.test(tailText);
  const hasApp = ESSAY_WORD.test(tailText) || /赏析|鉴赏|评析|简析/.test(tailText);
  const k = [hasTr && 'translation', hasNote && 'notes', hasApp && 'appreciation'].filter(Boolean);
  return k.length > 1 ? 'mixed' : (k[0] || 'appreciation');
}

/** 整条其实是文章（札子、状、序跋之类），不该当诗词，也不该拆 */
const DOC_TITLE = /(札子|状|表|奏|议|书|启|疏|策|铭|碑|记|序|跋|赋|赞|颂|箴|檄|牒|诰|制|诏|帖子|词头)/;
// 标题直接就是公文/序跋体裁的，整条当文章，不参与拆分
const DOC_DOC_TITLE = /(札子|状|奏议|奏状|表状|启|疏|策问|碑铭|神道碑|墓志铭|行状|序跋|书后|题跋)$/;
const DOC_PHRASE = /(謹録奏聞|谨录奏闻|伏候|伏𠉀|伏望|右臣|谨具申|准吏房|准.{0,8}送到|奉圣旨|勘会|勘㑹|伏乞|具状申)/;
function isEssay(lines, title = '') {
  if (lines.length < 3) return false;
  const prose = lines.filter(l => strip(l).length >= 10 && /[。！？]$/.test(l)).length;
  const text = lines.join('');
  const vs = verseShare(lines);
  if (DOC_PHRASE.test(text)) return true;                     // 公文套语，必是文章
  if (DOC_DOC_TITLE.test(title)) return true;                 // 标题就是公文/序跋体裁
  if (prose / lines.length > 0.5 && vs < 0.25) return true;
  if (DOC_TITLE.test(title) && vs < 0.5 && prose / lines.length > 0.35) return true;
  return false;
}

// 找出正文与附属文字的分界
function locate(lines) {
  if (!lines || lines.length < 3) return null;
  const total = lines.join('').length;
  const verseTotal = verseShare(lines);
  if (verseTotal < 0.25) return null;                    // 整首没几句诗，多半是文章

  // 1) 序：从第 0 行起的连续散文段。序尾常用「云/也/矣/焉/耳」收束，或干脆没有标点
  if (PREF_HEAD.test(lines[0].trim())) {
    const tail = i => { const s = lines.slice(i); return verseShare(s); };
    for (let i = Math.min(lines.length - 3, lines.length - 1); i >= 3; i--) {
      const endWord = /[云也矣焉耳乎哉]$/.test(lines[i - 1].trim()) || !/[，。；：！？、]$/.test(lines[i - 1].trim());
      if (!endWord) continue;
      if (lines.length - i < 3) continue;
      if (tail(i) < 0.8) continue;
      return { preface: lines.slice(0, i), prefaceEnd: i };
    }
  }
  // 2) 尾部的注释/译文/赏析/出处校记
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i].trim();
    const n = strip(l).length;
    const br = l.match(BRACKET_HEAD);
    const sourceTail = ((/^[（(]/.test(l) && SOURCE_IN.test(l)) || /^(案|按|前引)/.test(l)) && i >= lines.length * 0.4;
    const numbered = NUM_HEAD.test(l) && /[：:]/.test(l) &&
      lines.slice(i, i + 3).filter(x => NUM_HEAD.test(x.trim())).length >= 2;
    const strong =
      (br && BRACKET_ANNO.test(br[1])) ||
      KW_HEAD.test(l) ||
      sourceTail ||
      numbered ||
      (n >= 12 && /[。！？]$/.test(l) && ESSAY_WORD.test(l));
    if (!strong) continue;
    const tail = lines.slice(i);
    const tailLen = tail.join('').length;
    if (tailLen < 30) continue;
    const proseShare = tail.filter(isProse).length / tail.length;
    if (proseShare < 0.45) continue;                // 尾巴必须确实是散文体
    if (tailLen / total > 0.95) continue;           // 整条都像附属文字，不硬拆
    return { cut: i, tail };
  }
  return null;
}

function walkFiles(pool) {
  const out = [];
  const base = path.join(ROOT, pool);
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else if (e.name.endsWith('.ndjson')) out.push(fp);
    }
  };
  walk(base);
  return out;
}

const pools = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(d => d.isDirectory() && d.name !== 'meta').map(d => d.name);

const rows = [];
const essays = [];
// 已列入黑名单（数据待修、随机跳过）的条目不再进候选
const blocked = new Set((() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'blocklist.json'), 'utf8')).items.map(x => x.id); } catch { return []; }
})());
for (const pool of pools) {
  for (const fp of walkFiles(pool)) {
    const rel = path.relative(ROOT, fp).split(path.sep).join('/');
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const lines = o.lines || [];
      if (blocked.has(o.id)) continue;
      if (isEssay(lines, o.title || '')) { essays.push({ pool, collection: o.collection || '', id: o.id, title: o.title || '', chars: lines.join('').length }); continue; }
      const hit = locate(lines);
      if (!hit) continue;
      // 序与尾巴可能同时存在：先摘序，再在剩下的正文里找尾巴
      let prefaceEnd = hit.preface ? hit.prefaceEnd : null;
      let rest = prefaceEnd !== null ? lines.slice(prefaceEnd) : lines;
      let tail = hit.preface ? [] : (hit.tail || []);
      if (prefaceEnd !== null) {
        const second = locate(rest);
        if (second && second.tail) tail = second.tail;
      }
      const finalTail = tail;
      const finalHead = rest.slice(0, rest.length - finalTail.length);
      const tailText = finalTail.join('\n');
      const kind = finalTail.length ? kindOf(tailText) : (prefaceEnd !== null ? 'preface-only' : 'unknown');
      rows.push({
        pool, collection: o.collection || '', id: o.id, title: o.title || '',
        kind, file: rel,
        prefaceLines: hit.preface ? hit.preface.length : 0,
        prefaceChars: hit.preface ? hit.preface.join('').length : 0,
        cut: finalTail.length ? finalHead.length : '',
        headLines: finalHead.length, headChars: finalHead.join('').length,
        tailChars: tailText.length, tailFirst: (finalTail[0] || '').slice(0, 40),
        ctxBefore: finalHead.slice(-2).join('／').slice(0, 30),
        ctxAfter: finalTail.slice(0, 2).join('／').slice(0, 30),
        lines: o.lines,
        prefaceEnd,
        tailFrom: finalTail.length ? finalHead.length : null,
      });
    }
  }
}

if (!process.argv.includes('--apply')) {
  fs.mkdirSync('analysis', { recursive: true });
  const cols = ['pool', 'collection', 'id', 'title', 'kind', 'file', 'prefaceLines', 'prefaceChars', 'cut', 'headLines', 'headChars', 'tailChars', 'ctxBefore', 'ctxAfter'];
  fs.writeFileSync(REPORT_TSV, [cols.join('\t'), ...rows.map(r => cols.map(c => String(r[c]).replace(/\t/g, ' ')).join('\t'))].join('\n'), 'utf8');
  fs.writeFileSync(path.join('analysis', 'meta-split-candidates.json'), JSON.stringify(rows, null, 0), 'utf8');

  const byColl = new Map();
  for (const r of rows) {
    const k = r.pool + '/' + (r.collection || '（无）');
    if (!byColl.has(k)) byColl.set(k, []);
    byColl.get(k).push(r);
  }
  const md = ['# 附属文字拆分候选', '', `共 ${rows.length} 首，涉及 ${byColl.size} 个集子。完整清单见 \`meta-split-candidates.tsv\`。`, ''];
  for (const [k, list] of [...byColl].sort((a, b) => b[1].length - a[1].length)) {
    md.push(`## ${k}（${list.length} 首）`, '');
    for (const r of list.slice(0, 12)) {
      md.push(`- \`${r.id}\` **${r.title}** — ${r.kind}，正文 ${r.headChars} 字` +
        (r.prefaceChars ? `，序 ${r.prefaceChars} 字` : '') +
        (r.tailChars ? `，附属 ${r.tailChars} 字` : '') +
        (r.ctxBefore ? `\n  - 切在：…${r.ctxBefore} **‖** ${r.ctxAfter}…` : ''));
    }
    if (list.length > 12) md.push(`- …其余 ${list.length - 12} 首见 TSV`);
    md.push('');
  }
  fs.writeFileSync(REPORT_MD, md.join('\n'), 'utf8');
  fs.writeFileSync(path.join('analysis', 'meta-split-essays.tsv'),
    ['pool\tcollection\tid\ttitle\tchars', ...essays.map(e => [e.pool, e.collection, e.id, e.title, e.chars].join('\t'))].join('\n'), 'utf8');
  const sum = {};
  for (const r of rows) sum[r.kind] = (sum[r.kind] || 0) + 1;
  console.log(`候选 ${rows.length} 首`, JSON.stringify(sum), `另文章体 ${essays.length} 条`);
  for (const [k, list] of [...byColl].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) {
    console.log(`${list.length}\t${k}`);
  }
}

if (process.argv.includes('--apply')) {
  const reviewPath = path.join('analysis', 'meta-review.json');
  const review = JSON.parse(fs.readFileSync(reviewPath, 'utf8'));
  const marks = review.marks || {};
  const byId = new Map(rows.map(r => [r.id, r]));

  const touched = new Map();   // 分片文件 → 该文件的新行数组
  const metaOut = new Map();   // meta 分片文件 → [条目]
  let nPre = 0, nAnn = 0, nSrc = 0, nSkip = 0, charsOut = 0;

  for (const [id, m] of Object.entries(marks)) {
    const r = byId.get(id);
    if (!r) { nSkip++; continue; }
    const src = path.join(ROOT, r.file);
    if (!touched.has(src)) {
      touched.set(src, fs.readFileSync(src, 'utf8').split('\n').filter(l => l.trim()));
    }
    const linesOut = touched.get(src);
    const idx = linesOut.findIndex(l => l.includes(id) && (() => { try { return JSON.parse(l).id === id; } catch { return false; } })());
    if (idx < 0) { nSkip++; continue; }
    const o = JSON.parse(linesOut[idx]);
    const body = [], pre = [], ann = [], cn = [];
    o.lines.forEach((l, i) => {
      const k = m[i] || 'body';
      if (k === 'pre') pre.push(l);
      else if (k === 'ann') ann.push(l);
      else if (k === 'src') cn.push(l);
      else body.push(l);
    });
    if (!body.length) { console.warn('正文为空，跳过', id, o.title); nSkip++; continue; }
    const before = o.lines.join('').length;
    o.lines = body;
    if (pre.length) { o.preface = pre.join(''); nPre++; }
    charsOut += before - body.join('').length;
    linesOut[idx] = JSON.stringify(o);

    if (ann.length || cn.length) {
      const metaRel = path.join('meta', r.file);
      if (!metaOut.has(metaRel)) metaOut.set(metaRel, []);
      const entry = { id };
      if (ann.length) { entry.appreciation = ann.join(''); nAnn++; }
      if (cn.length) { entry.notes = cn.join(''); nSrc++; }
      metaOut.get(metaRel).push(entry);
    }
  }

  for (const [src, lines] of touched) {
    fs.writeFileSync(src, lines.join('\n') + '\n', 'utf8');
  }
  const metaFiles = {};
  for (const [rel, list] of metaOut) {
    const full = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, list.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    metaFiles[rel.split(path.sep).slice(1).join('/')] = list.length;
  }
  fs.mkdirSync(path.join(ROOT, 'meta'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'meta', 'index.json'), JSON.stringify({
    version: 1,
    builtAt: new Date().toISOString(),
    note: '正文之外的附属文字：appreciation 赏析 / notes 注释、校记。按 pool/分片 对齐正文文件，按 id 命中。',
    shards: metaFiles,
    total: Object.values(metaFiles).reduce((a, b) => a + b, 0),
  }, null, 2), 'utf8');

  console.log(`改写 ${touched.size} 个分片：序 ${nPre} 条，赏析 ${nAnn} 条，校记 ${nSrc} 条，meta ${metaOut.size} 个文件；正文共瘦身 ${charsOut} 字；跳过 ${nSkip}`);
}
