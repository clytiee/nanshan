import { getSettings, getHistory, getFavorites, pushHistory, isFavorite, toggleFavorite, saveSettings, pullIds, fillMissing, consumeIds, flushSync, seedHistoryOnce, getRecentPools, rememberPool, applyRemoteSettings, syncLibraryOnBoot } from './shared/store.js';
import { syncOnBoot, canSync } from './shared/cloud-settings.js';
import { loadIndex, pickPoem, findById, registerCustomPools, emptyReason, shardFor, quickFetch } from './shared/pick.js';
import { reportHit, locate } from './shared/locate.js';
import { listCustomPools } from './shared/custom-pools.js';
import { applyBodySettings, renderPoem, plainText, layoutFor } from './shared/render.js';
import { loadTunePatterns } from './shared/tune-lines.js';
import { loadShuowen } from './shared/gloss.js';
import {
  loadSearchIndex, quickSearch, fullSearch, searchIndexReady,
  parseQuery, parsePoemId, findIndexById,
} from './shared/search.js';
import { shootPaper } from './shared/shot.js';
import { printPoems, rowsFromCard } from './shared/print.js';
import { startSnow } from './shared/snow.js';
import { startFall } from './shared/petals.js';

const card = document.getElementById('card');
const toastEl = document.getElementById('toast');
const params = new URLSearchParams(location.search);
const wantId = params.get('id');

let settings, index, current;
let cursor = 0;
let lastPush = Promise.resolve();
const seen = new Set();
let paintedId = null;

// 纸张尺寸与贴合是两条独立的轴：
//   wmode：'' 默认 820px / 'wide' 视口 95% / 'full' 铺满视口——定的是纸张上限
//   fitOn：纸宽是否服从内容（同时不压列距）——可以与任意尺寸叠加
// 拆成两条轴之前是一个单值四档，导致 fit 与大纸互斥，选了尺寸就丢掉「不压列距」。
let wmode = '';
let fitOn = false;
{
  const savedSize = localStorage.getItem('poem-size');
  if (savedSize !== null) {
    wmode = savedSize;
    fitOn = localStorage.getItem('poem-fit') === '1';
  } else {
    // 旧版把四档塞在一个 poem-wmode 里，迁移时把 'fit' 拆出来
    const legacy = localStorage.getItem('poem-wmode');
    if (legacy === 'fit') fitOn = true;
    else if (legacy) wmode = legacy;
    else if (localStorage.getItem('poem-wide') === '1') wmode = 'wide';
    localStorage.setItem('poem-size', wmode);
    localStorage.setItem('poem-fit', fitOn ? '1' : '0');
    localStorage.removeItem('poem-wmode');
  }
  if (!['', 'wide', 'full'].includes(wmode)) wmode = '';
}
const WIDE_TITLES = { '': '纸张加大', wide: '纸张全屏', full: '恢复默认纸张' };
// 贴合按钮的提示：全屏下纸宽已铺满，贴着走的是高度，说法要跟着换
const FIT_TITLES = { wide: '固定列宽，宽度贴合', vert: '高度贴合' };

function saveWidth() {
  localStorage.setItem('poem-size', wmode);
  localStorage.setItem('poem-fit', fitOn ? '1' : '0');
}

function syncWidth() {
  document.body.dataset.wmode = wmode;
  document.body.dataset.fit = fitOn ? '1' : '0';
  const wideBtn = document.querySelector('[data-act="wide"]');
  const fitBtn = document.querySelector('[data-act="fit"]');
  if (wideBtn) {
    wideBtn.dataset.on = String(wmode === 'wide' || wmode === 'full');
    wideBtn.dataset.level = wmode === 'full' ? '2' : wmode === 'wide' ? '1' : '0';
    wideBtn.title = WIDE_TITLES[wmode] || WIDE_TITLES[''];
  }
  if (fitBtn) {
    fitBtn.dataset.on = String(fitOn);
    // 全屏下纸宽恒为 100vw，贴合改为约束纸面高度，提示与图标方向跟着换
    const fitVert = wmode === 'full';
    fitBtn.dataset.vert = fitVert ? '1' : '0';
    fitBtn.title = fitVert ? FIT_TITLES.vert : FIT_TITLES.wide;
  }
  requestAnimationFrame(placeFavMark);   // 换宽度档后书签位置要跟着正文块走
}

/** 自动排版规则的中文说明，用于指示图标的悬浮提示 */
const TYPESET_LABELS = {
  plan: '按词牌模板断行分阕',
  sentence: '一列多句时按句号分列',
  prose: '散文按字数硬切分列',
};

/** 排版规则指示图标：本首应用了自动排版就高亮，悬浮显示应用了哪几条 */
function syncTypesetFlag() {
  const el = document.getElementById('typeset-flag');
  if (!el) return;
  const keys = (card.dataset.typeset || '').split('|').filter(Boolean);
  el.dataset.on = String(keys.length > 0);
  el.title = keys.length ? `自动排版：${keys.map(k => TYPESET_LABELS[k] || k).join('；')}` : '自动排版：本首未应用';
}
card.addEventListener('poem:fitted', syncTypesetFlag);

/** 宽度按钮的实际效果：
 *  wide/full 靠 CSS 放大纸面；fitOn 时纸宽按内容伸缩（下限 360px，上限视口 95%），
 *  不贴合时守住当前档位的宽度。全屏下宽度恒为 100vw，贴合改由 CSS 接管纸面高度。 */
function applyWidthMode(card) {
  const paper = card.querySelector('.paper');
  if (!paper) return;
  card.style.width = '';
  if (wmode === 'full') return;                          // 全屏宽度交给 CSS，不写内联
  // 横排靠换行，宽度由 CSS 的 fit-content / 固定宽负责
  if (document.body.dataset.orient !== 'v') return;
  const base = card.getBoundingClientRect().width;      // 清掉内联后的默认宽
  card.style.width = 'max-content';                     // 竖排按内容自然分列
  const natural = Math.ceil(card.getBoundingClientRect().width);
  const cap = Math.round(window.innerWidth * 0.95);
  // 贴合时下限放开到 360，可窄于默认纸；不贴合时守住 base（大纸下 base 就是 95vw）
  const want = fitOn
    ? Math.max(360, Math.min(natural, cap))
    : Math.max(base, Math.min(natural, cap));
  if (want > 0) card.style.width = `${Math.ceil(want)}px`;
  // 宽度定下来后，若仍横向溢出，滚动位置归到最右，先看到标题作者列
  if (paper.scrollWidth > paper.clientWidth + 1) paper.scrollLeft = paper.scrollWidth;
}

/** 内容比纸张当前宽度还宽时逐档压行高（竖排里行高即列距），压到刚好放得下就停 */
const LH_STEP = 0.08;
const LH_MIN = 1.45;
const LH_MAX_STEPS = 10;

/** 在纸张当前宽度下压行高；返回是否压到不溢出（已是原行高且放得下也算成功） */
function shrinkLineHeight(card) {
  const paper = card.querySelector('.paper');
  const bodyEl = card.querySelector('.body');
  if (!paper || !bodyEl) return true;

  // 赏析列随时可收起，不该逼着正文压行高，判断时先把它摘出去
  const note = paper.querySelector('.note');
  const noteDisplay = note ? note.style.display : '';
  if (note) note.style.display = 'none';

  // 量的时候先把滚动条摘掉：滚动条会吃掉 clientWidth，量出来的余量忽大忽小，永远压不到头
  const paperOverflowX = paper.style.overflowX;
  paper.style.overflowX = 'hidden';
  paper.getBoundingClientRect();                      // 强制重排，保证下面读到的是无滚动条的宽度
  const restore = () => {
    paper.style.overflowX = paperOverflowX;
    if (note) note.style.display = noteDisplay;
  };

  // 实测溢出量：当前宽度下纸张横向还能不能装下（和 applyWidthMode 里的判断同口径）
  const overflow = () => paper.scrollWidth - paper.clientWidth;

  const fs = parseFloat(getComputedStyle(bodyEl).fontSize) || 22;
  let lh = parseFloat(getComputedStyle(bodyEl).lineHeight) / fs;
  if (!isFinite(lh) || lh <= 0) lh = 2.2;

  let prev = overflow();
  if (prev <= 0) { restore(); return true; }          // 当前宽度就放得下
  for (let i = 0; i < LH_MAX_STEPS && lh - LH_STEP >= LH_MIN; i++) {
    lh -= LH_STEP;
    card.style.setProperty('--lh-body-user', lh.toFixed(2));
    const cur = overflow();
    if (cur <= 0) { restore(); return true; }         // 这一档放得下，收工
    if (cur >= prev - 0.5) break;                     // 压了也不变窄（多半是单列超宽），别白压
    prev = cur;
  }
  restore();
  return false;                                       // 压到底仍放不下
}

/** 第一轮：纸张默认宽度下压行高，压不满就退回原行高，交给加宽逻辑 */
function fitLineHeight(card) {
  card.style.removeProperty('--lh-body-user');
  card.style.width = '';
  // 横排靠换行，不会横向溢出，不参与压缩
  if (document.body.dataset.orient !== 'v') return true;
  if (shrinkLineHeight(card)) return true;
  card.style.removeProperty('--lh-body-user');        // 退回原行高再量自然宽度
  return false;
}

/** 第二轮：已经加宽到视口 95% 仍溢出时，按同一套规则再压一次行高 */
function fitLineHeightWide(card) {
  if (document.body.dataset.orient !== 'v') return;
  const paper = card.querySelector('.paper');
  if (!paper || paper.scrollWidth - paper.clientWidth <= 0) return;
  shrinkLineHeight(card);
}

/** 窄屏竖排：高度按内容来（fitHeight 定过的不动）。
 *  列排不下时，纸不是被视口裁一刀，而是整张纸跟着文字一起长宽——
 *  横向滚动交给外面的 .stage，滑到哪一列脚下都是纸。
 *  排完把滚动位置放到最右（第一列）。 */
function seatNarrowPaper(card) {
  const paper = card.querySelector('.paper');
  if (!paper) return;
  // 先回到视口宽量一次，拿到内容真正需要的宽度
  paper.style.width = '';
  card.style.removeProperty('width');
  const vw = card.clientWidth;
  const need = paper.scrollWidth;
  if (need > vw + 1) {
    // border-box 下写进去的宽度含 padding，差多少补多少，最多补两轮
    let w = need;
    for (let i = 0; i < 3; i++) {
      paper.style.width = `${w}px`;
      const over = paper.scrollWidth - paper.clientWidth;
      if (over <= 1) break;
      w += over;
    }
    card.style.width = `${paper.offsetWidth + card.offsetWidth - card.clientWidth}px`;
  }
  const stage = document.querySelector('.stage');
  if (stage && stage.scrollWidth > stage.clientWidth + 1) stage.scrollLeft = stage.scrollWidth;
}

/** 换诗、缩放统一走这里：先按默认宽度压行高，压不满加宽，加宽后还溢出再压一次 */
function refit(card) {
  // 窄屏竖排走另一套：纸跟着文字长宽，不压行高、不加宽（全屏也一样）
  if (isNarrow() && document.body.dataset.orient === 'v') {
    card.style.removeProperty('--lh-body-user');
    card.style.width = '';
    seatNarrowPaper(card);
    return;
  }
  // 选了尺寸或贴合就先把宽度定下来，再按需压行高；
  // 之前压行高成功就直接 return，短诗在 fit/wide 下于是一直按默认宽，点了没反应。
  // 贴合档尤其不能走压行高：它的本意就是不动列距，让纸去适应诗。
  if (wmode || fitOn) {
    card.style.removeProperty('--lh-body-user');
    applyWidthMode(card);
    fitLineHeightWide(card);
    return;
  }
  if (fitLineHeight(card)) return;
  applyWidthMode(card);
  fitLineHeightWide(card);
}

/** 字数提示：按住 Ctrl 时在纸张顶部居中显示正文字数（与「超长诗文」同口径：去标点空白） */
function bodyChars(item) {
  const text = Array.isArray(item.stanzas) && item.stanzas.length
    ? item.stanzas.flat().join('')
    : (item.lines || []).join('');
  return text.replace(/\s/g, '').replace(/\p{P}/gu, '').length;
}

let countEl = null;
function ensureCountEl() {
  if (countEl && countEl.isConnected) return countEl;
  countEl = document.createElement('div');
  countEl.className = 'wordcount';
  countEl.hidden = true;
  countEl.title = '按住 Ctrl 显示；点击查看未经自动排版的原诗词';
  countEl.addEventListener('click', () => showOriginal());
  card.appendChild(countEl);
  return countEl;
}

/* ---------- 原诗词浮层：显示自动排版（断列、按词谱断句）之前的原始分行 ---------- */
let origEl = null;

function closeOriginal() {
  if (!origEl) return;
  document.removeEventListener('keydown', onOrigKey, true);
  origEl.remove();
  origEl = null;
}

function onOrigKey(e) {
  if (e.key === 'Escape') { e.stopPropagation(); closeOriginal(); }
}

/** 浮层可以拖动：只拖标题行，正文与底部留给滚动/选字 */
function makeDraggable(head, panel) {
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const r = panel.getBoundingClientRect();
    panel.style.position = 'fixed';
    panel.style.margin = '0';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.width = `${Math.round(r.width)}px`;
    panel.style.height = `${Math.round(r.height)}px`;
    panel.style.maxWidth = 'none';
    panel.style.maxHeight = 'none';
    panel.style.left = `${r.left}px`;
    panel.style.top = `${r.top}px`;
    drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top };
    head.setPointerCapture(e.pointerId);
    panel.classList.add('dragging');
    e.preventDefault();
  });
  head.addEventListener('pointermove', e => {
    if (!drag) return;
    const w = panel.offsetWidth;
    const x = Math.min(Math.max(drag.ox + e.clientX - drag.sx, 8 - w), innerWidth - 8);
    const y = Math.min(Math.max(drag.oy + e.clientY - drag.sy, 0), innerHeight - 32);
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    panel.classList.remove('dragging');
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}

function showOriginal() {
  if (!current) return;
  closeOriginal();
  // 原文层只按原始分行输出，不做任何加工（分片字段不参与）
  const text = (current.lines || []).join('\n');

  const wrap = document.createElement('div');
  wrap.className = 'orig-sheet';
  const panel = document.createElement('div');
  panel.className = 'orig-panel';
  const head = document.createElement('div');
  head.className = 'orig-head';
  const titleEl = document.createElement('div');
  titleEl.className = 'orig-title';
  titleEl.textContent = [
    current.title,
    [current.author, current.dynasty].filter(Boolean).join(' · '),
  ].filter(Boolean).join('　');
  titleEl.title = titleEl.textContent;
  head.appendChild(titleEl);
  const pre = document.createElement('pre');
  pre.className = 'orig-body';
  pre.textContent = text;

  // 分片明细：stanzas 按片列出，片间加分隔线
  const meta = document.createElement('div');
  meta.className = 'orig-meta';
  const line = txt => {
    const row = document.createElement('div');
    row.className = 'orig-meta-row';
    row.textContent = txt;
    meta.appendChild(row);
  };
  const hr = () => {
    const sep = document.createElement('div');
    sep.className = 'orig-hr';
    meta.appendChild(sep);
  };

  const groups = Array.isArray(current.stanzas) ? current.stanzas.filter(g => Array.isArray(g) && g.length) : [];
  if (groups.length) {
    groups.forEach((g, i) => {
      if (i) hr();
      line(`第 ${i + 1} 片（${g.length} 句）：${g.join(' ｜ ')}`);
    });
  }

  // 右上角角标：分片概况
  let badgeText = '单片';
  if (groups.length) badgeText = `${groups.length} 片`;
  else if (Number.isInteger(current.linesPerStanza) && current.linesPerStanza > 0) badgeText = `每片 ${current.linesPerStanza} 句`;
  else if (Number.isInteger(current.charsPerLine) && current.charsPerLine > 0) badgeText = `每行 ${current.charsPerLine} 字`;
  const badge = document.createElement('span');
  badge.className = 'orig-badge';
  badge.textContent = badgeText;
  badge.title = groups.length ? `${groups.length} 片` : badgeText;
  head.appendChild(badge);

  const tip = document.createElement('div');
  tip.className = 'orig-tip';
  tip.textContent = '上方为原始分行，未经自动排版；点击空白处或按 Esc 关闭';

  // 标题固定，正文+分片在内部滚动
  const scroll = document.createElement('div');
  scroll.className = 'orig-scroll';
  scroll.append(pre);
  if (meta.childNodes.length) scroll.append(meta);

  panel.append(head, scroll, tip);
  makeDraggable(head, panel);
  wrap.appendChild(panel);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeOriginal(); });
  document.addEventListener('keydown', onOrigKey, true);
  document.body.appendChild(wrap);
  origEl = wrap;
}

function showWordCount(on) {
  const el = ensureCountEl();
  if (!current) { el.hidden = true; return; }
  if (on) {
    // 正文 N 字 · 池名 - 集子名（缺一项就只显示另一项）
    const pool = String(current.poolLabel || '').trim();
    const coll = String(current.collection || '').trim();
    const from = pool && coll && pool !== coll ? `${pool} - ${coll}` : (pool || coll);
    el.textContent = `正文 ${bodyChars(current)} 字${from ? ` · ${from}` : ''}`;
  }
  el.hidden = !on;
}

/** 打印当前这首：交给「时见」排版；没装时见就降级为浏览器原生打印（只打印纸面内容） */
async function printCurrent() {
  if (!current) return;
  const noteEl = card.querySelector(".paper .note");
  const epigraph = noteEl && noteEl.classList.contains("open") ? String(current.note || "").trim() : "";
  await printPoems([current], settings, {
    cardEl: card,
    epigraph,
    layout: { ...layoutFor(settings, "full") },
    onToast: toast,
  });
}

/** 摘录当前这首：把标题、朝代·作者、正文投递给「雅集」，由它排成摘录卡 */
async function excerptToYaji() {
  if (!current) return;
  const extId = String(settings.yajiExtId || '').trim();
  if (!/^[a-p]{32}$/.test(extId)) {
    toast('请先在设置里填写「雅集」扩展 ID');
    return;
  }
  // 取展开页实际显示的断句，与「时见」投递同源
  const row = rowsFromCard(card, current)[0];
  const item = {
    title: row.title || '',
    subtitle: row.subtitle || '',
    text: (row.lines || []).join('\n'),
  };
  if (!item.text.trim()) { toast('没有可摘录的正文'); return; }
  try {
    const res = await chrome.runtime.sendMessage(extId, { type: 'yaji-excerpt', item });
    if (res && res.success) toast('已交给「雅集」摘录');
    else if (res) toast('「雅集」没有接住：' + (res.error || '未知原因'));
    else toast('「雅集」没有接住，请核对扩展 ID 与白名单');
  } catch {
    toast('没找到「雅集」，请核对扩展 ID');
  }
}

/**
 * 字数提示的显隐：按住 Ctrl 显示，松开隐藏。
 * 光标在输入框里时不打扰（那是 Ctrl+A / Ctrl+V 之类）。
 */
const isTyping = () => {
  const a = document.activeElement;
  return Boolean(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable));
};
document.addEventListener('keydown', e => {
  if (e.key === 'Control' && !isTyping()) showWordCount(true);
}, true);
document.addEventListener('keyup', e => {
  if (e.key === 'Control') showWordCount(false);
}, true);
window.addEventListener('blur', () => showWordCount(false));

/** 书签定位：
 *  宽屏时优先对齐顶栏那颗收藏星的中心，让书签看起来是从按钮垂下来的；
 *  纸比按钮位置窄（贴不到）、或手机上按钮收进「更多」时，退回 CSS 的纸面右上角；
 *  全屏且对不上时沿用老规则——纸铺满整屏，书签贴着正文块外侧放，免得孤零零钉在纸角。 */
function placeFavMark() {
  const mark = document.getElementById('paper-fav');
  const zone = document.querySelector('.fav-hotzone');
  const card = document.getElementById('card');
  if (!mark || !card) return;
  const c = card.getBoundingClientRect();
  const w = mark.offsetWidth || 24;
  const put = left => {
    mark.style.left = Math.round(left) + 'px';
    mark.style.right = 'auto';
    if (zone) {
      const zw = zone.offsetWidth || 46;
      zone.style.left = Math.round(left - (zw - w) / 2) + 'px';   // 热区比书签宽，居中罩住它
      zone.style.right = 'auto';
    }
  };

  const favBtn = document.querySelector('.top-actions [data-act="fav"]');
  const fr = favBtn && !favBtn.hidden ? favBtn.getBoundingClientRect() : null;
  if (!isNarrow() && fr && fr.width) {
    const center = fr.left + fr.width / 2 - c.left;
    // 两端各留 6px：.card 有 overflow:hidden，书签越出纸边会被裁掉
    if (center >= 6 + w / 2 && center <= c.width - 6 - w / 2) {
      put(center - w / 2);
      return;
    }
  }

  const piece = card.querySelector('.paper .piece');
  if (document.body.dataset.wmode === 'full' && piece) {
    const p = piece.getBoundingClientRect();
    put(Math.max(6, Math.min(p.right - c.left + 80, c.width - w - 6)));
    return;
  }

  mark.style.left = '';
  mark.style.right = '';
  if (zone) { zone.style.left = ''; zone.style.right = ''; }
}

/** 收藏状态同时反映在顶栏按钮和纸面右上角书签上 */
function paintFavState(on) {
  const top = document.querySelector('[data-act="fav"]');
  if (top) top.dataset.on = String(on);
  const mark = document.getElementById('paper-fav');
  if (mark) {
    mark.dataset.on = String(on);
    mark.title = on ? '已收藏' : '收藏';
    mark.setAttribute('aria-label', mark.title);
  }
}

/** 取消收藏时，把红丝带书签打碎，碎片四散淡出 */
function burstFav() {
  const mark = document.getElementById('paper-fav');
  if (!mark) return;
  const box = mark.getBoundingClientRect();
  if (box.width < 6 || box.height < 6) return;
  // 书签本体立刻退场，画面里只留碎片
  mark.classList.add('is-bursting');
  const zone = mark.previousElementSibling;
  const release = () => {
    mark.classList.remove('is-bursting');
    document.removeEventListener('pointermove', onMove);
  };
  // 鼠标离开右上角热区后才恢复，下次进入能重新浮出
  const onMove = e => {
    const r = (zone && zone.classList.contains('fav-hotzone') ? zone : mark).getBoundingClientRect();
    const pad = 8;
    if (e.clientX < r.left - pad || e.clientX > r.right + pad || e.clientY < r.top - pad || e.clientY > r.bottom + pad) release();
  };
  document.addEventListener('pointermove', onMove);
  const cols = 3;
  const rows = 5;
  const w = box.width / cols;
  const h = box.height / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // 最后一行中间那片只画上面一截，留住书签底部的缺口
      const notch = row === rows - 1 && col === Math.floor(cols / 2);
      const shard = document.createElement('span');
      shard.style.cssText = [
        'position:fixed',
        'pointer-events:none',
        'z-index:40',
        `left:${box.left + col * w}px`,
        `top:${box.top + row * h}px`,
        `width:${w}px`,
        `height:${notch ? h * 0.55 : h}px`,
        'background:var(--accent)',
        'will-change:transform,opacity',
      ].join(';');
      document.body.appendChild(shard);
      const dx = (col - 1) * 16 + (Math.random() * 2 - 1) * 40;
      const dy = 20 + Math.random() * 80;
      const rot = (Math.random() * 2 - 1) * 220;
      shard.animate(
        [
          { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
          { transform: `translate(${dx}px,${dy}px) rotate(${rot}deg)`, opacity: 0 },
        ],
        {
          duration: 760 + Math.random() * 420,
          delay: Math.random() * 110,
          easing: 'cubic-bezier(.22,.55,.28,1)',
          fill: 'forwards',
        },
      );
      setTimeout(() => shard.remove(), 1600);
    }
  }
}

/** 收藏时从书签位置向上冒出一串小爱心泡泡 */
function heartsFav() {
  const mark = document.getElementById('paper-fav');
  if (!mark) return;
  const box = mark.getBoundingClientRect();
  if (box.width < 6 || box.height < 6) return;
  const heart = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" stroke="none"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/></svg>';
  for (let i = 0; i < 7; i++) {
    const size = 8 + Math.random() * 6;
    const h = document.createElement('span');
    h.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'z-index:40',
      `left:${box.left + box.width / 2 - size / 2 + (Math.random() * 2 - 1) * 12}px`,
      `top:${box.top + box.height * 0.45}px`,
      `width:${size}px`,
      `height:${size}px`,
      i % 3 === 1 ? 'color:color-mix(in srgb, var(--accent) 55%, transparent)' : 'color:var(--accent)',
      'will-change:transform,opacity',
    ].join(';');
    h.innerHTML = heart;
    document.body.appendChild(h);
    const dx = (Math.random() * 2 - 1) * 30;
    const rise = 48 + Math.random() * 56;
    const rot = (Math.random() * 2 - 1) * 28;
    h.animate(
      [
        { transform: 'translate(0,0) scale(.5)', opacity: 0 },
        { transform: `translate(${dx * 0.35}px,${-rise * 0.4}px) scale(1.05)`, opacity: 1, offset: 0.35 },
        { transform: `translate(${dx}px,${-rise}px) scale(1.45) rotate(${rot}deg)`, opacity: 0 },
      ],
      {
        duration: 980 + Math.random() * 460,
        delay: i * 60,
        easing: 'cubic-bezier(.25,.6,.35,1)',
        fill: 'forwards',
      },
    );
    setTimeout(() => h.remove(), 2000);
  }
}

async function toggleFav() {
  if (!current) return;
  const mark = document.getElementById('paper-fav');
  const wasOn = Boolean(mark && mark.dataset.on === 'true');
  const { added } = await toggleFavorite(current);
  if (wasOn && !added) burstFav();
  else if (!wasOn && added) heartsFav();
  paintFavState(added);
  toast(added ? '已收藏' : '已取消收藏');
}

function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, 1500);
}

/**
 * 打开站内页面（历史 / 设置）。网页版统一开新标签，别把当前这首换掉；
 * 扩展里 tabs.create 同样是新标签，行为一致。
 */
function openPage(page) {
  const url = chrome.runtime.getURL(page);
  if (location.protocol.startsWith('http')) window.open(url, '_blank', 'noopener');
  else chrome.tabs.create({ url });
}

/* 网页版没法调用别的扩展，这两个按钮改成引导去仓库 */
const EXT_REPO = {
  shijian: 'https://github.com/clytiee/shijian',
  yaji: 'https://github.com/clytiee/yaji',
};

const EXT_TIP = {
  shijian: '网页版无法直接调用浏览器扩展，请安装「时见」扩展后，返回本页，使用扩展进行打印。\n\n现在跳转到扩展主页吗？',
  yaji: '网页版无法直接调用浏览器扩展，请安装「雅集」扩展后，返回本页，使用扩展进行摘录。\n\n现在跳转到扩展主页吗？',
};

/** 网页版时拦下按钮并给出仓库入口；扩展里返回 false 走原逻辑 */
function askRepoIfWeb(name) {
  if (!location.protocol.startsWith('http')) return false;
  if (confirm(EXT_TIP[name])) window.open(EXT_REPO[name], '_blank', 'noopener');
  return true;
}

function syncNoteBtn() {
  const noteBtn = document.querySelector('[data-act="note"]');
  const noteEl = card.querySelector('.note');
  // 窄屏（手机）永远不给赏析：按钮收起来，已经展开的也立刻合上
  if (isNarrow()) {
    if (noteEl) noteEl.classList.remove('open');
    noteBtn.hidden = true;
    return;
  }
  const noteOpen = Boolean(noteEl && noteEl.classList.contains('open'));
  noteBtn.hidden = !noteEl;              // 没渲染出赏析就不给按钮
  noteBtn.textContent = noteOpen ? '收起' : '赏析';
  noteBtn.dataset.on = String(noteOpen);

  // 竖排时赏析挂在按钮正下方：按按钮的实际位置定位
  if (noteBtn && !noteBtn.hidden) {
    const rect = noteBtn.getBoundingClientRect();
    const root = document.documentElement.style;
    root.setProperty('--note-top', Math.round(rect.bottom + 8) + 'px');
    root.setProperty('--note-left', Math.round(rect.left) + 'px');
  }

  // 展开态写回设置，换一首也保持一致（双击标题走的也是这里）
  if (noteEl && settings && settings.showNote !== noteOpen) {
    settings = { ...settings, showNote: noteOpen };
    saveSettings({ showNote: noteOpen });
  }
  // 「赏析」按钮在收藏星左边，显隐和「收起/赏析」字数都会把它推走，书签跟着重对齐
  requestAnimationFrame(placeFavMark);
}

let enterHandler = null;

/**
 * 换首入场动效：等排版定型（poem:fitted）后再挂。
 * 竖排会重建好几次 DOM，提前挂会重播动画、边算边闪。
 */
function playEnter() {
  if (enterHandler) {
    card.removeEventListener('poem:fitted', enterHandler);
    enterHandler = null;
  }
  const mode = settings.enterEffect || 'lines';
  if (mode === 'off') return;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  enterHandler = () => {
    card.removeEventListener('poem:fitted', enterHandler);
    enterHandler = null;
    const paper = card.querySelector('.paper');
    if (!paper || !paper.querySelector('.body')) return;
    if (mode === 'lines') {
      const nodes = [...paper.querySelectorAll('.head, .body .clause, .gloss')];
      if (!nodes.length) return;
      // 按视觉阅读顺序编号：竖排从右往左，横排从上往下
      const v = card.dataset.orient === 'v';
      const rect = nodes.map(el => [el, el.getBoundingClientRect()]);
      rect.sort((a, b) => (v
        ? (b[1].left - a[1].left) || (a[1].top - b[1].top)
        : (a[1].top - b[1].top) || (a[1].left - b[1].left)));
      rect.forEach(([el], i) => el.style.setProperty('--i', String(i)));
      // 按总时长反推步长：短诗放慢、长诗封顶，两三句不会一闪而过
      const n = rect.length;
      const dur = 420;
      const step = Math.max(45, Math.min(160, Math.round((900 - dur) / Math.max(1, n - 1))));
      paper.style.setProperty('--enter-step', step + 'ms');
      paper.style.setProperty('--enter-dur', dur + 'ms');
    }
    paper.classList.remove('enter-lines', 'enter-scroll');
    void paper.offsetWidth;   // 强制回流，同一首诗连着来两次也能重放
    paper.classList.add(mode === 'lines' ? 'enter-lines' : 'enter-scroll');
    // 卷轴用了 clip-path，播完必须摘掉，否则会裁掉纸面外溢的阴影与浮层
    paper.addEventListener('animationend', () => paper.classList.remove('enter-scroll'), { once: true });
  };
  card.addEventListener('poem:fitted', enterHandler);
}

let fadeTimer = 0;

function paint(item, { push }) {
  const changed = item.id !== paintedId;
  if (changed) {
    paintedId = item.id;
    // 历史先记，不等淡出结束：连点打断也不会漏记这一首
    if (push) {
      cursor = 0;
      // 记下写入 promise：紧接着点「上一首」时要等它落盘，否则会读到还没更新的列表
      lastPush = pushHistory(item);
    }
  }
  // 同首重绘（缩放、改版式）直接渲染，不做淡出也不播入场
  if (!changed) return paintNow(item, { enter: false });
  // 连点：上一轮还在淡出，立刻切过去，别让它再等一次 120ms
  if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = 0; }
  const paper = card.querySelector('.paper');
  const anim = (settings.enterEffect || 'lines') !== 'off'
    && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!anim || !paper || !paper.querySelector('.body')) return paintNow(item, { enter: true });
  // 旧纸面先淡出 120ms 再换，硬切会让新诗的入场显得突兀
  paper.classList.add('leaving');
  fadeTimer = setTimeout(() => {
    fadeTimer = 0;
    paintNow(item, { enter: true });
  }, 120);
}

/**
 * 告诉定位服务「这首诗在哪一片」。
 * 从分片读来的诗直接有分片记录；从历史里点开的诗这次会话没读过任何分片，
 * 就先问一次定位服务，问到再报——不阻塞任何渲染。
 */
function reportSeen(item) {
  const shard = shardFor(item.id);
  if (shard) {
    reportHit(item.id, item.poolKey, shard);
    return;
  }
  locate(item.id)
    .then(found => { if (found) reportHit(item.id, found.poolKey, found.shard); })
    .catch(() => {});
}

function paintNow(item, { enter }) {
  current = item;
  seen.add(item.id);
  // 记下这首诗来自哪个池、哪个分片：下次点开同一条链接能直奔那一片，
  // 网站上还会顺手报给定位服务，让分享出去的人也能一次命中
  if (item.poolKey) rememberPool(item.poolKey);
  reportSeen(item);
  syncWidth();
  // 重建前先摘掉上一首的动效类，避免新节点带着类一起重播
  const paperEl = card.querySelector('.paper');
  if (paperEl) paperEl.classList.remove('enter-lines', 'enter-scroll', 'leaving');
  // 全屏贴合时纸面高度就是内容高度，上限按视口算；其余档位沿用原来的留白比例
  const mhRatio = wmode === 'wide' ? 0.82 : (wmode === 'full' && fitOn ? 0.9 : 0.76);
  renderPoem(card, item, { ...layoutFor(settings, 'full') }, {
    maxHeight: Math.round(window.innerHeight * mhRatio),
    maxWidth: Math.round(window.innerWidth * 0.95),
  });
  syncTypesetFlag();
  // 换诗时若还按着 Ctrl，提示里的字数跟着更新
  if (countEl && !countEl.hidden) showWordCount(true);
  requestAnimationFrame(() => { refit(card); placeFavMark(); });
  syncNoteBtn();
  // 地址栏记下当前诗的 id：刷新后停在原处，也能直接分享这一首
  try {
    const search = '?id=' + encodeURIComponent(item.id);
    if (window.location.search !== search) {
      window.history.replaceState(null, '', window.location.pathname + search);
    }
  } catch { /* file:// 下个别环境不允许改地址，忽略 */ }
  isFavorite(item.id).then(v => paintFavState(v));
  // 只有换了一首诗才播入场；窗口缩放、改版式这类重绘不播
  if (enter) playEnter();
}

async function next() {
  const item = await pickPoem(index, settings, seen);
  if (!item) {
    card.querySelector('.paper').innerHTML = `<div class="empty">${await emptyReason(index, settings)}</div>`;
    return;
  }
  paint(item, { push: true });
}

/** 回看历史里更早的一首：不写历史，只移动游标 */
async function prev() {
  await lastPush;
  const history = await getHistory();
  const idx = cursor + 1;
  if (idx >= history.length) { toast('已经是最早一首了'); return; }
  cursor = idx;
  paint(history[idx], { push: false });
}

/** 飘落特效开关：'none' 关掉，其余是 petals.js 里的几种形状（雪花另走 snow.js）；切换时先停旧的再起新的 */
let stopFall = null;
let fallNow = null;
let plumNow = null;
const FALL_KINDS = ['snow', 'plum', 'ginkgo', 'maple'];
/** 读取生效的特效：fallEffect 优先，旧的 snowEffect 勾选兜底 */
function fallOf(s) {
  const v = s && s.fallEffect;
  if (FALL_KINDS.includes(v)) return v;
  return s && s.snowEffect === true ? 'snow' : 'none';
}
function syncFall(kind) {
  const cv = document.getElementById('snow');
  if (!cv) return;
  const want = FALL_KINDS.includes(kind) ? kind : 'none';
  const plumOn = settings?.snowPlum === true;
  if (want === fallNow && plumOn === plumNow) return;
  if (stopFall) { stopFall(); stopFall = null; }
  fallNow = want;
  plumNow = plumOn;
  cv.hidden = want === 'none';
  if (want === 'snow') stopFall = startSnow(cv, { plum: plumOn });
  else if (want !== 'none') stopFall = startFall(cv, want);
}

/* ---------- 窄屏：「更多」菜单 ---------- */
/*
 * 手机上仍按设置里的版式走（竖排读着更对味），
 * 这里只管把顶栏挤不下的图标收进「更多」菜单。桌面端完全不受影响。
 */
const NARROW_MQ = matchMedia('(max-width: 640px)');
const isNarrow = () => NARROW_MQ.matches;

const topActions = document.querySelector('.top-actions');
const moreBtn = topActions.querySelector('[data-act="more"]');
const moreMenu = document.getElementById('more-menu');
/* 顶栏只留换一首、收藏、版式、更多；其余搬进菜单 */
const KEEP_IN_BAR = new Set(['another', 'fav', 'layout', 'more']);
const HOME_ORDER = [...topActions.children];

function buildMoreMenu() {
  for (const el of [...topActions.children]) {
    if (el === moreBtn || KEEP_IN_BAR.has(el.dataset.act)) continue;
    if (el.id === 'typeset-flag') continue;   // 状态角标太小，手机上不占位
    const label = document.createElement('span');
    label.className = 'mm-label';
    label.textContent = el.title || '';
    el.appendChild(label);
    moreMenu.appendChild(el);
  }
}

function teardownMoreMenu() {
  for (const el of [...moreMenu.children]) {
    el.querySelector('.mm-label')?.remove();
    topActions.appendChild(el);
  }
  topActions.replaceChildren(...HOME_ORDER);   // 一次性还原到原来的位置
}

let moreNarrow = false;
function syncMoreMenu() {
  const narrow = isNarrow();
  if (narrow === moreNarrow) return;
  moreNarrow = narrow;
  moreBtn.hidden = !narrow;
  if (narrow) buildMoreMenu();
  else { teardownMoreMenu(); openMore(false); }
}

function openMore(open) {
  moreMenu.hidden = !open;
  moreBtn.dataset.on = String(open);
  moreBtn.setAttribute('aria-expanded', String(open));
}

moreBtn.addEventListener('click', e => {
  e.stopPropagation();
  openMore(moreMenu.hidden);
});
moreMenu.addEventListener('click', () => openMore(false));
document.addEventListener('click', e => {
  if (moreMenu.hidden) return;
  if (moreMenu.contains(e.target) || moreBtn.contains(e.target)) return;
  openMore(false);
});

async function boot() {
  // 网站版：先看一眼云端有没有更新的设置，有就覆盖本地并重载（很快，离线直接跳过）
  await syncOnBoot(applyRemoteSettings);
  // 再把云端的历史 / 收藏并进来（纯增量，失败不影响首屏）
  syncLibraryOnBoot().catch(() => {});
  settings = await getSettings();
  syncMoreMenu();
  syncFall(fallOf(settings));
  applyBodySettings(settings, 'full');
  syncWidth();
  index = await loadIndex();
  registerCustomPools(await listCustomPools());
  await loadTunePatterns();
  await loadShuowen();

  if (wantId) {
    const history = await getHistory();
    const hit = history.find(h => h.id === wantId);
    if (hit) {
      const at = history.findIndex(h => h.id === hit.id);
      // 不在历史里时游标置 -1，"上一首"才会从最新的那条开始
      cursor = at >= 0 ? at : -1;
      paint(hit, { push: false });
      return;
    }
    // 网站版先问一句服务端：能直接递诗就省掉"先拉一个随机分片垫场"，
    // 通常几十毫秒；扩展里这一步立即返回 null，不影响原来的流程。
    const quick = await quickFetch(wantId);
    if (quick) {
      cursor = -1;
      paint(quick, { push: false });
      return;
    }
    // 本地没有这条记录（多半是别人分享来的链接）：
    // 先出一首诗，别把人晾在「载入中」，后台再去找指定那一首，
    // 找到就换过来——但用户已经自己翻页了就别打扰。
    await next();
    const atStart = paintedId;
    findById(index, wantId, { recent: await getRecentPools() })
      .then(found => {
        if (!found) return;
        if (paintedId !== atStart) return;
        cursor = -1;
        paint(found, { push: false });
      })
      .catch(() => {});
    return;
  }
  const history = await getHistory();
  history.slice(0, 30).forEach(h => seen.add(h.id));
  await next();

  // 跨设备同步（仅扩展版）：先一次性把本机已有历史种子推进 outbox（仅首次），
  // 再拉取对方 sync 上的 ID 列表，本地缺正文的条目后台补全。
  // 网页版 shim 的 storage.sync 就是本机 localStorage，跑这套等于自己写自己读；
  // 历史/收藏改由 boot 开头的 syncLibraryOnBoot 走同步码云端。
  // 不 await——首屏已经画出来了，同步慢慢跑，不挡读诗。
  if (!canSync) {
    (async () => {
      await seedHistoryOnce().catch(() => {});
      await reconcileFromSync().catch(() => {});
    })();
  }
}

/** 从 sync 拉取精简 ID，用本地诗库反查补全缺失的历史/收藏。 */
async function reconcileFromSync() {
  const jobs = [
    ['history', async id => findById(index, id)],
    ['favorites', async id => findById(index, id)],
  ];
  for (const [key, findOne] of jobs) {
    try {
      const { ids, missing, outboxes, enabled } = await pullIds(key);
      if (!enabled || !outboxes.length) continue;
      // 只补最近 200 条：更早的按需查，避免启动时全池扫描几千次
      const batch = missing.slice(0, 200);
      await fillMissing(key, batch, findOne);
      // 消费掉已处理的 ID；补全失败的留在 outbox 里，下次再试
      const done = new Set(batch);
      const current = key === 'history' ? await getHistory() : await getFavorites();
      const succeeded = current.filter(h => done.has(h.id)).map(h => h.id);
      await consumeIds(outboxes, succeeded);
    } catch (e) { /* 单项失败继续下一项 */ }
  }
}

/* ---------- 版式浮层 ---------- */
const panel = document.getElementById('layout-panel');
const lp = id => document.getElementById(id);
let fontsLoaded = false;

const LP_FIELDS = [
  ['lp-fs-title', 'fullFontSizeTitle', 'num'],
  ['lp-fs-body', 'fullFontSizeBody', 'num'],
  ['lp-lh', 'fullLineHeight', 'num'],
  ['lp-align', 'fullAlign', 'text'],
  ['lp-valign', 'fullVAlign', 'text'],
  ['lp-font-body', 'fullFontBody', 'text'],
  ['lp-font-title', 'fullFontTitle', 'text'],
];

function fillPanel() {
  for (const [id, key] of LP_FIELDS) {
    const v = settings[key];
    const empty = v === undefined || v === null || v === '' || Number(v) === 0;
    lp(id).value = empty ? '' : String(v);
  }
  // 水平对齐、垂直对齐留空即「默认」，跟随设置页的全局值
  lp('lp-gloss').checked = settings.showGloss !== false;
  lp('lp-gloss-click').checked = settings.glossClick !== false;
  // 老设置里没这个键就是开启，不必往 DEFAULT_SETTINGS 里补默认值
  lp('lp-hover-search').checked = settings.hoverSearch !== false;
  syncGlossClickRow();
}

/* 空着的时候（= 跟随默认档位），原生步进会从 min=10 起步。
 * 把输入框先填成「当前实际渲染的字号」，加减才是从默认值往上往下走。 */
function seedSizeInputs() {
  for (const [id, sel] of [['lp-fs-body', '.card .body'], ['lp-fs-title', '.card .title']]) {
    const el = lp(id);
    if (!el) continue;
    const seed = () => {
      if (el.value !== '') return;
      const t = document.querySelector(sel);
      if (!t) return;
      const px = Math.round(parseFloat(getComputedStyle(t).fontSize));
      if (Number.isFinite(px) && px > 0) el.value = String(px);
    };
    el.addEventListener('focus', seed);
    el.addEventListener('pointerdown', seed);
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') seed();
    });
  }
}
seedSizeInputs();

/** 注音整块关掉时「点击单字注音」无从生效：置灰、禁点 */
function syncGlossClickRow() {
  const on = lp('lp-gloss').checked;
  const row = lp('lp-gloss-click-row');
  lp('lp-gloss-click').disabled = !on;
  row.dataset.off = on ? '' : '1';
  row.title = on ? '' : '先开启生僻字注音';
}

async function applyLayout(key, raw, type) {
  let value;
  if (type === 'bool') value = Boolean(raw);
  else if (type === 'text') value = String(raw).trim();
  else if (key === 'fullLineHeight') {
    const n = Number(raw);
    value = Number.isFinite(n) && n > 0 ? Math.max(1.2, Math.min(3, Math.round(n * 10) / 10)) : 0;
  } else {
    const n = Number(raw);
    value = Number.isFinite(n) && n > 0 ? n : 0;
  }
  settings = await saveSettings({ [key]: value });
  applyBodySettings(settings, 'full');
  if (current) requestAnimationFrame(() => paint(current, { push: false }));
}

function fillFontDatalist(names) {
  const list = lp('lp-fonts');
  if (!list) return;
  list.textContent = '';
  for (const n of names.slice(0, 300)) {
    const o = document.createElement('option');
    o.value = n;
    list.appendChild(o);
  }
}

async function loadFonts() {
  if (fontsLoaded || !window.queryLocalFonts) return;
  fontsLoaded = true;
  // 设置页扫过的字体列表存在 chrome.storage.local，命中就不必再向用户要一次权限
  try {
    const got = await chrome.storage.local.get('fontCache');
    const c = got && got.fontCache;
    if (c && Array.isArray(c.faces) && c.faces.length) {
      fillFontDatalist(c.faces.map(f => f.fullName));
      return;
    }
  } catch (e) { /* 读不到就当没缓存 */ }
  try {
    const fonts = await window.queryLocalFonts();
    const cjk = /^[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
    const seenFaces = new Map();
    for (const f of fonts) {
      const n = f.fullName || f.family;
      if (!n) continue;
      const k = String(n).toLowerCase();
      if (!seenFaces.has(k)) seenFaces.set(k, { family: String(f.family || n), fullName: String(n) });
    }
    const faces = [...seenFaces.values()].sort((a, b) =>
      (cjk.test(a.fullName) === cjk.test(b.fullName) ? a.fullName.localeCompare(b.fullName, 'zh-Hans-CN')
        : (cjk.test(a.fullName) ? -1 : 1)));
    fillFontDatalist(faces.map(f => f.fullName));
    try { await chrome.storage.local.set({ fontCache: { faces, at: Date.now() } }); } catch (e) { /* 存不上不影响 */ }
  } catch { /* 用户拒绝授权就只留默认 */ }
}

function togglePanel(open) {
  panel.hidden = !open;
  const btn = document.querySelector('[data-act="layout"]');
  btn.dataset.on = String(open);
  if (open) { fillPanel(); loadFonts(); }
}

for (const [id, key, type] of LP_FIELDS) {
  if (id === 'lp-lh') continue;
  lp(id).addEventListener('change', e => applyLayout(key, e.target.value, type));
}

/* 行高：空值（默认）时点上下箭头会从 min 起步，改为从当前版式默认行高开始 */
let lhEmptyInPanel = true;
const panelDefaultLh = () => (settings.orient === 'h' ? 2.05 : 2.2);
lp('lp-lh').addEventListener('focus', () => { lhEmptyInPanel = !lp('lp-lh').value.trim(); });
lp('lp-lh').addEventListener('change', e => {
  const raw = e.target.value.trim();
  if (lhEmptyInPanel || !raw) {
    lhEmptyInPanel = false;
    const d = panelDefaultLh();
    e.target.value = String(d);
    applyLayout('fullLineHeight', String(d));
    return;
  }
  applyLayout('fullLineHeight', raw);
});
lp('lp-lh').addEventListener('blur', () => { lhEmptyInPanel = true; });

/* 注音开关：只切正文后那块，正文与排版不动 */
lp('lp-gloss').addEventListener('change', e => {
  syncGlossClickRow();
  applyLayout('showGloss', e.target.checked, 'bool');
});
/* 点击单字注音：只切「点正文加反切」这个交互，注音块本身照旧显示 */
lp('lp-gloss-click').addEventListener('change', e => applyLayout('glossClick', e.target.checked, 'bool'));
/* 快捷搜索：关掉后标题/作者/首句不再挂悬浮按钮，划词浮层也不再出现。
   正在显示的划词按钮先收掉，applyLayout 重绘时 render.js 会按 body 标记跳过创建 */
lp('lp-hover-search').addEventListener('change', e => {
  if (!e.target.checked) hideSelSearch();
  applyLayout('hoverSearch', e.target.checked, 'bool');
});

document.addEventListener('click', e => {
  if (panel.hidden) return;
  if (panel.contains(e.target) || e.target.closest('[data-act="layout"]')) return;
  togglePanel(false);
});

// 双击标题也会展开/收起赏析，同步按钮文案与开启态
card.addEventListener('dblclick', () => setTimeout(syncNoteBtn, 0));

// 悬停标题会浮出来源标签；单击标题复制该来源（双击时浏览器仍会先派发一次单击，只复制一次）
card.addEventListener('click', async (e) => {
  if (e.detail !== 1) return;
  const title = e.target.closest('.title[data-pool]');
  if (!title) return;
  const src = String(title.dataset.pool || '').trim();
  if (!src) return;
  try {
    await navigator.clipboard.writeText(src);
    toast(`已复制来源：${src}`);
  } catch {
    toast('复制来源失败');
  }
});

// 设置页改雪花开关后立刻生效，不必刷新
chrome.storage.onChanged.addListener((changes, area) => {
  const next = (area === 'local' || area === 'sync') && changes && changes.settings && changes.settings.newValue;
  if (next && settings) {
    settings = { ...settings, ...next };
    syncFall(fallOf(settings));
  }
  // 另一台设备更新了历史/收藏 → 后台补齐本地缺失的条目（仅扩展版有跨设备 sync 区）
  if (!canSync && area === 'sync' && index) reconcileFromSync().catch(() => {});
});

// 页面隐藏时把待写的 sync 数据刷出去（仅扩展版；网页版 shim 的 sync 就是本机 localStorage）
document.addEventListener('visibilitychange', () => {
  if (!canSync && document.visibilityState === 'hidden') flushSync().catch(() => {});
});

// 窗口变化时重新把赏析贴回按钮下方
window.addEventListener('resize', () => {
  if (card.querySelector('.note')) syncNoteBtn();
  requestAnimationFrame(() => { refit(card); placeFavMark(); });
});

// 手机上右下角的圆形「下一首」：固定浮在纸面上，点一下换一首
const fabNext = document.getElementById('fab-next');
fabNext?.addEventListener('click', async () => {
  if (!current) return;
  await next();
});

// 委托挂在 topbar 而不是 top-actions：窄屏时按钮会搬进同级的「更多」菜单里
document.querySelector('.topbar').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn || !current) return;
  const act = btn.dataset.act;
  if (!act) return;

  if (act === 'another') await next();
  else if (act === 'prev') await prev();
  else if (act === 'copy') {
    await copyAll();
  } else if (act === 'fav') {
    await toggleFav();
  } else if (act === 'note') {
    if (isNarrow()) return;            // 窄屏不提供赏析
    const note = card.querySelector('.note');
    if (!note) return;
    note.classList.toggle('open');
    syncNoteBtn();
  } else if (act === 'shot') {
    try {
      const res = await shootPaper(card, current.title, settings, { author: current.author, dynasty: current.dynasty });
      toast(res || '截图失败');
    } catch (err) {
      toast(`截图失败：${String(err?.message || err).slice(0, 40)}`);
    }
  } else if (act === 'print') {
    if (askRepoIfWeb('shijian')) return;
    await printCurrent();
  } else if (act === 'yaji') {
    if (askRepoIfWeb('yaji')) return;
    await excerptToYaji();
  } else if (act === 'history') {
    openPage('history.html');
  } else if (act === 'settings') {
    // 扩展里选项页本身就是独立标签；网页版必须显式开新标签，否则会顶掉正在读的诗
    if (location.protocol.startsWith('http')) openPage('settings.html');
    else chrome.runtime.openOptionsPage();
  } else if (act === 'layout') {
    togglePanel(panel.hidden);
  } else if (act === 'wide') {
    // 三态循环：默认 → 大纸 → 全屏 → 默认。
    // 点它一律退出贴合，否则贴合着的时候按下去纸宽不变，看着像没反应
    fitOn = false;
    wmode = wmode === '' ? 'wide' : wmode === 'wide' ? 'full' : '';
    saveWidth();
    syncWidth();
    paint(current, { push: false });
  } else if (act === 'fit') {
    fitOn = !fitOn;
    saveWidth();
    syncWidth();
    paint(current, { push: false });
  }
});

/* ---------- Ctrl+点击标题 → 断行分阕标注页 ---------- */
const TUNE_PAGE = 'file:///C:/Users/dingy/Documents/GitHub/random_poem/scripts/tune-stanzas.html';
document.querySelector('.brand').addEventListener('click', async e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  try {
    if (globalThis.chrome?.tabs?.create) await chrome.tabs.create({ url: TUNE_PAGE });
    else window.open(TUNE_PAGE, '_blank');
  } catch (err) {
    toast('打不开标注页：' + String(err?.message || err).slice(0, 40));
  }
});

/* ---------- 搜索 ---------- */
const qEl = document.getElementById('q');
const qPanel = document.getElementById('qpanel');
const qBox = document.getElementById('search');
const qCountEl = document.getElementById('qcount');
let qRows = [];       // { id, title, author, dynasty, first, hit, item? }
let qToken = 0;
let qKey = '';        // 上次检索的关键字（分词后按空格拼回），用来判断结果能不能直接复用
let qNote = '';       // 面板底部那行说明，重新聚焦恢复时一并带回
let qScroll = 0;      // 关闭时的滚动位置，恢复时放回去
let qCountText = '';  // 框内计数的最新文案，面板收起后留着，重新聚焦时原样贴回
let qCountAt = 0;     // 上次刷计数的时刻（全文逐条命中时节流用）
// 关键字统一由 shared/search.js 的 parseQuery 分词，这里不再自己抽汉字

/** 检索缓存键：id 单列一个命名空间（# 开头），汉字词按分词结果拼回。
 *  聚焦时能不能直接复用上次结果、换了关键字要不要重置滚动，都靠它判断。 */
function queryKeyOf(raw) {
  const pid = parsePoemId(raw);
  return pid ? '#' + pid : parseQuery(raw).join(' ');
}

/** 框内右侧的结果条数；传空串收起。数字带省略号=还在扫，带 + =已达上限 */
function setQCount(text) {
  qCountText = text || '';
  if (!qCountEl) return;
  if (!qCountText) {
    qCountEl.hidden = true;
    qBox.dataset.count = '';
    return;
  }
  qCountEl.textContent = qCountText;
  qCountEl.hidden = false;
  qBox.dataset.count = '1';
}

/** 全文扫描每命中一条都会调它，逐条改 DOM 没必要：150ms 内最多刷一次，收尾再强制对齐 */
function setQCountSoon(text) {
  const now = Date.now();
  if (now - qCountAt < 150) return;
  qCountAt = now;
  setQCount(text);
}

function closeQ() {
  // 只在面板确实开着时记滚动位置：关第二次时 DOM 已清空，scrollTop 是 0，
  // 记下来会把上一次的真位置覆盖掉
  if (!qPanel.hidden) qScroll = qPanel.scrollTop;
  qPanel.hidden = true;
  qPanel.textContent = '';
  // 结果缓存故意留着：重新聚焦时直接重绘一遍，不用重跑检索
  // （重跑会清空列表再逐条重建，滚动位置和选中项都丢，全文扫描还要白跑一趟）
  const clr = document.getElementById('qclear');
  if (clr) clr.hidden = !qEl.value;
  // 只收起，不清文案：同一关键字重新聚焦时要原样贴回来
  if (qCountEl) { qCountEl.hidden = true; qBox.dataset.count = ''; }
}

function qParts() {
  let list = qPanel.querySelector('.qlist');
  let foot = qPanel.querySelector('.qfoot');
  if (!list) {
    qPanel.textContent = '';
    list = document.createElement('div');
    list.className = 'qlist';
    foot = document.createElement('div');
    foot.className = 'qn qfoot';
    qPanel.append(list, foot);
  }
  return { list, foot };
}

/** 取一首诗正文的第一句（截到第一个逗号/句号，过长再截断） */
function firstLineOf(item) {
  const first = String((item && item.lines && item.lines[0]) || '').trim();
  if (!first) return '';
  const cut = first.search(/[，。；？！,.;]/);
  const line = cut > 0 ? first.slice(0, cut) : first;
  return line.length > 40 ? line.slice(0, 40) + '…' : line;
}

/** 结果第二行：包含关键字的那一句（去标点后匹配）。
 *  多词时优先取一句里全命中的；作者名这类词只出现在标题/作者里，退一步取命中任一句的。 */
function stripPunct(s) {
  return String(s || '').replace(/[\s，。；：？！、“”‘’（）《》〈〉·…、—,.;:?!"'()<>\[\]]/g, '');
}
function hitLineOf(item, key) {
  const keys = (Array.isArray(key) ? key : [key]).map(stripPunct).filter(Boolean);
  if (!keys.length) return '';
  const lines = (item && item.lines) || [];
  const flat = lines.map(stripPunct);
  let idx = flat.findIndex(l => keys.every(k => l.includes(k)));
  if (idx < 0) idx = flat.findIndex(l => keys.some(k => l.includes(k)));
  return idx >= 0 ? firstLineOf({ lines: [lines[idx]] }) : '';
}

/** 集子名贴在标题行右端。超过 6 字干脆不显示——下拉只有一行的宽度，
 *  让它撑开或截断都会把标题挤成省略号，宁可留白 */
function setRowColl(r, name) {
  const n = String(name || '').trim();
  if (!r.coll) return;
  r.collName = n;
  if (!n || [...n].length > 6) {
    r.coll.textContent = '';
    r.coll.hidden = true;
    return;
  }
  r.coll.textContent = n;
  r.coll.hidden = false;
}

function qRowEl(r, idx) {
  const b = document.createElement('button');
  b.className = 'qi';
  b.dataset.i = String(idx);
  r.el = b;
  // 标题行做成一排：标题（可省略）→ 作者·朝代 → 集子名（靠右）
  const headRow = document.createElement('div');
  headRow.className = 'qi-head';
  const head = document.createElement('b');
  head.textContent = r.title || '（无题）';
  // 只有词（有词牌）才在标题后接第一句；诗不接
  if (r.isCi && r.first) head.textContent += ' ' + r.first;
  r.head = head;
  headRow.appendChild(head);
  const sub = [r.author, r.dynasty].filter(Boolean).join('·');
  if (sub) {
    const sp = document.createElement('span');
    sp.className = 'qi-sub';
    sp.textContent = sub;
    headRow.appendChild(sp);
  }
  const coll = document.createElement('span');
  coll.className = 'qi-coll';
  coll.hidden = true;
  r.coll = coll;
  headRow.appendChild(coll);
  b.appendChild(headRow);
  // 索引已带集子名；缺集子的旧条目由回查诗库后补上；全文命中那边已经带着了
  if (r.collection) setRowColl(r, r.collection);
  // 第二行：命中句；只在标题/作者里命中（正文没有该关键字）时，诗补上正文第一句，词第一行已有就不重复
  const second = r.hit || (r.first && !r.isCi ? r.first : '');
  if (second) {
    const em = document.createElement('em');
    em.textContent = second;
    b.appendChild(em);
    r.em = em;
  }
  return b;
}

/** 全量重绘（新关键字时用） */
function paintQ(note) {
  const { list, foot } = qParts();
  list.textContent = '';
  if (!qRows.length) {
    const d = document.createElement('div');
    d.className = 'qn';
    d.textContent = '暂无匹配';
    list.appendChild(d);
  }
  qRows.slice(0, 60).forEach((r, i) => list.appendChild(qRowEl(r, i)));
  qNote = note || '';
  foot.textContent = qNote;
  qPanel.hidden = !qRows.length && !note;
}

/** 增量追加（全文扫描陆续命中时用，不打断滚动） */
function appendQ(r) {
  // 面板已经关掉了就别再往屏幕上塞：数据照样留在 qRows 里，下次聚焦时重绘能看见
  if (qPanel.hidden) return null;
  const { list, foot } = qParts();
  const empty = list.querySelector('.qn:not(.qfoot)');
  if (empty) empty.remove();
  if (qRows.length <= 60) list.appendChild(qRowEl(r, qRows.length - 1));
  qPanel.hidden = false;
  return foot;
}

function setFoot(text) {
  const { foot } = qParts();
  qNote = text;
  foot.textContent = text;
}

/** 搜索结果补正文：索引里只有标题/作者，正文按 id 回查诗库 */
async function fillFirstLines(rows, token, key) {
  if (!index) index = await loadIndex();
  for (const r of rows) {
    if (token !== qToken) return;
    if (r.first) continue;
    const item = await findById(index, r.id).catch(() => null);
    if (token !== qToken) return;
    if (item && !r.collection) { r.collection = item.collection; setRowColl(r, item.collection); }
    const first = firstLineOf(item);
    const hit = hitLineOf(item, key);
    if (!first && !hit) continue;
    r.first = first;
    r.hit = hit;
    if (r.head) r.head.textContent = (r.title || '（无题）') + (r.isCi && first ? ' ' + first : '');
    const second = hit || (first && !r.isCi ? first : '');
    if (second) {
      if (r.em) r.em.textContent = second;
      else if (r.el) {
        const em = document.createElement('em');
        em.textContent = second;
        r.el.appendChild(em);
        r.em = em;
      }
    }
  }
}

async function runSearch() {
  const raw = qEl.value.trim();
  const token = ++qToken;
  if (!raw) { closeQ(); return; }
  // 只有整串长得像诗 id（定长 10 位十六进制）才按 id 精确查；
  // 其余按空格/标点分词成汉字关键字，拼音、英文、标点一律剔除，无汉字就不扫库。
  // 保留分隔信息当缓存键，「李白」与「李 白」算两次不同的检索
  const pid = parsePoemId(raw);
  const parts = pid ? [] : parseQuery(raw);
  if (!pid && !parts.length) { setQCount(''); return; }
  const q = queryKeyOf(raw);

  // 换了关键字就是另一屏结果：面板在关闭时把上一次的 scrollTop 记在元素上，
  // 重建列表后高度够就原样停在半中间，新词的第一屏于是从旧词滚到的地方开始。
  // 旧词滚到哪儿、点了哪条，都不该带到新词上
  const fresh = q !== qKey;
  if (fresh) {
    qScroll = 0;
    qPanel.scrollTop = 0;
  }

  // 首次检索要先载入十多兆的索引，这一两秒里什么都不显示等于「点了没反应」。
  // 先开面板挂一句提示，等索引好了 paintQ 会把它换掉
  if (!searchIndexReady()) {
    qRows = [];
    qNote = '';
    setQCount('');
    qPanel.textContent = '';
    const tip = document.createElement('div');
    tip.className = 'qn';
    tip.textContent = '索引载入中…';
    qPanel.appendChild(tip);
    qPanel.hidden = false;
  }

  await loadSearchIndex();
  if (token !== qToken) return;

  // id 只可能命中一条：索引里就有标题/作者，先出面板，再异步回查分片补首句和集子名。
  // 不扫全文，也不把 id 当汉字词去碰正文——只有 id 才走这条精确匹配
  if (pid) {
    const e = findIndexById(pid);
    const rows = e
      ? [{ id: e.i, title: e.t, author: e.a, dynasty: e.d, collection: e.c || '', first: '', hit: '', isCi: Boolean(e.r) }]
      : [];
    qRows = rows;
    qKey = q;
    setQCount(rows.length ? '1 条' : '0 条');
    paintQ(rows.length ? '按 ID 精确匹配' : '没有这个 ID');
    if (fresh) qPanel.scrollTop = 0;
    if (rows.length) fillFirstLines(rows, token, []);
    return;
  }

  const quick = quickSearch(parts);
  const quickRows = quick.map(e => ({ id: e.i, title: e.t, author: e.a, dynasty: e.d, collection: e.c || '', first: '', hit: '', isCi: Boolean(e.r) }));
  qRows = quickRows;
  qKey = q;
  const seen = new Set(qRows.map(r => r.id));

  const canFull = parts.join('').length >= 2;
  // 索引命中先亮一次；还要扫全文就先挂省略号，表示这不是最终数
  qCountAt = 0;
  setQCount(canFull ? `${qRows.length}…` : `${qRows.length} 条`);
  paintQ(canFull ? '全文检索中…' : '再多输入一个字，可搜正文');
  // 面板隐藏着设 scrollTop 不一定落得住，显示之后（paintQ 末尾）再压一次
  if (fresh) qPanel.scrollTop = 0;
  fillFirstLines(quickRows, token, parts);
  if (!canFull) return;

  fullSearch(parts, item => {
    if (token !== qToken || seen.has(item.id)) return;
    seen.add(item.id);
    qRows.push({
      id: item.id,
      item,
      title: item.title,
      author: item.author,
      dynasty: item.dynasty,
      collection: item.collection,
      first: firstLineOf(item),
      hit: hitLineOf(item, parts),
      isCi: Boolean(item.rhythmic) || item.genre === '词',
    });
    appendQ(qRows[qRows.length - 1]);
    setQCountSoon(`${qRows.length}…`);
  }, () => token === qToken)
    .then(done => {
      if (token !== qToken) return;
      setQCount(done ? `${qRows.length} 条` : `${qRows.length}+ 条`);
      if (done) setFoot('共 ' + qRows.length + ' 条，已扫完全库');
      else setFoot('共 ' + qRows.length + ' 条（全文命中已达 40 条上限，未扫完）');
    })
    .catch(() => {
      if (token !== qToken) return;
      setQCount(`${qRows.length} 条`);
      setFoot('全文检索中断');
    });
}

let qTimer = 0;
let composing = false;   // IME 组字中：框里是拼音字母，先不搜，等上屏
const qClear = document.getElementById('qclear');
qEl.addEventListener('compositionstart', () => { composing = true; });
qEl.addEventListener('compositionend', () => {
  composing = false;
  // 有些输入法（如微软拼音）组字期间就派发 input，上屏后不一定再补一次，这里补扫最终文本
  clearTimeout(qTimer);
  qTimer = setTimeout(runSearch, 120);
});
qEl.addEventListener('input', () => {
  qClear.hidden = !qEl.value;
  if (composing) return;
  clearTimeout(qTimer);
  qTimer = setTimeout(runSearch, 220);
});

qClear.addEventListener('click', () => {
  qEl.value = '';
  qClear.hidden = true;
  qToken++;
  setQCount('');
  closeQ();
  qEl.focus();
});

qEl.addEventListener('focus', () => {
  const q = queryKeyOf(qEl.value);
  if (!q || q !== qKey) return;
  // 关键词还是上次那个，就把结果直接画回来，不重跑检索：
  // 重跑等于清空列表再逐条重建，滚动位置丢了，全文扫描还要白走一遍。
  // 框里有字但不是这次会话搜过的东西（例如浏览器恢复了上次的输入），
  // 也一律不在聚焦时自动开搜——要搜就再敲一个字，或者按回车
  if (qRows.length || qNote) {
    paintQ(qNote);
    qPanel.scrollTop = qScroll;
    // 计数跟着结果一起回来，不必重算
    if (qCountText) setQCount(qCountText);
  }
});

qEl.addEventListener('keydown', e => {
  if (e.isComposing) return;   // 组字中的回车/方向键是选字，不当成确认搜索
  if (e.key === 'Escape') { qEl.value = ''; closeQ(); qEl.blur(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const first = qPanel.querySelector('.qi');
    if (first) first.click();
    // 面板没开而框里有字（聚焦不再自动检索了），回车才是「开始搜」的那一下
    else if (qPanel.hidden) runSearch();
  }
});

qPanel.addEventListener('click', async e => {
  const btn = e.target.closest('.qi');
  if (!btn) return;
  const row = qRows[Number(btn.dataset.i)];
  if (!row) return;
  let item = row.item;
  if (!item) item = await findById(index, row.id);
  if (!item) { toast('没找到这首'); return; }
  // 只收起面板，搜索词和结果都留着：读完想再点旁边那条，碰一下输入框就回到原处
  closeQ();
  seen.clear();          // 让刚搜到的这首不算"最近读过"，之后仍可能被随机到
  paint(item, { push: true });
});

document.addEventListener('click', e => {
  // 用派发时的路径判断，不用 contains：点搜索结果时面板 DOM 先被清空了，
  // 那时 e.target 已经脱离文档，contains 会误判成「点在面板外」再关一次
  if (!e.composedPath().includes(qBox)) closeQ();
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (settings?.darkMode === 'auto') applyBodySettings(settings, 'full');
});

/* 跨过 640px 这条线时决定图标留在顶栏还是收进菜单（版式本身不跟着变） */
NARROW_MQ.addEventListener('change', () => {
  syncMoreMenu();
  requestAnimationFrame(placeFavMark);   // 顶栏重排后收藏星换了位置
});

// 自定义字体到位后「换一首」等按钮宽度会变，收藏星跟着挪，书签再对一次
if (document.fonts?.ready) document.fonts.ready.then(() => placeFavMark()).catch(() => {});

/* ---------- 划词搜索：选中纸面文字后浮出放大镜，点开古诗文网 ---------- */
const selBtn = document.getElementById('sel-search');
const hanBtn = document.getElementById('han-btn');
const localBtn = document.getElementById('local-btn');
let selText = '';

function hideSelSearch() {
  selBtn.classList.remove('on');
  hanBtn.classList.remove('on');
  localBtn.classList.remove('on');
  selText = '';
}

function placeSelSearch() {
  // 快捷搜索关掉后，划词浮层（古诗文网 / 汉典 / 本地）不再出现
  if (settings?.hoverSearch === false) return hideSelSearch();
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hideSelSearch();
  const text = String(sel).trim();
  if (!text || text.length > 40) return hideSelSearch();
  const node = sel.anchorNode;
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  // 只在纸面正文上出现，输入框、搜索框里的选择不算
  if (!el || !el.closest('.paper')) return hideSelSearch();
  if (el.closest('input, textarea, [contenteditable="true"]')) return hideSelSearch();
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) return hideSelSearch();
  selText = text;
  const size = selBtn.offsetWidth || 22;
  const x = Math.min(Math.max(4, rect.left + rect.width / 2 - size / 2), window.innerWidth - size - 8);
  const y = Math.min(Math.max(4, rect.bottom + 4), window.innerHeight - size - 8);
  // 依次外排：本地搜索 → 古诗文网 → 汉典（单字时）。竖排往下、横排往右，贴边时整队翻向
  const vertical = card.dataset.orient === 'v';
  const gap = size + 4;
  const single = [...text].length === 1;
  const limit = vertical ? window.innerHeight : window.innerWidth;
  const base = vertical ? y : x;
  const dir = (base + gap * (single ? 3 : 2) + size > limit - 8) ? -1 : 1;
  const at = i => {
    const pos = Math.max(4, Math.min(base + dir * gap * i, limit - size - 8));
    return vertical ? { left: x, top: pos } : { left: pos, top: y };
  };

  // selBtn 的坐标接下来会被覆盖，先记下基准
  let p = at(0);
  localBtn.style.left = Math.round(p.left) + 'px';
  localBtn.style.top = Math.round(p.top) + 'px';
  localBtn.classList.add('on');

  p = at(1);
  selBtn.style.left = Math.round(p.left) + 'px';
  selBtn.style.top = Math.round(p.top) + 'px';
  selBtn.classList.add('on');

  hanBtn.classList.toggle('on', single);
  if (single) {
    p = at(2);
    hanBtn.style.left = Math.round(p.left) + 'px';
    hanBtn.style.top = Math.round(p.top) + 'px';
  }
}

document.addEventListener('mouseup', e => {
  if (selBtn.contains(e.target) || hanBtn.contains(e.target) || localBtn.contains(e.target)) return;
  setTimeout(placeSelSearch, 0);   // 等浏览器把选区落定
});
document.addEventListener('mousedown', e => {
  if (selBtn.contains(e.target) || hanBtn.contains(e.target) || localBtn.contains(e.target)) return;
  hideSelSearch();
});
document.getElementById('paper-fav').addEventListener('click', () => toggleFav());
window.addEventListener('scroll', hideSelSearch, { passive: true, capture: true });
// 按下按钮时别让选区先被清掉，否则 click 拿不到选中的文字
selBtn.addEventListener('mousedown', e => e.preventDefault());
hanBtn.addEventListener('mousedown', e => e.preventDefault());
localBtn.addEventListener('mousedown', e => e.preventDefault());
selBtn.addEventListener('click', () => {
  const text = selText || String(window.getSelection() || '').trim();
  if (!text) return;
  const w = window.open('https://www.gushiwen.cn/search.aspx?value=' + encodeURIComponent(text), '_blank');
  if (w) w.opener = null;
});
hanBtn.addEventListener('click', () => {
  const text = selText || String(window.getSelection() || '').trim();
  if ([...text].length !== 1) return;
  const w = window.open('https://zdic.net/hans/' + encodeURIComponent(text), '_blank');
  if (w) w.opener = null;
});
localBtn.addEventListener('click', () => {
  const text = selText || String(window.getSelection() || '').trim();
  if (!text) return;
  hideSelSearch();
  openLocalSearch(text);
});

/** 把关键词填进搜索框并立刻检索：划词、标题、首句的本地搜索入口都走这里 */
function openLocalSearch(text) {
  const q = String(text || '').trim();
  if (!q) return;
  qEl.value = q;
  // 这一下是「新的一次检索」，别让聚焦逻辑把上一次的缓存列表先画出来
  qKey = '';
  const clr = document.getElementById('qclear');
  if (clr) clr.hidden = false;
  qEl.focus();
  // 点击还在往上冒泡，document 上那个「点外面就收起」的监听随后会跑；
  // 放到下一轮再检索，画出来的结果才不会被它顺手收走
  setTimeout(() => { runSearch().catch(() => {}); }, 0);
}
// 卡片里的悬浮图标（render.js 创建）通过事件把关键词递进来，避免共享层反向依赖页面
document.addEventListener('poem:local-search', e => {
  if (e.detail && e.detail.q) openLocalSearch(e.detail.q);
});

/* ---------- 键盘：翻页 + 复制全文 / 打印 / 收藏 / 历史 ---------- */
const KEY_NEXT = new Set(['ArrowDown', 'ArrowRight', 'PageDown']);
const KEY_PREV = new Set(['ArrowUp', 'ArrowLeft', 'PageUp']);

async function copyAll() {
  if (!current) return;
  try {
    await navigator.clipboard.writeText(plainText(current));
    toast('已复制');
  } catch {
    toast('复制失败');
  }
}

document.addEventListener('keydown', e => {
  if (e.altKey) return;
  if (settings.shortcuts === false) return;   // 设置里关掉键盘快捷键
  const el = e.target;
  // 输入框、下拉、可编辑区里交给它们自己处理（搜索框、版式面板）
  if (el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
  // 原诗浮层、搜索结果面板开着时不接管
  if (origEl || !qPanel.hidden || !current) return;

  // 组合键：复制全文、打印、收藏、历史
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    if (key === 'c') {
      // 有选中文本就交给浏览器原生复制
      if (String(window.getSelection() || '').trim()) return;
      e.preventDefault();
      copyAll();
    } else if (key === 'p') {
      e.preventDefault();
      printCurrent().catch(() => {});
    } else if (key === 's') {
      e.preventDefault();
      toggleFav().catch(() => {});
    } else if (key === 'h') {
      e.preventDefault();
      openPage('history.html');
    }
    return;
  }

  // 单键：翻页
  const forward = KEY_NEXT.has(e.key);
  if (!forward && !KEY_PREV.has(e.key)) return;
  e.preventDefault();
  (forward ? next : prev)().catch(() => {});
});

boot().catch(err => {
  card.querySelector('.paper').innerHTML = `<div class="empty">${err.message}</div>`;
});

