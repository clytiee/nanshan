import { getSettings, getHistory, pushHistory, isFavorite, toggleFavorite, recentIds } from './shared/store.js';
import { loadIndex, pickPoem, registerCustomPools, emptyReason } from './shared/pick.js';
import { listCustomPools } from './shared/custom-pools.js';
import { applyBodySettings, renderPoem, plainText, poemGroups } from './shared/render.js';
import { loadTunePatterns, patternRowsFor } from './shared/tune-lines.js';
import { splitOverflowColumns, textExtent } from './shared/cut.js';
import { shootPaper } from './shared/shot.js';

const card = document.getElementById('card');
const toastEl = document.getElementById('toast');
let settings, index, current;
let cursor = 0;
const seen = new Set();

/** Chrome 弹窗上限 800×600；底部工具栏已并入顶部，高度放宽到 580 */
const CARD_MAX_W = 760;
const CARD_MAX_H = 580;

function cardWidthH() {
  const sw = window.screen?.availWidth || 1920;
  return Math.min(CARD_MAX_W, Math.max(380, Math.round(sw * 0.26)));
}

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

async function paintCurrent(item, { push }) {
  current = item;
  seen.add(item.id);
  const maxHeight = Math.min(Math.round((window.screen?.availHeight || 900) * 0.8), CARD_MAX_H);
  if (settings.orient !== 'v') document.body.style.width = `${cardWidthH()}px`;
  // 浮层不放注音区，也不接单字点注音：showGloss:false 会让 renderPoem 整块跳过
  renderPoem(card, item, { ...settings, showNote: false, showGloss: false }, { maxHeight, maxWidth: CARD_MAX_W });
  if (push) await pushHistory(item);

  card.querySelector('[data-act="fav"]').dataset.on = String(await isFavorite(item.id));
  requestAnimationFrame(() => requestAnimationFrame(() => { fitPopupColumns(); applyPopupWidth(); }));
}

/** 浮层放不下长调：只收字数（去标点空白）不超过 POPUP_MAX_CHARS 的；
 *  连续抽 MAX_TRIES 次都超长，就用最后那首，不至于空着 */
const POPUP_MAX_CHARS = 80;
/** 竖排里一句就是一行（一列），句子太长会顶出纸面下沿，超过这个字数（含标点）就不抽 */
const POPUP_MAX_COL_CHARS = 10;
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

async function next() {
  let poem = null;
  for (let i = 0; i < MAX_TRIES; i++) {
    const p = await pickPoem(index, settings, seen);
    if (!p) { poem = null; break; }
    poem = p;
    if (!p.lines) break;
    if (bodyChars(p) <= POPUP_MAX_CHARS && maxColumnChars(p) <= POPUP_MAX_COL_CHARS) break;
  }
  if (!poem) {
    card.querySelector('.paper').innerHTML = `<div class="empty">${await emptyReason(index, settings)}</div>`;
    return;
  }
  cursor = 0;
  await paintCurrent(poem, { push: true });
}

/** 回看历史里更早的一首：不写入历史，只移动游标 */
async function prev() {
  const history = await getHistory();
  const idx = cursor + 1;
  if (idx >= history.length) { toast('已经是最早一首了'); return; }
  cursor = idx;
  await paintCurrent(history[idx], { push: false });
}

/** 竖排纸面在 max-content 状态下的真实宽度（含内边距，标题、作者、正文各列都算在内） */
function naturalSpan(paper) {
  return paper.getBoundingClientRect().width;
}

/** 竖排滚动时停在最右：vertical-rl 的滚动起点就在右侧，scrollLeft=0 即最右 */
function stickToRight(paper) {
  if (paper.scrollWidth <= paper.clientWidth) return;
  paper.scrollLeft = 0;
}

/** popup 尺寸由内容决定，显式量一次，避免短诗沿用上一首的宽度 */
function applyPopupWidth() {
  const fade = document.getElementById('clip-fade');
  const hint = document.getElementById('more-hint');
  const paper = card.querySelector('.paper');

  if (settings.orient !== 'v') {
    document.body.style.width = `${cardWidthH()}px`;
    const clipped = card.dataset.clippedY === '1';
    card.dataset.clipped = clipped ? '1' : '0';
    fade.dataset.dir = 'bottom';
    hint.dataset.dir = 'bottom';
    fade.hidden = !clipped;
    hint.hidden = !clipped;
    return;
  }

  // 先按纸面自然宽（max-content）量出真实占用；宽度顶到上限时先把竖排行距收到 1.65，
  // 列随之变窄，还放不下再裁列
  paper.style.width = '';
  card.style.width = '';
  let natural = naturalSpan(paper);
  if (natural + 2 > CARD_MAX_W) {
    paper.style.setProperty('--lh-v', '1.65');
    natural = naturalSpan(paper);
  } else {
    paper.style.removeProperty('--lh-v');
  }

  const w = Math.min(Math.max(Math.ceil(natural) + 2, 210), CARD_MAX_W);
  document.body.style.width = `${w}px`;
  // 卡片不能跟着正文自然宽跑，否则弹窗被撑宽、出现整页横向滚动条
  card.style.width = `${w}px`;
  card.style.minWidth = '0';
  paper.style.width = '100%';
  // 列数过多不再省略：纸面固定在上限宽，横向可滚，滚动位置停在最右（正文从头开始）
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
