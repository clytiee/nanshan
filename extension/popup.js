import { getSettings, getHistory, pushHistory, isFavorite, toggleFavorite, recentIds } from './shared/store.js';
import { loadIndex, pickPoem, registerCustomPools, emptyReason } from './shared/pick.js';
import { listCustomPools } from './shared/custom-pools.js';
import { applyBodySettings, renderPoem, plainText, poemGroups } from './shared/render.js';
import { loadTunePatterns, patternRowsFor } from './shared/tune-lines.js';
import { splitOverflowColumns, textExtent } from './shared/cut.js';
import { shootPaper } from './shared/shot.js';

const card = document.getElementById('card');
// 浮层纸面高度固定：renderPoem 排版结束时按内容写过内联 height/maxHeight，
// 在它广播 poem:fitted 的同一帧清掉，避免先缩成内容高再弹回 --paper-h
card.addEventListener('poem:fitted', () => {
  const paper = card.querySelector('.paper');
  if (!paper) return;
  paper.style.removeProperty('height');
  paper.style.removeProperty('max-height');
  clampTitle(paper);
});

/** 浮层位置有限：标题超过七个字就截断显示“…”，悬浮用原生提示看全名 */
const TITLE_MAX = 7;
function clampTitle(paper) {
  const t = paper.querySelector('.title');
  if (!t) return;
  const chars = [...t.textContent];
  if (chars.length <= TITLE_MAX) return;
  t.title = t.textContent;
  t.textContent = chars.slice(0, TITLE_MAX).join('') + '…';
  // 排版时可能为放长标题缩过字号，截断后交还给 CSS 档位，后面 fitPopupColumns 再按需缩
  t.style.removeProperty('font-size');
}
const toastEl = document.getElementById('toast');
let settings, index, current;
let cursor = 0;
const seen = new Set();

/** Chrome 弹窗上限 800×600；底部工具栏已并入顶部，高度放宽到 580 */
const CARD_MAX_W = 506;   // 固定宽，原上限 760 的三分之二
const CARD_MAX_H = 230;   // 固定纸面高，原 460 的一半

function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, 1500);
}

/** 竖排里一列的长度就是浮层的高度：某列字数太多会顶出纸面下沿，字被裁掉。
 *  标题缩小字号；正文靠换列——切点按标点优先级挑，逻辑在 shared/cut.js */

function fitPopupColumns() {
  if (settings.orient !== 'v') return;
  const paper = card.querySelector('.paper');
  if (!paper) return;

  const title = paper.querySelector('.title');
  if (title) {
    const cs = getComputedStyle(paper);
    const inner = paper.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    // 标题框是被拉伸到纸面高度的，看 offsetHeight 永远等于高度；要量文字本身占了多少
    let fs = parseFloat(getComputedStyle(title).fontSize) || 22;
    for (let i = 0; i < 8 && textExtent(title) > inner; i++) {
      fs = Math.max(13, fs - 1.5);
      title.style.fontSize = `${fs}px`;
    }
  }

  // 正文：顶出下沿的列，按标点优先级拆成多列；浮层里每列不超过 10 字
  splitOverflowColumns(paper);
}

const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
let paintToken = 0;

async function paintCurrent(item, { push }) {
  const token = ++paintToken;
  const paper = card.querySelector('.paper');
  // 换首：旧诗淡出 → 新诗淡入。用 WAAPI 控制，避免类切换时透明度跳回 1 造成闪帧
  const swap = current && current.id !== item.id && !reduceMotion();
  let out = null;
  if (swap) {
    out = paper.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' });
    await out.finished.catch(() => {});
    if (token !== paintToken) { out.cancel(); return; }   // 期间又换了，交给后一次
  }

  current = item;
  seen.add(item.id);
  const maxHeight = CARD_MAX_H;
  // 浮层不放注音区，也不接单字点注音：showGloss:false 会让 renderPoem 整块跳过
  renderPoem(card, item, { ...settings, showNote: false, showGloss: false }, { maxHeight, maxWidth: CARD_MAX_W });
  // 浮层高度固定为最大档，换首时纸面不跟着诗词长短伸缩
  card.dataset.size = 'l';
  // 宽度立刻定住，别等排版结束再撑开（renderPoem 开头会把内联宽度清空）
  applyPopupWidth();

  // 渲染完成立刻接着淡入，不等历史写入，避免中途停顿
  if (out) {
    const inn = paper.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: 'linear' });
    inn.finished.then(() => { out.cancel(); inn.cancel(); }).catch(() => {});
  }

  if (push) await pushHistory(item);

  card.querySelector('[data-act="fav"]').dataset.on = String(await isFavorite(item.id));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    // renderPoem 会按内容写内联 height/maxHeight，浮层要固定高度，这里清掉让它回到 CSS 的 --paper-h
    paper.style.removeProperty('height');
    paper.style.removeProperty('max-height');
    fitPopupColumns();
    applyPopupWidth();
  }));
}

/** 浮层放不下长调：只收字数（去标点空白）不超过 POPUP_MAX_CHARS 的；
 *  连续抽 MAX_TRIES 次都超长，就用最后那首，不至于空着 */
const POPUP_MAX_CHARS = 80;
/** 竖排里一句就是一行（一列），句子太长会顶出纸面下沿，超过这个字数（含标点）就不抽 */
const POPUP_MAX_COL_CHARS = 10;
/** 浮层宽度只够放下十来列，超过 15 列的长调直接不抽 */
const POPUP_MAX_COLS = 15;
const MAX_TRIES = 24;

function bodyText(item) {
  return Array.isArray(item.stanzas) && item.stanzas.length
    ? item.stanzas.flat().join('')
    : (item.lines || []).join('');
}

function bodyChars(item) {
  return bodyText(item).replace(/\s/g, '').replace(/\p{P}/gu, '').length;
}

/** 最长的一列有多长：竖排里一行就是一列，但诗的「一行」常是两句拼成的联，
 *  浮层里超过 10 字会按标点再拆列，所以这里也按标点拆开算（标点算字） */
function maxColumnChars(item) {
  const plan = patternRowsFor(item);
  const groups = plan ? plan.lines.map(l => [l]) : poemGroups(item);
  let max = 0;
  for (const g of groups) {
    for (const seg of g.join('').split(/(?<=[。！？；：，、])/u)) {
      max = Math.max(max, seg.trim().length);
    }
  }
  return max;
}

/** 估算列数：同一套拆法（词谱行优先，否则按诗意分组），按标点段落计一列 */
function columnCount(item) {
  const plan = patternRowsFor(item);
  const groups = plan ? plan.lines.map(l => [l]) : poemGroups(item);
  let n = 0;
  for (const g of groups) {
    for (const seg of g.join('').split(/(?<=[。！？；：，、])/u)) {
      if (seg.trim()) n++;
    }
  }
  return n;
}

async function next() {
  let poem = null;
  for (let i = 0; i < MAX_TRIES; i++) {
    const p = await pickPoem(index, settings, seen);
    if (!p) { poem = null; break; }
    poem = p;
    if (!p.lines) break;
    if (bodyChars(p) <= POPUP_MAX_CHARS
      && maxColumnChars(p) <= POPUP_MAX_COL_CHARS
      && columnCount(p) <= POPUP_MAX_COLS) break;
  }
  if (!poem) {
    card.querySelector('.paper').innerHTML = `<div class="empty">${await emptyReason(index, settings)}</div>`;
    return;
  }
  cursor = 0;
  await paintCurrent(poem, { push: true });
}

/** 回看历史里更早的一首：不写入历史，只移动游标；跳过浮层放不下的长调 */
async function prev() {
  const history = await getHistory();
  let idx = cursor + 1;
  while (idx < history.length && columnCount(history[idx]) > POPUP_MAX_COLS) idx++;
  if (idx >= history.length) { toast('已经是最早一首了'); return; }
  cursor = idx;
  await paintCurrent(history[idx], { push: false });
}

/** 竖排滚动时停在最右：vertical-rl 的滚动起点就在右侧，scrollLeft=0 即最右 */
function stickToRight(paper) {
  if (paper.scrollWidth <= paper.clientWidth) return;
  paper.scrollLeft = 0;
}

/** 浮层固定按上限宽，不随诗词长短伸缩；正文在纸面里整体居中 */
function applyPopupWidth() {
  const fade = document.getElementById('clip-fade');
  const hint = document.getElementById('more-hint');
  const paper = card.querySelector('.paper');
  const W = Math.min(CARD_MAX_W, Math.max(360, (window.screen?.availWidth || 1920) - 60));

  document.body.style.width = `${W}px`;
  card.style.width = '100%';
  card.style.minWidth = '0';
  paper.style.width = '100%';

  if (settings.orient !== 'v') {
    const clipped = card.dataset.clippedY === '1';
    card.dataset.clipped = clipped ? '1' : '0';
    fade.dataset.dir = 'bottom';
    hint.dataset.dir = 'bottom';
    fade.hidden = !clipped;
    hint.hidden = !clipped;
    return;
  }

  // 列多到需要横向滚时，safe center 会退回右端，标题列不会被挤出视野
  stickToRight(paper);
  requestAnimationFrame(() => stickToRight(paper));
  card.dataset.clipped = '0';
  fade.hidden = true;
  hint.hidden = true;
}

/** 纸面截图：实现在 shared/shot.js，与整页共用 */
async function saveImage() {
  return shootPaper(card, current?.title, settings, { author: current?.author, dynasty: current?.dynasty });
}

card.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn || !current) return;
  const act = btn.dataset.act;

  if (act === 'another') {
    await next();
  } else if (act === 'prev') {
    await prev();
  } else if (act === 'copy') {
    try {
      await navigator.clipboard.writeText(plainText(current));
      toast('已复制');
    } catch {
      toast('复制失败');
    }
  } else if (act === 'shot') {
    card.dataset.shot = '1';
    await new Promise(r => setTimeout(r, 80));
    try {
      const res = await saveImage();
      toast(res || '截图失败');
    } catch (err) {
      toast(`截图失败：${String(err?.message || err).slice(0, 40)}`);
    }
    delete card.dataset.shot;
  } else if (act === 'fav') {    const { added } = await toggleFavorite(current);
    btn.dataset.on = String(added);
    toast(added ? '已收藏' : '已取消收藏');
  } else if (act === 'note') {
    const note = card.querySelector('.note');
    if (note) note.classList.toggle('open');
  } else if (act === 'full') {    chrome.tabs.create({ url: chrome.runtime.getURL(`poem.html?id=${encodeURIComponent(current.id)}`) });
  } else if (act === 'history') {
    chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
  } else if (act === 'settings') {
    chrome.runtime.openOptionsPage();
  }
});

(async function boot() {
  settings = await getSettings();
  applyBodySettings(settings);
  try {
    index = await loadIndex();
    registerCustomPools(await listCustomPools());
  } catch {
    card.querySelector('.paper').innerHTML = '<div class="empty">找不到 data/index.json，诗库数据缺失，请重新拉取或构建数据目录</div>';
    return;
  }
  await loadTunePatterns();
  // 注音已关闭，不再加载《说文》数据（展开页自行按需加载）
  const history = await getHistory();
  recentIds(history, settings.excludeDays).forEach(id => seen.add(id));
  await next();

  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.darkMode === 'auto') applyBodySettings(settings);
  });
})();
