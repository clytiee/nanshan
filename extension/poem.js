import { getSettings, getHistory, pushHistory, isFavorite, toggleFavorite, saveSettings } from './shared/store.js';
import { loadIndex, pickPoem, findById, registerCustomPools } from './shared/pick.js';
import { listCustomPools } from './shared/custom-pools.js';
import { applyBodySettings, renderPoem, plainText, layoutFor } from './shared/render.js';
import { loadTunePatterns } from './shared/tune-lines.js';
import { loadSearchIndex, quickSearch, fullSearch } from './shared/search.js';
import { shootPaper } from './shared/shot.js';

const card = document.getElementById('card');
const toastEl = document.getElementById('toast');
const params = new URLSearchParams(location.search);
const wantId = params.get('id');

let settings, index, current;
let cursor = 0;
let lastPush = Promise.resolve();
const seen = new Set();
let paintedId = null;

// 宽度模式：'' 默认 820px / 'wide' 视口 95% / 'fit' 贴合内容（上限 95%），跨会话记住
let wmode = localStorage.getItem('poem-wmode') || (localStorage.getItem('poem-wide') === '1' ? 'wide' : '');
function syncWidth() {
  document.body.dataset.wmode = wmode;
  const wideBtn = document.querySelector('[data-act="wide"]');
  const fitBtn = document.querySelector('[data-act="fit"]');
  if (wideBtn) wideBtn.dataset.on = String(wmode === 'wide');
  if (fitBtn) fitBtn.dataset.on = String(wmode === 'fit');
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

/** 宽度按钮的实际效果：竖排卡片宽度被「纸面高度 ×1.38」锁死，
 *  wide 靠放大纸面（CSS）；fit 以默认宽为下限，内容更宽时跟着长，最多视口 95% */
function applyWidthMode(card) {
  const paper = card.querySelector('.paper');
  if (!paper) return;
  card.style.width = '';
  // 列数多、纸面放不下时也按内容加宽（默认档同样生效，上限视口 95%），避免标题列被挤出
  if (wmode === 'wide' || document.body.dataset.orient !== 'v') return;
  const base = card.getBoundingClientRect().width;      // 清掉内联后的默认宽
  card.style.width = 'max-content';                     // 竖排按内容自然分列
  const natural = Math.ceil(card.getBoundingClientRect().width);
  const cap = Math.round(window.innerWidth * 0.95);
  const want = Math.max(base, Math.min(natural, cap));
  if (want > 0) card.style.width = `${Math.ceil(want)}px`;
  // 宽度定下来后，若仍横向溢出，滚动位置归到最右，先看到标题作者列
  if (paper.scrollWidth > paper.clientWidth + 1) paper.scrollLeft = paper.scrollWidth;
}

/** 「时见」扩展 ID：借它自己的竖排/板框预览页排版打印，随机诗文只负责投递数据 */
const SHIJIAN_EXT_ID = 'abcmjmfokohgnminmnpjndfkmngmkkol';

/** 取纸上实际排完版的正文：一个 .clause 就是显示中的一列/一行，.stanza-gap 补空行 */
function renderedBodyLines() {
  const body = card.querySelector('.paper .body');
  if (!body) return (current.lines || []);
  const out = [];
  for (const el of body.children) {
    if (el.classList.contains('clause')) out.push(el.textContent.trim());
    else if (el.classList.contains('stanza-gap')) out.push('');
  }
  return out.some(Boolean) ? out : (current.lines || []);
}

async function printViaShijian() {
  if (!current) return;
  const subtitle = [current.dynasty, current.author].filter(Boolean).join(' · ');
  const body = renderedBodyLines().join('\n');
  // 赏析只在页面上真的展开显示时才带过去；带过去交给时见按「题记」小字排版
  const noteEl = card.querySelector('.paper .note');
  const noteShown = Boolean(noteEl && noteEl.classList.contains('open'));
  const epigraph = noteShown ? String(current.note || '').trim() : '';
  try {
    const res = await chrome.runtime.sendMessage(SHIJIAN_EXT_ID, {
      type: 'print-poem',
      item: { title: current.title || '', subtitle, text: body, epigraph },
    });
    if (res && res.success) toast('已交给「时见」排版');
    else toast('「时见」没有接住：' + ((res && res.error) || '未知原因'));
  } catch {
    toast('没找到「时见」，改用浏览器打印');
    printPaperOnly();
  }
}

/** 没装时见时的兜底：只把纸面上的文字送去浏览器打印，不带纸色、纸纹和卡片背景 */
function printPaperOnly() {
  const src = card.querySelector('.paper');
  if (!src) return;
  const clean = card.cloneNode(true);
  clean.removeAttribute('id');
  clean.querySelectorAll('.fav-hotzone, .paper-fav').forEach(n => n.remove());
  const paper = clean.querySelector('.paper');
  if (!paper) return;

  const bodyAttrs = ['data-align', 'data-v-align', 'data-wmode']
    .map(k => {
      const v = document.body.getAttribute(k);
      return v ? `${k}="${v}"` : '';
    })
    .filter(Boolean)
    .join(' ');
  const bodyStyle = `${document.body.getAttribute('style') || ''};background:#fff`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 页面标题：诗文-标题·作者·朝代
  const headText = [current && current.title, current && current.author, current && current.dynasty]
    .filter(Boolean).join('·');
  const title = esc(headText ? `诗文-${headText}` : '诗文');

  const w = window.open('', '_blank');
  if (!w) { toast('打印窗口被拦截，请允许弹窗后重试'); return; }
  const doc = w.document;
  doc.open();
  doc.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="${chrome.runtime.getURL('shared/theme.css')}">
<link rel="stylesheet" href="${chrome.runtime.getURL('poem.css')}">
<style>
  @page { margin: 12mm; }
  html { background: #fff; }
  /* 打印时绝对不要撑满页高：一页装不下或溢出一个像素，浏览器就会再补一张空白页 */
  html, body { height: auto !important; min-height: 0 !important; overflow: hidden !important; }
  body { margin: 0; background: #fff !important; }
  /* .stage 改成按内容高度、不居中占满整页（横向纸页更矮时尤其明显），左右仍居中 */
  .stage { display: block !important; padding: 0 !important; min-height: 0 !important; height: auto !important; flex: 0 0 auto !important; }
  .card { margin: 0 auto !important; max-width: 100vw !important; box-shadow: none !important; border: 0 !important; border-radius: 0 !important; overflow: visible !important; break-inside: avoid; }
  /* 纸面高度用的是 vh（如 68vh），换成横向纸页时按纸高算会接近甚至超过一页高，
     溢出的那一小截被浏览器当成第二页且没有内容 → 空白页。这里把溢出裁掉。 */
  .paper { break-inside: avoid;
    --surface: #fff; --surface-edge: #fff; --ink: #111; --ink-soft: #333; --ink-faint: #555;
    background: #fff !important; background-image: none !important;
    box-shadow: none !important; border: 0 !important; border-radius: 0 !important;
    max-width: 100vw !important; overflow: visible !important;
  }
  .paper::before, .paper::after { content: none !important; background: none !important; }
</style></head><body ${bodyAttrs} style="${bodyStyle}">${clean.outerHTML}</body></html>`);
  doc.close();
  // 正文字体等变量写在原页面 <html> 的内联样式上（--font-body / --font-title），一并复制过来
  try {
    const rootStyle = document.documentElement.getAttribute('style');
    if (rootStyle) w.document.documentElement.setAttribute('style', rootStyle);
  } catch { /* 忽略 */ }

  const fire = () => {
    // 打印预览开着时浏览器不允许关闭该窗口，必须等预览退出（打印或取消）后再关
    try {
      w.addEventListener('afterprint', () => {
        setTimeout(() => { try { w.close(); } catch { /* 忽略 */ } }, 0);
      }, { once: true });
    } catch { /* 忽略 */ }
    try { w.focus(); w.print(); } catch { /* 用户取消 */ }
  };
  if (doc.readyState === 'complete') setTimeout(fire, 320);
  else w.addEventListener('load', () => setTimeout(fire, 320), { once: true });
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

function syncNoteBtn() {
  const noteBtn = document.querySelector('[data-act="note"]');
  const noteEl = card.querySelector('.note');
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
}

function paint(item, { push }) {
  if (item.id !== paintedId) paintedId = item.id;
  current = item;
  seen.add(item.id);
  syncWidth();
  renderPoem(card, item, { ...layoutFor(settings, 'full') }, {
    maxHeight: Math.round(window.innerHeight * (wmode === 'wide' ? 0.82 : 0.76)),
    maxWidth: Math.round(window.innerWidth * 0.95),
  });
  syncTypesetFlag();
  requestAnimationFrame(() => applyWidthMode(card));
  syncNoteBtn();
  // 地址栏记下当前诗的 id：刷新后停在原处，也能直接分享这一首
  try {
    const search = '?id=' + encodeURIComponent(item.id);
    if (window.location.search !== search) {
      window.history.replaceState(null, '', window.location.pathname + search);
    }
  } catch { /* file:// 下个别环境不允许改地址，忽略 */ }
  isFavorite(item.id).then(v => paintFavState(v));
  if (push) {
    cursor = 0;
    // 记下写入 promise：紧接着点「上一首」时要等它落盘，否则会读到还没更新的列表
    lastPush = pushHistory(item);
  }
}

async function next() {
  const item = await pickPoem(index, settings, seen);
  if (!item) {
    card.querySelector('.paper').innerHTML = '<div class="empty">诗库为空，请到设置里启用至少一个池</div>';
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

async function boot() {
  settings = await getSettings();
  applyBodySettings(settings, 'full');
  syncWidth();
  index = await loadIndex();
  registerCustomPools(await listCustomPools());
  await loadTunePatterns();

  if (wantId) {
    const history = await getHistory();
    const hit = history.find(h => h.id === wantId) || await findById(index, wantId);
    if (hit) {
      const at = history.findIndex(h => h.id === hit.id);
      // 不在历史里时游标置 -1，"上一首"才会从最新的那条开始
      cursor = at >= 0 ? at : -1;
      paint(hit, { push: false });
      return;
    }
  }
  const history = await getHistory();
  history.slice(0, 30).forEach(h => seen.add(h.id));
  await next();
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
  // 水平对齐总有一档在生效：整页没单独设过时显示当前全局值
  const alignEl = lp('lp-align');
  alignEl.value = settings.fullAlign || settings.align || 'right';
}

async function applyLayout(key, raw, type) {
  let value;
  if (type === 'text') value = String(raw).trim();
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

document.addEventListener('click', e => {
  if (panel.hidden) return;
  if (panel.contains(e.target) || e.target.closest('[data-act="layout"]')) return;
  togglePanel(false);
});

// 双击标题也会展开/收起赏析，同步按钮文案与开启态
card.addEventListener('dblclick', () => setTimeout(syncNoteBtn, 0));

// 窗口变化时重新把赏析贴回按钮下方
window.addEventListener('resize', () => {
  if (card.querySelector('.note')) syncNoteBtn();
  requestAnimationFrame(() => applyWidthMode(card));
});

document.querySelector('.top-actions').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn || !current) return;
  const act = btn.dataset.act;

  if (act === 'another') await next();
  else if (act === 'prev') await prev();
  else if (act === 'copy') {
    await navigator.clipboard.writeText(plainText(current));
    toast('已复制');
  } else if (act === 'fav') {
    await toggleFav();
  } else if (act === 'note') {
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
    await printViaShijian();
  } else if (act === 'history') {
    location.href = 'history.html';
  } else if (act === 'settings') {
    chrome.runtime.openOptionsPage();
  } else if (act === 'layout') {
    togglePanel(panel.hidden);
  } else if (act === 'wide' || act === 'fit') {
    wmode = wmode === act ? '' : act;
    localStorage.setItem('poem-wmode', wmode);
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
let qRows = [];       // { id, title, author, dynasty, first, hit, item? }
let qToken = 0;

function closeQ() {
  qPanel.hidden = true;
  qPanel.textContent = '';
  qRows = [];
  const clr = document.getElementById('qclear');
  if (clr) clr.hidden = !qEl.value;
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

/** 结果第二行：包含关键字的那一句（去标点后匹配，取第一处命中） */
function stripPunct(s) {
  return String(s || '').replace(/[\s，。；：？！、“”‘’（）《》〈〉·…、—,.;:?!"'()<>\[\]]/g, '');
}
function hitLineOf(item, key) {
  const k = stripPunct(key);
  if (!k) return '';
  const lines = (item && item.lines) || [];
  const hit = lines.find(l => stripPunct(l).includes(k));
  return hit ? firstLineOf({ lines: [hit] }) : '';
}

function qRowEl(r, idx) {
  const b = document.createElement('button');
  b.className = 'qi';
  b.dataset.i = String(idx);
  r.el = b;
  const head = document.createElement('b');
  head.textContent = r.title || '（无题）';
  // 只有词（有词牌）才在标题后接第一句；诗不接
  if (r.isCi && r.first) head.textContent += ' ' + r.first;
  r.head = head;
  b.appendChild(head);
  const sub = [r.author, r.dynasty].filter(Boolean).join('·');
  if (sub) {
    const sp = document.createElement('span');
    sp.textContent = sub;
    b.appendChild(sp);
  }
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
  foot.textContent = note || '';
  qPanel.hidden = !qRows.length && !note;
}

/** 增量追加（全文扫描陆续命中时用，不打断滚动） */
function appendQ(r) {
  const { list, foot } = qParts();
  const empty = list.querySelector('.qn:not(.qfoot)');
  if (empty) empty.remove();
  if (qRows.length <= 60) list.appendChild(qRowEl(r, qRows.length - 1));
  qPanel.hidden = false;
  return foot;
}

function setFoot(text) {
  const { foot } = qParts();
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
  const q = qEl.value.trim();
  const token = ++qToken;
  if (!q) { closeQ(); return; }

  await loadSearchIndex();
  if (token !== qToken) return;

  const quick = quickSearch(q);
  const quickRows = quick.map(e => ({ id: e.i, title: e.t, author: e.a, dynasty: e.d, first: '', hit: '', isCi: Boolean(e.r) }));
  qRows = quickRows;
  const seen = new Set(qRows.map(r => r.id));

  const canFull = q.replace(/\s/g, '').length >= 2;
  paintQ(canFull ? '全文检索中…' : '再多输入一个字，可搜正文');
  fillFirstLines(quickRows, token, q);
  if (!canFull) return;

  fullSearch(q, item => {
    if (token !== qToken || seen.has(item.id)) return;
    seen.add(item.id);
    qRows.push({
      id: item.id,
      item,
      title: item.title,
      author: item.author,
      dynasty: item.dynasty,
      first: firstLineOf(item),
      hit: hitLineOf(item, q),
      isCi: Boolean(item.rhythmic) || item.genre === '词',
    });
    appendQ(qRows[qRows.length - 1]);
  }, () => token === qToken)
    .then(done => {
      if (token !== qToken) return;
      if (done) setFoot('共 ' + qRows.length + ' 条，已扫完全库');
      else setFoot('共 ' + qRows.length + ' 条（全文命中已达 40 条上限，未扫完）');
    })
    .catch(() => { if (token === qToken) setFoot('全文检索中断'); });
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
  closeQ();
  qEl.focus();
});

qEl.addEventListener('focus', () => { if (qEl.value.trim()) runSearch(); });

qEl.addEventListener('keydown', e => {
  if (e.isComposing) return;   // 组字中的回车/方向键是选字，不当成确认搜索
  if (e.key === 'Escape') { qEl.value = ''; closeQ(); qEl.blur(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const first = qPanel.querySelector('.qi');
    if (first) first.click();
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
  qEl.value = '';
  closeQ();
  seen.clear();          // 让刚搜到的这首不算"最近读过"，之后仍可能被随机到
  paint(item, { push: true });
});

document.addEventListener('click', e => {
  if (!qBox.contains(e.target)) closeQ();
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (settings?.darkMode === 'auto') applyBodySettings(settings, 'full');
});

/* ---------- 划词搜索：选中纸面文字后浮出放大镜，点开古诗文网 ---------- */
const selBtn = document.getElementById('sel-search');
const hanBtn = document.getElementById('han-btn');
let selText = '';

function hideSelSearch() {
  selBtn.classList.remove('on');
  hanBtn.classList.remove('on');
  selText = '';
}

function placeSelSearch() {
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
  selBtn.style.left = Math.round(x) + 'px';
  selBtn.style.top = Math.round(y) + 'px';
  selBtn.classList.add('on');

  // 只选中一个字时，搜索按钮下方再挂一个汉典入口
  const single = [...text].length === 1;
  hanBtn.classList.toggle('on', single);
  if (single) {
    let hy = y + size + 4;
    if (hy + size > window.innerHeight - 8) hy = Math.max(4, y - size - 4);
    hanBtn.style.left = Math.round(x) + 'px';
    hanBtn.style.top = Math.round(hy) + 'px';
  }
}

document.addEventListener('mouseup', e => {
  if (selBtn.contains(e.target) || hanBtn.contains(e.target)) return;
  setTimeout(placeSelSearch, 0);   // 等浏览器把选区落定
});
document.addEventListener('mousedown', e => {
  if (selBtn.contains(e.target) || hanBtn.contains(e.target)) return;
  hideSelSearch();
});
document.getElementById('paper-fav').addEventListener('click', () => toggleFav());
window.addEventListener('scroll', hideSelSearch, { passive: true, capture: true });
// 按下按钮时别让选区先被清掉，否则 click 拿不到选中的文字
selBtn.addEventListener('mousedown', e => e.preventDefault());
hanBtn.addEventListener('mousedown', e => e.preventDefault());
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

boot().catch(err => {
  card.querySelector('.paper').innerHTML = `<div class="empty">${err.message}</div>`;
});
