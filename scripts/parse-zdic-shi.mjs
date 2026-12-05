import fs from 'node:fs';
import path from 'node:path';

const RAW = 'sources/zdic-shi/raw';
const OUT = 'sources/zdic-shi';
const ONLY = process.argv.find(a => a.startsWith('--book='))?.split('=')[1];

const CAT = JSON.parse(fs.readFileSync(path.join(OUT, 'catalog.json'), 'utf8'));

const strip = (s) => s
  .replace(/<br\s*\/?>/g, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

function bodyText(html) {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')          // 注释里有整行横线，会混进正文
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const m = cleaned.match(/<div class="article-body[^"]*"[^>]*>([\s\S]*?)<div class="(?:share-bottom|pagenav|subscribe|footer-ad)/);
  if (!m) return '';
  return strip(m[1])
    .split('\n')
    .filter(l => !/^\s*(var|let|const|function|\$|if\s*\(|for\s*\(|return\b|url:|error:|enews:|bookid:)/.test(l))
    .filter(l => !/[{}]|=>|\.html\(|\.ajax\(|console\./.test(l))
    .filter(l => !/^\s*(\/\/|替换成|var newText)/.test(l))
    .join('\n');
}

/** 去掉校勘/出处括注（《类聚》作某、○《文苑英华》…）与方头括号注、整段分隔线 */
function dropAnnot(s) {
  return s
    .replace(/[（(][^（）()]{0,400}?[）)]/g, '')
    .replace(/[（(][^（）()]*$/, '')     // 页面本身缺「）」的残注，直接砍到段尾
    .replace(/〖[\s\S]{0,2000}?〗/g, '')
    .replace(/[-—_─═]{4,}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const RE_VOL_HEAD = /^卷[之一二三四五六七八九十百千零〇\d]+$/;
const RE_NOTE = /^(编校|校对|校注|校释|原注|按|案|注|笺注|题解|集注|评|校勘)[：:]/;
const RE_CITE = /^(《[^》]{1,30}》[曰云：:]|[《【].{1,30}[】》]\s*(曰|云|书|志|传)[：:]).*$/;
const RE_FRONT = /^(编校说明|编校|前言|序言|自序|目录|附录|凡例|后记|作者小传|小传)$/;
const PUNCT = /[，。；！？：、]/u;
const TAIL = /[歌行辞詞銘铭诗詩吟篇操怨谣謠曲樂乐赋賦引颂頌赞贊章首令弄咏詠叹嘆調词詞序引]/u;

const isNote = (t) => RE_NOTE.test(t) || RE_CITE.test(t) || /^[（(].{0,40}[）)]$/.test(t) || RE_FRONT.test(t);

const cleanTitle = (t) => t.replace(/^.*【/, '').replace(/^[\s!！?？■○●◎◆◇△▲☆★【]+/, '').replace(/[】]+$/, '').trim();
const RE_ORDINAL = /^(?:其)?(?:[一二三四五六七八九十百零〇]+|\d+)$/;
const RE_CATEGORY = /^(乐府|郊庙|燕射|鼓吹|横吹|相和|清商|舞曲|琴曲|杂曲|近代曲|杂歌谣|新乐府|雅乐|俗乐)$/;

/** 段首可能是「题名+正文」粘连（如「击壤歌日出而作，日入而息」），在无标点前缀里找最后一个题名尾字 */
function splitSeg(seg) {
  const p = seg.search(PUNCT);
  if (p < 0) return seg.length <= 14 ? { title: seg, rest: '' } : { title: '', rest: seg };
  const pre = seg.slice(0, p);
  let cut = -1;
  for (let i = Math.min(pre.length - 1, 11); i >= 2; i--) {
    if (TAIL.test(pre[i])) { cut = i + 1; break; }
  }
  if (cut < 2 || cut > 12 || seg.length - cut < 4) return { title: '', rest: seg };
  const rest = seg.slice(cut);
  // 「相悲一长叹，薄命与君同。」这类整句诗，末字（叹/谣/章/辞/诗…）恰好落在 TAIL 表里，
  // cut 会正好停在第一个标点前，rest 以句读开头。照切会把一首诗劈成两条：
  // 前半留在上一首、后半把诗句当题名、正文以「，」起头（shiji 全批切首错误的根因）。
  // 另：题名之后、第一个标点之前至少还剩 4 字，才可能是「题名+正文」粘连
  // （「击壤歌日出而作」余 4 字是正文，「相悲一长叹」余 0 字是整句诗）。
  if (/^[，。；！？：、]/.test(rest)) return { title: '', rest: seg };
  if (pre.length - cut < 4) return { title: '', rest: seg };
  return { title: pre.slice(0, cut), rest };
}

const tailText = (s) => s.replace(/[，。；！？：、]+$/, '');

/** 从 seg 里提取 ☆ 后标出的作者名（逯钦立《先秦汉魏晋南北朝诗》体例：☆名〈小传〉【题】）
 *  返回 '' 表示不是作者行。取到 〈 / 【 / 。/ 全角空格 / 段尾为止，兼容异体字与生僻字。 */
const AUTHOR_FIX = {
  '谢眺': '谢朓',
  '许瑶之拟自君之出矣': '许瑶之',
  '左延年黄初中': '左延年',
  '朱异字季文': '朱异',
};
function extractAuthor(seg) {
  const i = seg.indexOf('☆');
  if (i < 0) return '';
  const rest = seg.slice(i + 1);
  const m = rest.match(/^([^〈【。\u3000]{1,12})/);
  if (!m) return '';
  const name = m[1].replace(/〖[\s\S]*$/, '').replace(/[。\s]+$/, '').trim();
  return AUTHOR_FIX[name] || name;
}
/** 从卷页 <h1>「梁诗卷一」提取朝代前缀，用于把总集按卷细化断代；非总集卷返回 ''。
 *  南朝宋齐梁陈在库内「宋」已被赵宋占用，统一加「南朝」前缀以免混淆；北朝三代本身无歧义。 */
const VOL_DYNASTY_FIX = { 宋: '南朝宋', 齐: '南朝齐', 梁: '南朝梁', 陈: '南朝陈' };
function extractVolDynasty(html) {
  const m = html.match(/<h1[^>]*>([\s\S]{0,80}?)<\/h1>/);
  if (!m) return '';
  const txt = m[1].replace(/<[^>]+>/g, '').trim();
  const d = txt.match(/^(先秦|汉|魏|晋|宋|齐|梁|陈|北魏|北齐|北周|隋)诗卷/);
  if (!d) return '';
  return VOL_DYNASTY_FIX[d[1]] || d[1];
}

/** 整卷不是诗词、但版式与正文相同的附录页：按诗题/诗句解析会产出成批假诗。
 *  1115《王右丞集笺注》的附录二「诗评五十二则」、附录三「画录一百十九则」、
 *  附录四「右丞年谱」都是汇编/年表而非作品，整卷跳过；
 *  已落库的记录由 scripts/fix-1115-appendix.mjs 清除。 */
const SKIP_VOL = {
  1115: new Set(['32972', '32973', '32974']),
};

function parseBook(book) {
  const poems = [];
  let cur = null;
  let currentAuthor = '';   // 当前作者：☆ 行之后的所有诗继承，直到下一个 ☆
  let currentDynasty = '';  // 当前卷朝代：总集按卷断代（先秦／汉／魏／晋／宋／齐／梁／陈／北魏／北齐／北周／隋）
  const flush = () => { if (cur) { if (cur.lines.length) poems.push(cur); cur = null; } };
  let inUnpunct = false;   // 《题名》体例：正文逐句单行且常不带标点（目前只有「诗（历代诸家）」是这种版式）
  const BM_BOOK = book.id === '1215';
  // 古籍附的英文意译（如《古谣谚》每首后的英文说明）不是正文，挪进注/赏析
  const addBody = (t) => {
    if (!cur || !t) return;
    const en = (t.match(/[A-Za-z]/g) || []).length;
    const zh = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (en >= 8 && en > zh * 2) {
      cur.preface = (cur.preface ? cur.preface + ' ' : '') + t;
      return;
    }
    cur.lines.push(t);
  };
  const start = (title, vol, note = '') => {
    flush();
    cur = { title: cleanTitle(title), titleNote: note, lines: [], preface: '', vol, book: book.title, author: currentAuthor, dynasty: currentDynasty };
  };

  for (const vol of book.vols) {
    if (SKIP_VOL[book.id]?.has(String(vol))) continue;
    const f = path.join(RAW, `${book.id}-${vol}.html`);
    if (!fs.existsSync(f)) continue;
    inUnpunct = false;
    // 每卷重置作者：古籍体例中作者作品跨页会重复标 ☆，而无 ☆ 的卷
    // 首行必为【杂歌谣辞】【乐府古辞】等体裁分类标题，其诗属无名氏，不应继承上一作者。
    currentAuthor = '';
    const html = fs.readFileSync(f, 'utf8');
    // 总集按卷断代：卷页 <h1>「梁诗卷一」的朝代前缀即该卷作品的朝代
    currentDynasty = extractVolDynasty(html);
    let text = bodyText(html);
    // 括号校注、方头括号注常被换行/全角空格切成两半，必须在切段前整块清掉
    text = text
      .replace(/[（(][^（）()]{0,400}?[）)]/g, '')
      .replace(/〖[\s\S]{0,4000}?〗/g, '');
    // 《诗（历代诸家）》：作者不标 ☆，而是写在卷首——「唐寅　　唐寅，字伯虎…」小传行，
    // 或「論詩三十首　金　元好問」这类题+朝代+作者行。其余卷首姓名无法与题名区分，不猜。
    if (BM_BOOK) {
      text = text.replace(/^[\s\u3000]+/, '');
      const bio = text.match(/^([\u4e00-\u9fa5]{2,4})\u3000\u3000\1[，,．.：:][^\n]*(?:\n|$)/);
      const mix = text.match(/^(.{1,30}?)[ \t\u3000]+(先秦|汉|魏|晋|宋|齐|梁|陈|北魏|北齐|北周|隋|唐|五代|金|元|明|清)[ \t\u3000]+([\u4e00-\u9fa5]{2,4})\s*(?:\n|$)/);
      if (bio) {
        currentAuthor = AUTHOR_FIX[bio[1]] || bio[1];
        text = text.slice(bio[0].length);
      } else if (mix) {
        currentAuthor = AUTHOR_FIX[mix[3]] || mix[3];
        currentDynasty = currentDynasty || (VOL_DYNASTY_FIX[mix[2]] || mix[2]);
        // 题名留在正文里，只削掉「朝代 作者」
        text = mix[1] + '\n' + text.slice(mix[0].length);
      }
    }
    for (const rawLine of text.split('\n')) {
      const line = rawLine.replace(/[ \t\u3000]+$/g, '').trim();
      if (!line) continue;

      const segs = line.split(/\u3000\u3000/).map(s => s.trim()).filter(Boolean);
      for (let si = 0; si < segs.length; si++) {
        const rawSeg0 = segs[si];
        // ☆ 作者行：记下当前作者，后续诗作沿用，直到下一个 ☆
        const au = extractAuthor(rawSeg0);
        if (au) currentAuthor = au;
        // 分类词 + 作者名（仙道☆桓法【初入山作诗】/鬼神【鸟妖诗】）只是题名前缀
        let rawSeg = rawSeg0.replace(/^(?:◎|○|●|■|□|△|▲|\s)*(?:仙道|鬼神|乐府|郊庙|燕射|鼓吹|横吹|相和|清商|舞曲|琴曲|杂曲|近代曲|杂歌谣|新乐府|雅乐|俗乐)[^【]{0,14}【/, '【');
        const bpos = rawSeg.indexOf('【');
        const star = rawSeg.lastIndexOf('☆', bpos);
        if (bpos > 0 && star >= 0) rawSeg = rawSeg.slice(bpos);
        if (RE_VOL_HEAD.test(rawSeg)) continue;
        // 作者行（☆沈约〈小传〉）不是题目
        if (/^[☆★]/.test(rawSeg)) continue;
        // 独占一行的作者名（孔融），下一段是《题名》
        if (BM_BOOK && /^[\u4e00-\u9fa5]{2,4}$/.test(rawSeg) && segs[si + 1] && /^《/.test(segs[si + 1])) { inUnpunct = false; continue; }

        // 《题名》：诗（历代诸家）等用书名号独占一行，正文逐句单行且不带标点
        const bm = BM_BOOK ? rawSeg.match(/^《([^》]{1,28})》\s*([\s\S]*)$/) : null;
        if (bm) {
          start(bm[1], vol, '');
          inUnpunct = true;
          const rest = dropAnnot(bm[2]);
          if (rest) addBody(rest);
          continue;
        }

        // 方括号题名是可靠的条目边界（逯钦立《先秦汉魏晋南北朝诗》等用这个体例）
        const br = rawSeg.match(/^【([^】]{1,30})】?\s*([\s\S]*)$/);
        if (br) {
          inUnpunct = false;
          const t = cleanTitle(dropAnnot(br[1]));
          const rest = dropAnnot(br[2]);
          if (RE_CATEGORY.test(t)) continue;
          if (/^(同前|同上|又|又一首|其一|其二|其三|其四|其五)$/.test(t)) {
            const prev = cur && cur.title ? cur.title : poems[poems.length - 1]?.title || book.title;
            start(prev, vol, t === '同前' || t === '同上' ? '' : t);
          } else {
            start(t, vol, '');
          }
          if (rest) addBody(rest);
          continue;
        }

        const seg = dropAnnot(rawSeg);
        if (!seg) continue;
        if (isNote(seg)) { if (cur && !cur.lines.length) cur.preface += seg + ' '; continue; }

        // 《题名》之后的无标点短句一律是正文，不再猜题名
        if (BM_BOOK && inUnpunct && cur) { addBody(seg); continue; }

        // 组诗序号「其一」「其二」另起一条
        const sub = seg.match(/^(其[一二三四五六七八九十百]+)[∶:、]?\s*([\s\S]*)$/);
        if (sub && cur) {
          start(cur.title, vol, sub[1]);
          if (sub[2]) addBody(sub[2]);
          continue;
        }

        // 「题名+题注」粘连：如「遣怀自此后诗，在渭村作。」，题注带标点。
        // 不能交给 splitSeg —— 它会把「诗」当题名尾字，切出「遣怀自此后诗」这种错题名，
        // 并把「，在渭村作。」留成正文首行。真题名是「遣怀」，余下进 preface。
        // 只在带句读时触发，避免误伤「自题写真时为翰林学士」这类独立题名行。
        const glued = /[，。；！？：]/.test(seg)
          ? seg.match(/^(.{2,10}?)(自此后|时为|并序|并引|有序|并题|以下|自此)([\s\S]*)$/)
          : null;
        if (glued) {
          start(glued[1], vol, '');
          const tail = (glued[2] + glued[3]).replace(/^[，。；！？：、]+/, '');
          if (tail) cur.preface = (cur.preface ? cur.preface + ' ' : '') + tail;
          continue;
        }

        const { title, rest } = splitSeg(seg);
        if (title && /^[（(]/.test(title)) {
          if (cur) addBody(seg);
          continue;
        }
        if (title && RE_ORDINAL.test(title)) {
          // 纯序号（其一/二十一）：当作上一首的续作，题名沿用上题
          const last = poems[poems.length - 1] || cur;
          const base = last && !RE_ORDINAL.test(last.title) ? last.title : book.title;
          start(base, vol, title);
          if (rest) addBody(rest);
          continue;
        }
        if (title) {
          // 已经累积了正文，说明这一行是上一首的续行：splitSeg 猜出的「题名」几乎
          // 都是把诗句末字（叹/谣/章/辞/诗…）当成题名尾字，照切开就会把一首诗
          // 劈成「前半 + 残句标题」两条。真正的题名行（【】/《》/其一/题注粘连）
          // 都在上面处理过，不会走到这里。
          if (cur && cur.lines.length) { addBody(seg); continue; }
          // 题名带括注，如「送蔡希鲁（一作曾）都尉…」
          const m = title.match(/^([^（(]{1,20})[（(](.{0,40})[）)]\s*$/);
          start(m ? m[1] : title, vol, m ? m[2] : '');
          if (rest) addBody(rest);
        } else if (cur) {
          addBody(rest || seg);
        }
      }
    }
    flush();
  }
  return poems;
}

/* ---------- 《乐府诗集》（1227）：汉典页面自带干净语义标记，按标记走、不猜体例 ----------
   h2 = 乐类/集群标题（漢郊祀歌、琅琊王歌辭 等）；h3 = 诗题，常带（朝代•作者）括注，
   括注有三种形态：朝代•作者 / 朝代·作者 / 仅作者名（郊庙乐章），另有「古辭」=无名氏；
   dl>dd = 郭茂倩解题（→ 序）；p = 正文，组诗一首一段，郊庙乐章为 div.poem 内 <br/> 分行。
   span.zhu 是汉典夹注（正文里的「一解」分解标记等），整体剔除。
   游离在正文外的《某某》曰……解题段落（含（…曰…）括注形）也归入序。 ---------- */
const YF_DYN = ['先秦', '漢', '汉', '魏', '晉', '晋', '宋', '齊', '齐', '梁', '陳', '陈', '北魏', '北齊', '北齐', '北周', '周', '隋', '唐', '五代', '金', '元', '明', '清'];
// 「宋」在乐府里只能是刘宋（赵宋诗不在《乐府诗集》），齐梁陈同南朝，与 VOL_DYNASTY_FIX 口径一致
const YF_DYN_NORM = { 漢: '汉', 晉: '晋', 齊: '南朝齐', 宋: '南朝宋', 梁: '南朝梁', 陳: '南朝陈', 齐: '南朝齐', 陈: '南朝陈', 北齊: '北齐' };
const RE_YF_RIGHT = /右[一二三四五六七八九十百千]+曲/;
const RE_YF解题 = /曰[：:]|》曰|其取諸此/;

function parseYuefu(book) {
  const poems = [];
  let cur = null;
  const flush = () => { if (cur && cur.lines.length) poems.push(cur); cur = null; };
  const addPreface = (t) => { if (cur && t) cur.preface = (cur.preface ? cur.preface + ' ' : '') + t; };
  const addBody = (t) => {
    if (!cur) return;
    // 郊庙乐章的正文按 <br/> 分行、行内空格分句（无标点），拆成子句交给
    // make-shi-ndjson / shi 适配器的标准两句一联管线；标点体各行无空格，不受影响
    for (const line of t.split('\n')) {
      for (const part of line.split(/\s+/)) {
        const seg = dropAnnot(part);
        if (seg) cur.lines.push(seg);
      }
    }
  };
  for (const vol of book.vols) {
    const f = path.join(RAW, `${book.id}-${vol}.html`);
    if (!fs.existsSync(f)) continue;
    let html = fs.readFileSync(f, 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '');
    // span.zhu 夹注可能嵌套（h2 里的朝代注），反复剥到剥不动，残尾巴随 strip 一起清掉
    for (let i = 0; i < 6 && /<span class="zhu">/.test(html); i++) {
      html = html.replace(/<span class="zhu">[\s\S]*?<\/span>/g, '');
    }
    const m = html.match(/<div class="article-body[^"]*"[^>]*>([\s\S]*?)<div class="(?:share-bottom|pagenav|subscribe|footer-ad)/);
    if (!m) continue;
    const tokens = m[1].match(/<h2[\s\S]*?<\/h2>|<h3[\s\S]*?<\/h3>|<dl>[\s\S]*?<\/dl>|<p[\s\S]*?<\/p>/gi) || [];
    for (const tk of tokens) {
      if (/^<h2/i.test(tk)) continue;                       // 乐类/集群标题，不入库
      if (/^<dl/i.test(tk)) { addPreface(strip(tk).trim()); continue; }   // 解题 → 序
      if (/^<h3/i.test(tk)) {                               // 诗题
        flush();
        let t = strip(tk).trim();
        let author = '', dynasty = '';
        const pm = t.match(/^(.{1,30}?)（([^（）()]*)）\s*$/);
        if (pm) {
          t = pm[1].trim();
          const parts = pm[2].split(/[•·]/);
          if (parts.length === 2 && YF_DYN.includes(parts[0])) {
            dynasty = YF_DYN_NORM[parts[0]] || parts[0];
            author = parts[1].trim();
          } else if (YF_DYN.includes(pm[2])) {
            dynasty = YF_DYN_NORM[pm[2]] || pm[2];          // 括注只有朝代，作者无名
          } else {
            author = pm[2];                                 // 仅作者名或「古辭」
          }
        }
        if (!t) continue;
        if (/^同前|^同上/.test(t)) {                        // 同前 = 沿用上一题
          const prev = poems[poems.length - 1] || cur;
          if (prev) t = prev.title;
        }
        cur = { title: t, titleNote: '', lines: [], preface: '', vol, book: book.title, author, dynasty };
        continue;
      }
      // <p>：正文；「──右N曲」集群结尾行丢弃；游离解题 → 序
      const text = strip(tk.replace(/<br\s*\/?>/gi, '\n')).trim();
      if (!text || RE_YF_RIGHT.test(text)) continue;
      if (!cur) continue;                                  // 首个诗题之前的卷首序论，不入任何一首
      if (RE_YF解题.test(text)) {
        addPreface(text.replace(/^（/, '').replace(/）$/, ''));
        continue;
      }
      addBody(text);
    }
    flush();
  }
  return poems;
}

/* ---------- 《婉约词》（1080）：词选本，每首词后附「作者简介」「注释」「评解」「集评」 ---------- */

/** 词牌表：内置词牌断句表 + 已入库词集/全宋词取到的牌名 */
function tuneNames() {
  const set = new Set(Object.keys(JSON.parse(fs.readFileSync('extension/data/tune-patterns.json', 'utf8')).tunes));
  for (const dir of ['extension/data/zdic', 'extension/data/ciji']) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.ndjson')) continue;
      for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
        if (!l) continue;
        const o = JSON.parse(l);
        if (o.title && o.title.length >= 2 && o.title.length <= 8) set.add(o.title.replace(/·.*/, ''));
      }
    }
  }
  for (const t of ['蝴蝶儿', '醉公子', '梦江南', '阳台梦', '惜分飞', '青门引', '采莲子']) set.add(t);
  set.delete('大');
  return [...set];
}

const WY_NOTE = /「(注释|评解|集评|作者简介|简析|赏析|说明|注解|作者|集注)」/;
const WY_NOHEAD = /^(这首|此词|本词|该词|全词|上片|下片|起句|结句|结拍|过片|词人|作者|选自|①|②|③|④|⑤|⑥|⑦|⑧|⑨|⑩|\d+[.、])/;
const WY_COMMENT = /这首|此词|本词|全词|上片|下片|词人|作者简介|评解|集评|赏析|词牌|调寄|：指/;
const WY_PREFACE = /^(辛[亥丑寅卯]|壬[戌亥子丑]|甲[子寅辰午申戌]|乙[丑卯巳未酉亥]|丙[子寅辰午申戌]|丁[丑卯巳未酉亥]|戊[子寅辰午申戌]|己[丑卯巳未酉亥]|庚[子寅辰午申戌])(之|年|冬|春|夏|秋)/;

function parseWanyue(book) {
  const TUNES = tuneNames();
  const lyrics = [];
  const looksPoem = s => {
    if (!s || s.length > 200 || s.length < 8) return false;
    if (WY_NOHEAD.test(s) || WY_COMMENT.test(s)) return false;
    if (s.startsWith('《') || s.startsWith('（') || s.startsWith('(') || s.includes('“') || /》：/.test(s)) return false;
    return (s.match(/[，。；！？]/g) || []).length >= 2;
  };
  const tuneHit = s => {
    let best = null;
    for (const t of TUNES) {
      if (t.length < 2) continue;
      const i = s.indexOf(t);
      if (i >= 0 && i <= 6 && (!best || t.length > best.t.length)) best = { i, t };
    }
    return best;
  };
  for (const vol of book.vols) {
    if (String(vol) === '32382') continue;   // 前言／词论卷，不是作品
    const f = path.join(RAW, `${book.id}-${vol}.html`);
    if (!fs.existsSync(f)) continue;
    const text = bodyText(fs.readFileSync(f, 'utf8'));
    const segs = text.split(/\n/).flatMap(l => l.split(/\u3000\u3000/)).map(s => s.trim()).filter(Boolean);
    let inNote = false;
    let cur = null;
    const flush = () => {
      if (!cur) return;
      const lines = cur.body.split(/(?<=[，。；！？])/u).map(s => s.trim()).filter(Boolean);
      if (lines.length) lyrics.push({ title: cur.title, author: cur.author, titleNote: '', lines, preface: '', vol, book: book.title });
      cur = null;
    };
    for (const seg of segs) {
      let s = seg;
      const nm = s.search(WY_NOTE);
      if (nm >= 0) {
        const pre = s.slice(0, nm).trim();
        if (pre && looksPoem(pre)) {
          const th = tuneHit(pre);
          const head = pre.slice(0, th ? th.i : 0);
          if (th && head.length <= 5) {
            flush();
            cur = { title: th.t, author: head, body: pre.slice(th.i + th.t.length) };
          } else if (cur) {
            cur.body += pre;
          }
        }
        flush();
        inNote = true;
        continue;
      }
      if (WY_PREFACE.test(s)) { flush(); continue; }
      if (inNote) {
        const th = looksPoem(s) ? tuneHit(s) : null;
        if (th && s.slice(0, th.i).length <= 5) {
          flush();
          cur = { title: th.t, author: s.slice(0, th.i), body: s.slice(th.i + th.t.length) };
          inNote = false;
        }
        continue;
      }
      if (looksPoem(s)) {
        const th = tuneHit(s);
        if (th && s.slice(0, th.i).length <= 5) {
          flush();
          cur = { title: th.t, author: s.slice(0, th.i), body: s.slice(th.i + th.t.length) };
          continue;
        }
        if (cur) { cur.body += s; continue; }
        inNote = true;
        continue;
      }
      inNote = true;
    }
    flush();
  }
  return lyrics;
}

const report = [];
for (const book of CAT) {
  if (ONLY && book.id !== ONLY) continue;
  const poems = book.id === '1080' ? parseWanyue(book) : book.id === '1227' ? parseYuefu(book) : parseBook(book);
  report.push({ id: book.id, title: book.title, vols: book.vols.length, poems: poems.length });
  console.log(`${book.id}\t${book.title}\t首 ${poems.length}\t卷 ${book.vols.length}`);
  fs.mkdirSync(path.join(OUT, 'poems'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'poems', `${book.id}.json`), JSON.stringify(poems, null, 1));
}
if (!ONLY) fs.writeFileSync(path.join(OUT, 'stat.json'), JSON.stringify(report, null, 2));
