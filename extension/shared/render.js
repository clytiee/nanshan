import { patternRowsFor } from './tune-lines.js';
import { glossItems, fanqieOf } from './gloss.js';

const BASE_BODY_FONT = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif';
const BASE_TITLE_FONT = '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", "Songti SC", serif';

/* 版式里允许整页单独覆盖的字段 */
const LAYOUT_FIELDS = ['fontBody', 'fontTitle', 'fontSizeBody', 'fontSizeTitle', 'lineHeight', 'vAlign', 'align'];
const fullKeyOf = k => 'full' + k[0].toUpperCase() + k.slice(1);

/** 整页（展开模式）可独立设版式，未单独设过的字段回落到全局默认 */
export function layoutFor(settings, surface) {
  if (surface !== 'full') return settings;
  const out = { ...settings };
  for (const k of LAYOUT_FIELDS) {
    const v = settings[fullKeyOf(k)];
    const empty = v === undefined || v === null || v === '' ||
      (Number.isFinite(Number(v)) && Number(v) === 0);
    out[k] = empty ? settings[k] : v;
  }
  return out;
}

export function applyBodySettings(settings, surface = 'global') {
  settings = layoutFor(settings, surface);
  const body = document.body;
  body.dataset.style = settings.style || 'paper';
  body.dataset.orient = settings.orient || 'v';
  body.dataset.bg = settings.bg || 'none';
  body.dataset.vAlign = settings.vAlign === 'center' ? 'center' : 'start';
  body.dataset.align = settings.align || 'right';
  body.dataset.break = settings.breakComma ? 'comma' : '';
  const dark = settings.darkMode === 'dark' ||
    (settings.darkMode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  body.dataset.mode = dark ? 'dark' : 'light';
  // 同步到 html：内容不满一屏时，露出的画布底色也要跟着主题走
  const root = document.documentElement;
  root.dataset.mode = body.dataset.mode;
  root.dataset.style = body.dataset.style;
  root.style.setProperty('--font-body', settings.fontBody ? `"${settings.fontBody}", ${BASE_BODY_FONT}` : '');
  root.style.setProperty('--font-title', settings.fontTitle ? `"${settings.fontTitle}", ${BASE_TITLE_FONT}` : '');
  // 展开页竖排纸面高度：设置页可调，宽度由 CSS 按 1.38 比例跟着推导
  const paperH = Number(settings.paperHeight);
  root.style.setProperty('--paper-h-v', (paperH > 0 ? paperH : 68) + 'vh');

  // 用户字号：0 或空表示跟随卡片自适应档位
  for (const [prop, value] of [['--fs-body-user', settings.fontSizeBody], ['--fs-title-user', settings.fontSizeTitle]]) {
    const px = Number(value) || 0;
    if (px > 0) root.style.setProperty(prop, `${px}px`);
    else root.style.removeProperty(prop);
  }

  // 用户设定的行高：0 或空表示跟随各版式默认值
  const lh = Number(settings.lineHeight) || 0;
  if (lh > 0) root.style.setProperty('--lh-body-user', String(lh));
  else root.style.removeProperty('--lh-body-user');

  // 自定义背景图：有则覆盖纯色背景
  if (settings.bgImage) {
    root.style.setProperty('--bg-image', `url("${settings.bgImage}")`);
    body.dataset.bgImage = '1';
  } else {
    root.style.removeProperty('--bg-image');
    delete body.dataset.bgImage;
  }
}

export function sizeOf(item) {
  const chars = item.lines.join('').replace(/[，。；：？！、…·—]/g, '').length;
  if (chars <= 40) return 's';
  if (chars <= 110) return 'm';
  return 'l';
}

/* ---------- 竖排断列：优先句号，其次逗号，再次顿号/冒号 ---------- */
const CUT_PRIORITY = [/[。？！]/, /[，；]/, /[、：]/];

function findCut(text, cap) {
  for (const re of CUT_PRIORITY) {
    // 上界放到 cap+2：宁可这一列多一两个字，也别把句末标点单甩到下一列
    for (let i = Math.min(cap + 2, text.length); i >= 1; i--) {
      if (re.test(text[i - 1])) return i;
    }
  }
  return cap;
}

/**
 * 把长段切成若干列。hard=true 时按字数硬切（用于散文整段）——
 * 否则 findCut 会优先在句号/逗号处下刀，把一段文章切成一句一列，看着像逐句换行。
 */
function wrapStanza(text, cap, hard = false) {
  if (cap <= 0 || text.length <= cap) return [text];
  const out = [];
  let s = text;
  while (s.length > cap) {
    const cut = hard ? cap : findCut(s, cap);
    // 切点之后只剩标点（如单独一个「。」）：别让它独占一列，整句并到这一列
    if (cut >= s.length || !/[\p{L}\p{N}]/u.test(s.slice(cut))) { out.push(s); s = ''; break; }
    out.push(s.slice(0, cut));
    s = s.slice(cut);
  }
  if (s) out.push(s);
  return out;
}

/** 句末标点（句号/问号/叹号）个数，用来判断一列里塞了几句 */
function stopCount(text) {
  return (text.match(/[。！？]/g) || []).length;
}

/** 按句末标点切开，标点跟着前一句 */
function splitByStop(text) {
  const out = [];
  let buf = '';
  for (const ch of text) {
    buf += ch;
    if ('。！？'.includes(ch)) { out.push(buf.trim()); buf = ''; }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

/** 记录这首被应用了哪些自动排版规则，供页面上的指示图标显示 */
function markTypeset(card, key) {
  const cur = (card.dataset.typeset || '').split('|').filter(Boolean);
  if (!cur.includes(key)) cur.push(key);
  card.dataset.typeset = cur.join('|');
}

/* ---------- 构建 ---------- */
function build(card, item, settings, cap, opts = {}) {
  const paper = card.querySelector('.paper');
  paper.textContent = '';

  // 文字块容器：竖排垂直居中时整块作为一项参与对齐（横排下退化为 display:contents）
  const piece = document.createElement('div');
  piece.className = 'piece';

  const head = document.createElement('div');
  head.className = 'head';

  const title = document.createElement('h1');
  title.className = 'title';
  title.textContent = item.title;
  // 悬停标题时浮出来源诗库（池名，缺省退回 collection）；展开页单击标题会复制这个来源
  const srcPool = item.poolLabel || item.collection;
  if (srcPool) title.dataset.pool = srcPool;
  wireTitleSearch(title, item);
  head.appendChild(title);

  if (settings.showMeta !== false) {
    const byline = document.createElement('div');
    byline.className = 'byline';
    const bits = [];
    if (item.author) bits.push(item.author);
    if (item.dynasty) bits.push(item.dynasty);
    if (item.rhythmic && item.rhythmic !== item.title) bits.push(item.rhythmic);
    byline.textContent = bits.join(' · ');
    head.appendChild(byline);
  }

  piece.appendChild(head);
  paper.appendChild(piece);

  const body = document.createElement('div');
  body.className = 'body';
  // 命中词谱时按模板行字数断行（忽略标点），并按 stanzaLines 在上/下阕之间空一行
  const plan = patternRowsFor(item);
  if (plan) card.dataset.lines = '1'; else delete card.dataset.lines;
  if (plan) markTypeset(card, 'plan');
  const groups = plan
    ? plan.lines.map(l => [l])
    : poemGroups(item);

  const gapAfter = new Set();
  if (plan && Array.isArray(plan.breaks)) {
    let acc = 0;
    for (let i = 0; i < plan.breaks.length - 1; i++) { acc += plan.breaks[i]; gapAfter.add(acc); }
  }

  // 古文散文原文整段、不分句；竖排分列时按字数硬切，避免 findCut 在标点处切出「一句一列」
  const hardCut = !plan && item.genre === '文';
  if (hardCut) markTypeset(card, 'prose');
  groups.forEach((group, gi) => {
    const text = group.join('');
    // 逗号换行：每个逗号后另起一行/列（应对部分诗词标点不规整的情况）
    const segs = plan
      ? [text]
      : (settings.breakComma
        ? text.split(/(?<=，)/).flatMap(part => wrapStanza(part.trim(), cap, hardCut)).filter(Boolean)
        : wrapStanza(text, cap, hardCut));
    // 列少而一列里句号多时，句号后再换列（一句一列），只在多句列上切，单句列原样保留
    const finalSegs = (opts.splitBySentence && !plan)
      ? segs.flatMap(seg => (stopCount(seg) >= 2 ? splitByStop(seg).flatMap(part => wrapStanza(part, cap, hardCut)) : [seg]))
      : segs;
    for (const seg of finalSegs) {
      const s = document.createElement('span');
      s.className = 'clause';
      s.textContent = seg;
      body.appendChild(s);
    }
    if (gapAfter.has(gi + 1)) {
      const gap = document.createElement('div');
      gap.className = 'stanza-gap';
      body.appendChild(gap);
    }
  });

  // 横排：注释/题解放在标题与正文之间，展开时把正文往下推；竖排仍放列末
  piece.appendChild(body);

  // 生僻字注音：正文之后单独一块，虚线分隔，正文一个像素都不动
  const gloss = settings.showGloss === false ? [] : glossItems((item.lines || []).join(''));
  if (settings.showGloss !== false) {
    const box = document.createElement('div');
    box.className = 'gloss';
    box.title = '生僻字注音（《说文解字》大徐本反切）';
    for (const [ch, fq] of gloss) box.appendChild(glossItemEl(ch, fq));
    piece.appendChild(box);   // 没有条目时由 .gloss:empty 收起，点字可再往里加
    markGlossChars(body, box);
    wireGlossClick(paper, body, box);
  }

  if (item.note) {
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = item.note;
    if (settings.showNote !== false) note.classList.add('open');
    if (settings.orient === 'v') paper.appendChild(note);
    else piece.insertBefore(note, body);
    title.addEventListener('dblclick', () => note.classList.toggle('open'));
  }

  wireSearchFirstLine(paper, body, item);
  wireAuthorSearch(paper, head, item);
}

/** 悬停浮出的搜索按钮只给屏幕上的展开页，浮层与打印渲染台都不需要 */
function noHoverSurface() {
  const s = document.body && document.body.dataset.surface;
  return s === 'popup' || s === 'print';
}

/** 一条注音：朱红字头 + 反切 */
function glossItemEl(ch, fq) {
  const it = document.createElement('span');
  it.className = 'gloss-item';
  it.dataset.char = ch;
  const zi = document.createElement('span');
  zi.className = 'gloss-char';
  zi.textContent = ch;
  const fan = document.createElement('span');
  fan.className = 'gloss-fanqie';
  fan.textContent = fq;
  it.append(zi, fan);
  return it;
}

/** 已在注音里的字，只在正文第一次出现处标一道朱红短竖 */
function markGlossChars(body, box) {
  const chars = new Set([...box.querySelectorAll('.gloss-item')].map(el => el.dataset.char));
  const done = new Set();
  for (const el of body.querySelectorAll('.clause')) {
    // 没有注音时只把上一次的包裹拆掉，绝不能清空正文
    if (!chars.size) {
      if (el.dataset.marked) {
        el.textContent = el.textContent;
        delete el.dataset.marked;
      }
      continue;
    }
    const text = el.textContent;
    el.textContent = '';
    delete el.dataset.marked;
    const frag = document.createDocumentFragment();
    let buf = '';
    for (const ch of text) {
      if (!chars.has(ch) || done.has(ch)) { buf += ch; continue; }
      done.add(ch);
      if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; }
      const s = document.createElement('span');
      s.className = 'tone';
      s.textContent = ch;
      frag.appendChild(s);
    }
    if (buf) frag.appendChild(document.createTextNode(buf));
    el.appendChild(frag);
    el.dataset.marked = '1';
  }
}

/** 拆列/拆句之后正文是新建的 span，朱红细线要重标一遍 */
function remarkGloss(paper) {
  const box = paper.querySelector('.gloss');
  const body = paper.querySelector('.body');
  if (box && body) markGlossChars(body, box);
}

/** 点正文里的单字：把它的反切追加到注音区末尾，再点一次收起；已有的不重复加 */
function wireGlossClick(paper, body, box) {
  if (document.body && document.body.dataset.surface === 'print') return;   // 打印台不接点击

  body.addEventListener('click', e => {
    if (e.target.closest('.line-search')) return;
    const hit = hanHitAt(e.clientX, e.clientY, body);
    if (!hit) return;
    const { ch } = hit;
    flashChar(hit.rect);
    const existing = [...box.querySelectorAll('.gloss-item')].find(el => el.dataset.char === ch);
    if (existing) {
      if (existing.dataset.manual === '1') {
        existing.remove();
        markGlossChars(body, box);
        paper.dispatchEvent(new CustomEvent('poem:gloss', { bubbles: true }));
      }
      return;                       // 自动带的注音不动
    }
    const fq = fanqieOf(ch);
    if (!fq) { ghostNo(e.clientX, e.clientY); return; }   // 《说文》无此字：冒一个「无」再散掉
    const it = glossItemEl(ch, fq);
    it.dataset.manual = '1';
    box.appendChild(it);
    markGlossChars(body, box);
    paper.dispatchEvent(new CustomEvent('poem:gloss', { bubbles: true }));
  });
}

/** 无注音时的提示：在点击处冒出一个「无」，缓慢放大淡出后自毁 */
function ghostNo(x, y) {
  const el = document.createElement('span');
  el.className = 'gloss-void';
  el.textContent = '无';
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 2000);
}

/** 鼠标位置下的那个汉字：返回 { 字, 屏幕矩形 }；标点、空白返回 null */
function hanHitAt(x, y, body) {
  let node = null;
  let offset = 0;
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; offset = r.startOffset; }
  } else if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) { node = p.offsetNode; offset = p.offset; }
  }
  if (!node || node.nodeType !== 3) return null;
  if (!body.contains(node.parentNode)) return null;
  const text = node.nodeValue || '';
  if (!text) return null;
  const i = Math.min(Math.max(offset, 0), text.length - 1);
  const ch = text[i];
  if (!ch || !/\p{Script=Han}/u.test(ch)) return null;
  const r = document.createRange();
  r.setStart(node, i);
  r.setEnd(node, i + 1);
  return { ch, rect: r.getBoundingClientRect() };
}

/** 把一个覆盖层贴到字上（固定定位，屏幕坐标） */
function placeOn(el, r) {
  el.style.left = `${r.left}px`;
  el.style.top = `${r.top}px`;
  el.style.width = `${r.width}px`;
  el.style.height = `${r.height}px`;
}

/** 悬停底纹：跟着鼠标走，离开正文就收起 */
function wireCharHover(body) {
  if (!body) return;
  if (document.body && document.body.dataset.surface === 'print') return;
  document.querySelectorAll('.char-hover').forEach(el => el.remove());   // 重排后只留一个
  const el = document.createElement('div');
  el.className = 'char-hover';
  el.hidden = true;
  document.body.appendChild(el);

  let raf = 0;
  let last = null;
  body.addEventListener('mousemove', e => {
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!last) return;
      const hit = hanHitAt(last.clientX, last.clientY, body);
      if (!hit) { el.hidden = true; return; }
      placeOn(el, hit.rect);
      el.hidden = false;
    });
  });
  body.addEventListener('mouseleave', () => { el.hidden = true; });
}

/** 点击时的那一下：朱红实底一闪，再慢慢变淡 */
function flashChar(r) {
  const el = document.createElement('div');
  el.className = 'char-flash';
  placeOn(el, r);
  document.body.appendChild(el);
  const kill = () => el.remove();
  el.addEventListener('animationend', kill, { once: true });
  setTimeout(kill, 1200);
}

/** 首句上悬停时浮出搜索按钮，点击拿这句去古诗文网查 */
function wireSearchFirstLine(paper, body, item) {
  if (noHoverSurface()) return;
  const first = splitSentences((item.lines || []).join(''))[0] || '';
  const query = first.replace(/[，。；：！？、…·\s“”"'‘’「」『』《》〈〉（）()]/g, '');
  const anchor = body.querySelector('.clause');
  if (!query || !anchor) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'line-search';
  btn.title = `在古诗文网搜索「${query}」`;
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = '<img src="icons/gushiwen.ico" alt="">';
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const w = window.open('https://www.gushiwen.cn/search.aspx?value=' + encodeURIComponent(query), '_blank');
    if (w) w.opener = null;
  });
  paper.appendChild(btn);

  // 首句那一截的屏幕矩形：竖排贴在这句下方，横排贴在这句右侧
  const firstRect = () => {
    const text = anchor.textContent || '';
    const m = text.match(/^[^，。；：！？]*[，。；：！？]?/);
    const len = Math.max(1, (m ? m[0] : text).length);
    const node = [...anchor.childNodes].find(n => n.nodeType === 3 && n.textContent);
    if (node && node.textContent.length >= len) {
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, Math.min(len, node.textContent.length));
      const rect = r.getBoundingClientRect();
      if (rect.width || rect.height) return rect;
    }
    return anchor.getBoundingClientRect();
  };

  const place = () => {
    const rect = firstRect();
    const pRect = paper.getBoundingClientRect();
    const vertical = getComputedStyle(paper).writingMode.startsWith('vertical');
    const w = btn.offsetWidth || 22;
    const h = btn.offsetHeight || 22;
    const x = vertical
      ? rect.left - pRect.left + (rect.width - w) / 2
      : rect.right - pRect.left + 6;
    const y = vertical
      ? rect.bottom - pRect.top + 4
      : rect.top - pRect.top + (rect.height - h) / 2;
    btn.style.left = Math.round(x) + 'px';
    btn.style.top = Math.round(y) + 'px';
  };

  let hideTimer = 0;
  const show = () => { clearTimeout(hideTimer); place(); btn.classList.add('on'); };
  const hide = () => { hideTimer = setTimeout(() => btn.classList.remove('on'), 140); };
  anchor.addEventListener('mouseenter', show);
  anchor.addEventListener('mouseleave', hide);
  btn.addEventListener('mouseenter', show);
  btn.addEventListener('mouseleave', hide);
}

/** 标题上悬停时，在来源诗库标签前浮出搜索按钮，点击拿标题去古诗文网查 */
function wireTitleSearch(title, item) {
  if (noHoverSurface()) return;
  const query = String(item.title || '').trim();
  if (!query) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'title-search';
  btn.title = `在古诗文网搜索「${query}」`;
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = '<img src="icons/gushiwen.ico" alt="">';
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const w = window.open('https://www.gushiwen.cn/search.aspx?value=' + encodeURIComponent(query), '_blank');
    if (w) w.opener = null;
  });
  title.appendChild(btn);

  // 按钮浮在标题盒子外面，用带延迟的显隐把「标题 → 按钮」这段间距连起来
  let hideTimer = 0;
  const show = () => { clearTimeout(hideTimer); btn.classList.add('on'); };
  const hide = () => { hideTimer = setTimeout(() => btn.classList.remove('on'), 160); };
  title.addEventListener('mouseenter', show);
  title.addEventListener('mouseleave', hide);
  btn.addEventListener('mouseenter', show);
  btn.addEventListener('mouseleave', hide);
}

/** 作者上悬停时浮出搜索按钮，点击打开古诗文网作者页 */
function wireAuthorSearch(paper, head, item) {
  if (noHoverSurface()) return;
  const author = String(item.author || '').trim();
  const byline = head.querySelector('.byline');
  if (!author || !byline) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'line-search byline-search';
  btn.title = `在古诗文网查看「${author}」`;
  btn.setAttribute('aria-label', btn.title);
  btn.innerHTML = '<img src="icons/gushiwen.ico" alt="">';
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const w = window.open('https://www.gushiwen.cn/authorv.aspx?name=' + encodeURIComponent(author), '_blank');
    if (w) w.opener = null;
  });
  paper.appendChild(btn);

  // 作者那一段的屏幕矩形（byline 里作者在前，朝代在后，按作者字数截出来）
  const authorRect = () => {
    const node = [...byline.childNodes].find(n => n.nodeType === 3 && n.textContent);
    if (node) {
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, Math.min(author.length, node.textContent.length));
      const rect = r.getBoundingClientRect();
      if (rect.width || rect.height) return rect;
    }
    return byline.getBoundingClientRect();
  };

  const place = () => {
    const rect = authorRect();
    const pRect = paper.getBoundingClientRect();
    const vertical = getComputedStyle(paper).writingMode.startsWith('vertical');
    const w = btn.offsetWidth || 22;
    const h = btn.offsetHeight || 22;
    let x = vertical
      ? rect.left - pRect.left + (rect.width - w) / 2
      : rect.right - pRect.left + 6;
    let y = vertical
      ? rect.bottom - pRect.top + 4
      : rect.top - pRect.top + (rect.height - h) / 2;
    // 靠边时别让按钮跑出纸面
    x = Math.max(2, Math.min(x, paper.clientWidth - w - 2));
    y = Math.max(2, Math.min(y, paper.clientHeight - h - 2));
    btn.style.left = Math.round(x) + 'px';
    btn.style.top = Math.round(y) + 'px';
  };

  let hideTimer = 0;
  const show = () => { clearTimeout(hideTimer); place(); btn.classList.add('on'); };
  const hide = () => { hideTimer = setTimeout(() => btn.classList.remove('on'), 140); };
  byline.addEventListener('mouseenter', show);
  byline.addEventListener('mouseleave', hide);
  btn.addEventListener('mouseenter', show);
  btn.addEventListener('mouseleave', hide);
}

/* ---------- 唐诗断行：数据源分行不齐时按固定句式重排 ---------- */
const PUNCT_ALL = /[，。；：？！、…·—""''《》（）〈〉「」『』\s]/g;
const plainLen = s => String(s || '').replace(PUNCT_ALL, '').length;
const isSentEnd = ch => '，。！？；：'.includes(ch);

/** 按句末标点切句，标点留在句尾 */
function splitSentences(text) {
  const out = [];
  let buf = '';
  for (const ch of String(text || '')) {
    buf += ch;
    if (isSentEnd(ch)) { out.push(buf); buf = ''; }
  }
  if (buf.trim()) out.push(buf);
  return out;
}

/** 取出现次数最多的值；平票时取较大的，避免把短组当众数 */
function modeOf(nums) {
  const map = new Map();
  for (const n of nums) map.set(n, (map.get(n) || 0) + 1);
  let best = nums[0];
  let bestN = 0;
  for (const [k, v] of map) {
    if (v > bestN || (v === bestN && k > best)) { best = k; bestN = v; }
  }
  return best;
}

/**
 * 诗的分行：以"句"为单位，每句字数一致时按句重排。
 * 数据里 stanzas 某组句数比其余组多/少，说明断行错了，按众数组长重新分组。
 */
export function poemGroups(item) {
  const lines = Array.isArray(item.lines) ? item.lines : [];
  const stanzas = Array.isArray(item.stanzas) && item.stanzas.length ? item.stanzas : null;

  if (item.rhythmic) {
    // 词走模板，这里只兜底：没有 stanzas 就是不分阕，整首一片
    return stanzas || [lines];
  }

  const sent = splitSentences(lines.join(''));
  const uniform = sent.length > 1 && sent.every(s => plainLen(s) === plainLen(sent[0]) && plainLen(s) >= 4);

  if (stanzas) {
    const counts = stanzas.map(g => g.length);
    const m = modeOf(counts);
    if (counts.every(c => c === m)) return stanzas;
    const units = (uniform && sent.length >= lines.length) ? sent : lines;
    const out = [];
    for (let i = 0; i < units.length; i += m) out.push(units.slice(i, i + m));
    return out;
  }

  // 数据里压过的分片信息：每片几句（片长一致时只存数字，不存整首分组）
  const perStanza = Number.isInteger(item.linesPerStanza) && item.linesPerStanza > 0 ? item.linesPerStanza : 0;
  if (perStanza && perStanza < lines.length) {
    const out = [];
    for (let i = 0; i < lines.length; i += perStanza) out.push(lines.slice(i, i + perStanza));
    return out;
  }
  // 每行字数一致（片长不齐的杂言）：一句一行，不按「两句一行」重排
  if (Number.isInteger(item.charsPerLine) && item.charsPerLine > 0) return lines.map(l => [l]);

  // 没有 stanzas：一行里塞了多句时，按句子字数重排，两句一行（律绝通例）
  if (uniform && sent.length > lines.length) {
    const out = [];
    for (let i = 0; i < sent.length; i += 2) out.push(sent.slice(i, i + 2));
    return out;
  }
  return lines.map(l => [l]);
}

/* ---------- 竖排尺寸 ---------- */

function paddingOf(el) {
  const cs = getComputedStyle(el);
  return parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
}

/** 最长的一列有多高：量文字本身。
 *  不能量子元素盒子——竖排下 .piece 会被拉满纸面高度，offsetHeight 恒等于当前纸面高，
 *  scrollHeight 在竖排里又是横向的，都会算出个假的定值。 */
function maxColumnHeight(paper) {
  let col = 0;
  for (const el of paper.querySelectorAll('.clause, .title, .byline')) {
    if (!el.textContent.trim()) continue;
    const r = document.createRange();
    r.selectNodeContents(el);
    col = Math.max(col, r.getBoundingClientRect().height);
  }
  return col + paddingOf(paper) + 2;
}

/** 一列能装多少字：可用高度 ÷ 单个字的行距 */
function columnCapacity(paper, maxHeight) {
  const body = paper.querySelector('.body');
  if (!body) return 0;
  const cs = getComputedStyle(body);
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 2;
  const avail = maxHeight - paddingOf(paper);
  return Math.max(4, Math.floor(avail / lh));
}

/** 标题比正文最长的一列还长 1.5 倍以上时（长题序常见），拆成多列，
 *  每列字数取「标题一半」与「正文最长列」的较小值，免得顶出纸面下沿 */
function splitLongTitle(paper) {
  const title = paper.querySelector('.title');
  const body = paper.querySelector('.body');
  if (!title || !body) return;
  const text = title.dataset.fullTitle || title.textContent;
  title.dataset.fullTitle = text;
  const maxCol = [...body.querySelectorAll('.clause')]
    .reduce((m, el) => Math.max(m, el.textContent.length), 0);
  const segs = title.querySelectorAll('.title-seg');
  if (!maxCol || text.length <= maxCol * 1.5) {
    if (segs.length) title.textContent = text;     // 条件不成立，还原成一列
    return;
  }
  if (segs.length) return;
  // 每列留几个字：标题一半 与 正文最长列 取小
  const step = Math.max(1, Math.min(Math.ceil(text.length / 2), maxCol));
  title.textContent = '';
  for (let i = 0; i < text.length; i += step) {
    const s = document.createElement('span');
    s.className = 'title-seg';
    s.textContent = text.slice(i, i + step);
    title.appendChild(s);
  }
}

/** 一列比纸面可用高度还高时的兜底拆列：切在对半分处最接近的那个标点之后——
 *  先看句号/问号/叹号；三个都没有，再看逗号；连逗号都没有才从中间硬劈。 */
const SENT_END = '。！？';
const CLAUSE_MARK = '，';
function nearestMarkCut(t, marks) {
  const mid = t.length / 2;
  let best = -1;
  for (let i = 1; i < t.length; i++) {
    if (!marks.includes(t[i - 1])) continue;
    if (best < 0 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  }
  return best;
}

export function splitTallColumns(paper, inner) {
  let split = 0;
  for (const el of [...paper.querySelectorAll('.clause')]) {
    const t = el.textContent;
    if (t.length < 2) continue;
    const r = document.createRange();
    r.selectNodeContents(el);
    if (r.getBoundingClientRect().height <= inner + 2) continue;

    let cut = nearestMarkCut(t, SENT_END);
    if (cut < 0) cut = nearestMarkCut(t, CLAUSE_MARK);
    if (cut < 0) cut = Math.round(t.length / 2);
    const pieces = [t.slice(0, cut), t.slice(cut)].filter(Boolean);
    if (pieces.length < 2) continue;

    const frag = document.createDocumentFragment();
    for (const piece of pieces) {
      const s = document.createElement('span');
      s.className = 'clause';
      s.textContent = piece;
      frag.appendChild(s);
    }
    el.replaceWith(frag);
    split++;
  }
  return split;
}

export function fitHeight(card, maxHeight) {
  const paper = card.querySelector('.paper');
  paper.style.height = 'auto';
  const natural = maxColumnHeight(paper);
  paper.style.height = `${Math.min(Math.max(Math.ceil(natural), 210), maxHeight)}px`;
}

/** 列数多、横向放不下时收紧列距（0 → 最低 0，再不够交给调用方裁列） */
function fitColumns(card, maxWidth = 560) {
  const paper = card.querySelector('.paper');
  const body = paper.querySelector('.body');
  if (!body) return;
  const clauses = body.querySelectorAll('.clause').length;
  const fs = parseFloat(getComputedStyle(body).fontSize) || 19;
  let gap = 0;
  paper.style.setProperty('--col-gap', `${gap}em`);
  for (let i = 0; i < 4; i++) {
    const width = paper.scrollWidth;
    if (width <= maxWidth) break;
    const over = width - maxWidth;
    gap = Math.max(0, gap - over / (fs * Math.max(clauses, 1)));
    paper.style.setProperty('--col-gap', `${gap}em`);
    if (gap === 0) break;
  }
}

/** 横排：单句宽过容器时，在句号处拆成多个可断行的小节 */
function splitLongClauses(card) {
  const body = card.querySelector('.body');
  if (!body) return;
  const avail = body.clientWidth;
  if (!avail) return;

  for (const el of [...body.querySelectorAll('.clause')]) {
    if (el.getBoundingClientRect().width <= avail + 1) continue;

    const pieces = [];
    let buf = '';
    for (const part of el.textContent.split(/([。！？])/)) {
      if (!part) continue;
      buf += part;
      if (/[。！？]/.test(part)) { pieces.push(buf); buf = ''; }
    }
    if (buf) pieces.push(buf);
    if (pieces.length < 2) continue;

    const frag = document.createDocumentFragment();
    for (const piece of pieces) {
      const s = document.createElement('span');
      s.className = 'clause';
      s.textContent = piece;
      frag.appendChild(s);
    }
    el.replaceWith(frag);
  }
}

/** 横排：先压缩行距（最低 1.1），仍装不下就按整行裁切，末行补省略号 */
function fitLinesH(card, maxHeight, minLh = 1.1) {
  const paper = card.querySelector('.paper');
  const body = paper.querySelector('.body');
  if (!body) return false;

  paper.style.height = '';
  paper.style.maxHeight = `${maxHeight}px`;
  paper.style.overflowY = '';
  body.style.lineHeight = '';

  const cs = getComputedStyle(body);
  const fs = parseFloat(cs.fontSize) || 17;
  let lh = parseFloat(cs.lineHeight) / fs;
  if (!Number.isFinite(lh) || lh < minLh) lh = 1.95;

  // 1) 压缩行距
  while (paper.scrollHeight > maxHeight + 1 && lh > minLh) {
    lh = Math.max(minLh, +(lh - 0.05).toFixed(2));
    body.style.lineHeight = String(lh);
  }

  if (paper.scrollHeight <= maxHeight + 1) {
    card.dataset.clippedY = '0';
    return false;
  }

  // 2) 按行裁切：找出第一个整行落在可视区之外的位置
  paper.style.overflow = 'hidden';
  const clauses = [...body.querySelectorAll('.clause')];
  if (!clauses.length) { card.dataset.clippedY = '0'; return false; }

  const padB = parseFloat(getComputedStyle(paper).paddingBottom) || 0;
  const limit = paper.getBoundingClientRect().bottom - padB + 0.5;

  let cut = clauses.length;
  for (let i = 0; i < clauses.length; i++) {
    if (clauses[i].getBoundingClientRect().bottom > limit) { cut = i; break; }
  }
  if (cut < clauses.length) {
    const top = clauses[cut].getBoundingClientRect().top;
    while (cut > 0 && Math.abs(clauses[cut - 1].getBoundingClientRect().top - top) < 1) cut--;
  }

  const kept = clauses.slice(0, cut);
  clauses.slice(cut).forEach(el => el.remove());
  if (kept.length) {
    const last = kept[kept.length - 1];
    last.textContent = `${last.textContent}…`;
  }

  card.dataset.clippedY = '1';
  return true;
}

/** 竖排横向放不下时把滚动位置归到起始端（最右），保证先看到标题作者列 */
function ensureTitleVisible(paper) {
  const title = paper.querySelector('.title');
  if (!title || paper.scrollWidth <= paper.clientWidth + 1) return;
  const visible = () => {
    const pr = paper.getBoundingClientRect();
    const tr = title.getBoundingClientRect();
    return tr.right <= pr.right + 1 && tr.left >= pr.left - 1;
  };
  if (visible()) return;
  // 两个书写方向下 scrollLeft 的正负约定不同，逐个试，取能让标题回到视野的那个
  for (const pos of [paper.scrollWidth, 0, -paper.scrollWidth]) {
    paper.scrollLeft = pos;
    if (visible()) return;
  }
}

/** 版式「清理括号」：把全角（）与半角() 连同括号内的文字一起去掉 */
export function stripBracketText(text) {
  return String(text || '')
    .replace(/（[^（）]*）/g, '')
    .replace(/\([^()]*\)/g, '');
}

/** 只清理正文（lines / stanzas），标题、作者、赏析保持原样 */
function withoutBrackets(item) {
  const lines = Array.isArray(item.lines) ? item.lines.map(stripBracketText) : item.lines;
  const stanzas = Array.isArray(item.stanzas) && item.stanzas.length
    ? item.stanzas.map(group => group.map(stripBracketText))
    : item.stanzas;
  return { ...item, lines, stanzas };
}

export function renderPoem(card, item, settings, opts = {}) {
  if (settings.cleanBrackets) item = withoutBrackets(item);
  card.dataset.orient = settings.orient;
  card.dataset.size = sizeOf(item);
  card.style.setProperty('--align', settings.align || 'right');

  const paperEl = card.querySelector('.paper');
  paperEl.style.width = '';
  paperEl.style.height = '';
  paperEl.style.maxHeight = '';
  paperEl.style.overflow = '';
  paperEl.style.overflowY = '';
  card.dataset.clippedY = '0';
  delete card.dataset.typeset;

  build(card, item, settings, 0);

  const paper = card.querySelector('.paper');

  if (settings.orient === 'v') {
    requestAnimationFrame(() => {
      const max = opts.maxHeight || 560;
      paper.style.height = 'auto';
      const natural = maxColumnHeight(paper);
      const overflow = natural > max + 1;
      let cap = 0;
      if (overflow) {
        cap = columnCapacity(paper, max);
        build(card, item, settings, cap);
      }
      // 列少而一列里塞了几句（按句号算）时，句号后再换列；不改原来的装箱与断句优先级
      {
        const bodyEl = paper.querySelector('.body');
        const okType = bodyEl && !patternRowsFor(item) && item.genre !== '文';
        const clauses = okType ? [...bodyEl.querySelectorAll('.clause')] : [];
        if (clauses.some(el => stopCount(el.textContent) >= 2)) {
          const fs = parseFloat(getComputedStyle(bodyEl).fontSize) || 19;
          const after = clauses.reduce((n, el) => n + Math.max(1, stopCount(el.textContent)), 0);
          const limit = Math.min(opts.maxWidth || paper.clientWidth, paper.clientWidth);
          if (after > clauses.length && after * (fs * 1.15) <= limit) {
            if (!cap) cap = columnCapacity(paper, max);
            build(card, item, settings, cap, { splitBySentence: true });
            markTypeset(card, 'sentence');
            if (maxColumnHeight(paper) > max + 1) {
              cap = columnCapacity(paper, max);
              build(card, item, settings, cap, { splitBySentence: true });
            }
          }
        }
      }
      fitHeight(card, max);
      // 一列比纸面还高：按句末标点 / 居中逗号兜底拆列，拆完再把纸面高度收回来
      for (let i = 0; i < 4; i++) {
        const inner = paper.clientHeight - paddingOf(paper);
        if (!splitTallColumns(paper, inner)) break;
        fitHeight(card, max);
      }
      splitLongTitle(paper);
      fitColumns(card, opts.maxWidth);
      ensureTitleVisible(paper);
      remarkGloss(paper);
      wireCharHover(paper.querySelector('.body'));
      card.dispatchEvent(new CustomEvent('poem:fitted', { bubbles: true, detail: { overflow } }));
    });
  } else {
    requestAnimationFrame(() => {
      const max = opts.maxHeight || 560;
      splitLongClauses(card);
      fitLinesH(card, max);
      remarkGloss(paper);
      wireCharHover(paper.querySelector('.body'));
      card.dispatchEvent(new CustomEvent('poem:fitted', { bubbles: true, detail: { overflow: false } }));
    });
  }

  return { title: paper.querySelector('.title'), note: paper.querySelector('.note') };
}

export function plainText(item) {
  const head = [item.title, [item.author, item.dynasty].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  return `${head}\n\n${item.lines.join('\n')}\n\n—— ${item.collection || ''}`.trim();
}
