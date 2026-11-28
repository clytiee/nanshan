import { getSettings, saveSettings, getHistory, clearHistory, HISTORY_LIMIT } from './shared/store.js';
import { loadIndex, pickPoem, registerCustomPools } from './shared/pick.js';
import { applyBodySettings } from './shared/render.js';
import { listCustomPools, scanAuthor, saveCustomPool, deleteCustomPool } from './shared/custom-pools.js';

let fontFaces = [];
let fontTarget = 'fontBody';
let fontSample = '春江潮水连海平';
let poemIndex = null;

const toastEl = document.getElementById('toast');
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, 1500);
}

const $ = id => document.getElementById(id);
let settings;
/** 作者池的 key 列表，给"全选"用 */
let authorKeys = [];

/** 纸面底色（CSS 里按 data-bg 定义，这里负责把选项渲染出来） */
const BG_ITEMS = [
  { key: 'none', label: '默认' },
  { key: 'warm', label: '暖黄' },
  { key: 'cool', label: '冷灰' },
  { key: 'ink', label: '墨黑' },
  { key: 'dusk', label: '暮色' },
];

function renderBgList() {
  const list = $('bg-list');
  if (!list || list.childElementCount) return;
  for (const { key, label } of BG_ITEMS) {
    const el = document.createElement('div');
    el.className = 'bg-item';
    el.dataset.bg = key;
    el.textContent = label;
    list.appendChild(el);
  }
}

function setNum(id, value) {
  const el = $(id);
  if (document.activeElement === el) return;
  const text = Number(value) > 0 ? String(value) : '';
  if (el.value !== text) el.value = text;
}

function syncClear(id) {
  const wrap = $(id).closest('.input-clear');
  if (wrap) wrap.dataset.filled = $(id).value.trim() ? '1' : '0';
}

function paint() {
  applyBodySettings(settings);
  $('orient').value = settings.orient;
  $('align').value = settings.align;
  $('vAlign').value = settings.vAlign || 'start';
  $('style').value = settings.style;
  $('darkMode').value = settings.darkMode;
  $('shotDownload').checked = settings.shotDownload !== false;
  $('shotClipboard').checked = settings.shotClipboard === true;
  $('showMeta').checked = settings.showMeta !== false;
  $('showNote').checked = settings.showNote !== false;
  $('fontBody').value = settings.fontBody || '';
  $('fontTitle').value = settings.fontTitle || '';
  setNum('fontSizeBody', settings.fontSizeBody);
  setNum('fontSizeTitle', settings.fontSizeTitle);
  {
    const lh = Number(settings.lineHeight) || 0;
    const text = lh > 0 ? String(lh) : '';
    if (document.activeElement !== $('lineHeight') && $('lineHeight').value !== text) $('lineHeight').value = text;
  }
  if (document.activeElement !== $('excludeDays')) {
    $('excludeDays').value = String(Number(settings.excludeDays) || 0);
  }
  document.querySelectorAll('.bg-item').forEach(el => {
    el.dataset.on = String((el.dataset.bg || 'none') === (settings.bg || 'none'));
  });
  document.querySelectorAll('input[data-pool]').forEach(el => {
    el.checked = settings.pools[el.dataset.pool] !== false;
  });
  const allBox = $('author-all');
  if (allBox && authorKeys.length) {
    const on = authorKeys.filter(k => settings.pools[k] !== false).length;
    allBox.checked = on === authorKeys.length;
    allBox.indeterminate = on > 0 && on < authorKeys.length;
  }
  paintFontVariables();
  syncClear('fontBody');
  syncClear('fontTitle');
  paintBgPreview();
}

/** 自定义背景图的预览与移除按钮状态 */
function paintBgPreview() {
  const preview = $('bg-preview');
  const status = $('bg-file-status');
  const remove = $('bg-remove');
  const has = !!settings.bgImage;
  preview.hidden = !has;
  remove.hidden = !has;
  if (has) preview.style.backgroundImage = `url("${settings.bgImage}")`;
  else preview.style.backgroundImage = '';
  if (status) status.textContent = has ? '已设置' : '未选择';
}

/** 读本地图片并按最长边压缩，避免几 MB 的图塞进存储 */
async function compressImage(file, maxEdge = 1600, quality = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片读取失败'));
      el.src = url;
    });
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/webp', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function paintFontVariables() {
  document.documentElement.style.setProperty('--font-body', $('fontBody').value ? `"${$('fontBody').value}", "Songti SC", serif` : '');
  document.documentElement.style.setProperty('--font-title', $('fontTitle').value ? `"${$('fontTitle').value}", "Kaiti SC", serif` : '');
}

async function update(patch) {
  settings = await saveSettings(patch);
  paint();
}

/* ---------- 诗库列表（基础 / 按作者 / 自定义作者池） ---------- */

const BASIC_POOLS = ['core', 'tang', 'songci'];
/** 自定义池的元信息（IndexedDB 里存着） */
let customAuthors = [];

async function loadCustomIntoIndex() {
  customAuthors = await listCustomPools();
  registerCustomPools(customAuthors);
}

function poolRow(p, { detailed = false, deletable = false } = {}) {
  const el = document.createElement('label');
  el.className = 'pool';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = detailed ? p.label : p.label.replace(/(词集|诗集)$/, '');
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = detailed ? `${p.count} 首 · ${p.shards.length} 片` : `${p.count} 首`;
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.dataset.pool = p.key;
  el.append(name, count, cb);
  if (deletable) {
    el.classList.add('has-del');
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'pool-del';
    del.textContent = '×';
    del.title = `删除自定义池「${p.author}」`;
    del.addEventListener('click', async ev => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!confirm(`删除自定义作者池「${p.author}」？\n（已收进本地的 ${p.count} 首会一并清掉）`)) return;
      await deleteCustomPool(p.key);
      await loadCustomIntoIndex();
      buildPoolList();
      paint();
      toast(`已删除「${p.author}」`);
    });
    el.append(del);
  }
  return el;
}

function buildPoolList() {
  const list = $('pool-list');
  list.textContent = '';

  const baseGrid = document.createElement('div');
  baseGrid.className = 'pool-grid pool-grid-3';
  for (const key of BASIC_POOLS) {
    const pool = poemIndex.pools.find(p => p.key === key);
    if (pool) baseGrid.appendChild(poolRow(pool));
  }
  list.appendChild(baseGrid);

  const authorPools = poemIndex.pools.filter(p => !p.custom && !BASIC_POOLS.includes(p.key));
  const customPools = poemIndex.pools.filter(p => p.custom);
  authorKeys = [...authorPools, ...customPools].map(p => p.key);

  const group = document.createElement('div');
  group.className = 'pool-group';
  const title = document.createElement('div');
  title.className = 'pool-group-title';
  const name = document.createElement('span');
  name.textContent = `按作者 · ${authorPools.length + customPools.length} 位`;

  const tools = document.createElement('span');
  tools.className = 'pool-title-tools';

  const allWrap = document.createElement('label');
  allWrap.className = 'check';
  allWrap.title = '一次开关下面所有作者';
  const allBox = document.createElement('input');
  allBox.type = 'checkbox';
  allBox.id = 'author-all';
  const allText = document.createElement('span');
  allText.textContent = '全选';
  allWrap.append(allBox, allText);
  allBox.addEventListener('change', () => {
    const on = allBox.checked;
    if (!on) {
      const others = [...document.querySelectorAll('input[data-pool]')]
        .filter(el => !authorKeys.includes(el.dataset.pool) && el.checked);
      if (!others.length) {
        allBox.checked = true;
        allBox.indeterminate = false;
        toast('至少要启用一个诗库');
        return;
      }
    }
    const patch = {};
    for (const key of authorKeys) patch[key] = on;
    update({ pools: patch });
  });

  tools.append(allWrap);
  title.append(name, tools);

  const grid = document.createElement('div');
  grid.className = 'pool-grid';
  for (const p of authorPools) grid.appendChild(poolRow(p));
  // 自定义作者排在内置作者之后、添加卡之前，不单独分组
  for (const p of customPools) grid.appendChild(poolRow({ ...p, label: p.author }, { deletable: true }));
  grid.appendChild(authorAddCard());
  group.append(title, grid);
  list.appendChild(group);
}

/** 作者网格里最后那张「＋增加作者」卡片：点开变输入框，回车即扫描入库 */
function authorAddCard() {
  const card = document.createElement('div');
  card.className = 'pool pool-add-card';
  card.title = '新增一位作者，把他/她的全部作品收成一个池';

  const idle = () => {
    card.className = 'pool pool-add-card';
    card.textContent = '';
    const label = document.createElement('span');
    label.className = 'add-label';
    label.textContent = '＋增加作者';
    card.appendChild(label);
    card.onclick = edit;
  };

  const message = text => {
    card.className = 'pool pool-add-card is-busy';
    card.textContent = '';
    const span = document.createElement('span');
    span.className = 'add-label';
    span.textContent = text;
    card.appendChild(span);
    card.onclick = null;
  };

  const edit = () => {
    card.className = 'pool pool-add-card editing';
    card.textContent = '';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pool-add-input';
    input.placeholder = '作者名，回车添加';
    card.appendChild(input);
    input.focus();

    const submit = async () => {
      const author = input.value.trim();
      if (!author) { idle(); return; }
      const dup = poemIndex.pools.some(p => p.author === author
        || String(p.label || '').replace(/(词集|诗集)$/, '') === author);
      if (dup) { message('这个作者已在列表里'); setTimeout(idle, 1400); return; }
      message('扫描中…');
      try {
        const shards = [...new Set(poemIndex.pools.flatMap(p => p.shards || []))];
        const items = await scanAuthor(shards, author, (done, total, hits) => {
          message(`扫描 ${done}/${total} · 已找到 ${hits} 首`);
        });
        if (!items.length) {
          message(`没找到「${author}」`);
          setTimeout(idle, 1800);
          return;
        }
        // 同一首可能出现在多个池里，按 id 去重
        const uniq = [...new Map(items.map(it => [it.id, it])).values()];
        const meta = await saveCustomPool(author, uniq);
        await loadCustomIntoIndex();
        buildPoolList();
        await update({ pools: { [meta.key]: true } });
        toast(`已新增「${author}」· ${meta.count} 首`);
      } catch (err) {
        message(`失败：${String(err?.message || err).slice(0, 20)}`);
        setTimeout(idle, 1800);
      }
    };

    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); idle(); }
    });
    input.addEventListener('blur', () => {
      // 回车提交后卡片已切到"扫描中"，这里只处理空手点走的情况
      setTimeout(() => { if (card.classList.contains('editing')) idle(); }, 150);
    });
  };

  idle();
  return card;
}

async function boot() {
  settings = await getSettings();
  applyBodySettings(settings);

  try {
    poemIndex = await loadIndex();
    await loadCustomIntoIndex();
    buildPoolList();
  } catch (e) {
    $('pool-list').textContent = '数据未构建，请先运行 npm run build';
  }

  renderBgList();
  paint();

  const history = await getHistory();
  $('history-count').textContent = `已记录 ${history.length} / ${HISTORY_LIMIT} 首`;

  $('pool-list').addEventListener('change', e => {
    const key = e.target.dataset.pool;
    if (!key) return;
    const anyOn = [...document.querySelectorAll('input[data-pool]')].some(x => x.checked);
    if (!anyOn) { e.target.checked = true; toast('至少要启用一个诗库'); return; }
    update({ pools: { [key]: e.target.checked } });
  });

  for (const [id, key] of [['orient', 'orient'], ['align', 'align'], ['vAlign', 'vAlign'], ['style', 'style'], ['darkMode', 'darkMode']]) {
    $(id).addEventListener('change', e => update({ [key]: e.target.value }));
  }
  $('showMeta').addEventListener('change', e => update({ showMeta: e.target.checked }));
  $('showNote').addEventListener('change', e => update({ showNote: e.target.checked }));
  $('shotDownload').addEventListener('change', e => update({ shotDownload: e.target.checked }));
  $('shotClipboard').addEventListener('change', e => update({ shotClipboard: e.target.checked }));

  fontSample = await pickSampleLine();
  markFontTarget();
  renderFontList();

  for (const id of ['fontBody', 'fontTitle']) {
    $(id).addEventListener('focus', () => {
      fontTarget = id;
      markFontTarget();
      renderFontList();
    });
    $(id).addEventListener('input', e => {
      paintFontVariables();
      syncClear(id);
      update({ [id]: e.target.value.trim() });
      if (fontFaces.length) renderFontList();
    });
  }

  document.querySelectorAll('.clear-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.clear;
      const input = $(id);
      input.value = '';
      if (id === fontTarget) renderFontList();
      paintFontVariables();
      syncClear(id);
      update({ [id]: '' });
      input.focus();
    });
  });

  document.querySelectorAll('.bg-item').forEach(el => {
    el.addEventListener('click', () => update({ bg: el.dataset.bg }));
  });

  $('bg-file').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    $('bg-file-status').textContent = '处理中…';
    try {
      const dataUrl = await compressImage(file);
      await update({ bgImage: dataUrl });
      toast('背景图已设置');
    } catch (err) {
      $('bg-file-status').textContent = '设置失败';
      toast(String(err?.message || err).slice(0, 30));
    }
    e.target.value = '';
  });

  $('bg-remove').addEventListener('click', async () => {
    await update({ bgImage: '' });
    toast('已移除背景图');
  });

  for (const [id, min, max] of [['fontSizeBody', 10, 48], ['fontSizeTitle', 10, 64]]) {    const clamp = raw => Math.max(min, Math.min(max, Math.round(Number(raw))));
    $(id).addEventListener('input', e => {
      const raw = e.target.value.trim();
      if (!raw) { update({ [id]: 0 }); return; }
      const v = Number(raw);
      if (!Number.isFinite(v) || v <= 0) return;
      update({ [id]: clamp(raw) });
    });
    $(id).addEventListener('blur', e => {
      const raw = e.target.value.trim();
      if (!raw || !(Number(raw) > 0)) { e.target.value = ''; update({ [id]: 0 }); return; }
      const v = clamp(raw);
      e.target.value = String(v);
      update({ [id]: v });
    });
  }

  const lhOf = raw => {
    const n = Number(String(raw).trim());
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.max(1.2, Math.min(3, Math.round(n * 10) / 10));
  };
  const lhInput = $('lineHeight');
  let lhEmpty = true;
  const defaultLh = () => (settings.orient === 'h' ? 2.05 : 2.2);
  lhInput.addEventListener('focus', () => { lhEmpty = !lhInput.value.trim(); });
  lhInput.addEventListener('input', e => {
    const raw = e.target.value.trim();
    if (!raw) { update({ lineHeight: 0 }); return; }
    // 空值时点上下箭头会从 min 起步，这里先落到当前版式的默认行高
    if (lhEmpty) {
      lhEmpty = false;
      const v = lhOf(String(defaultLh()));
      e.target.value = String(v);
      update({ lineHeight: v });
      return;
    }
    update({ lineHeight: lhOf(raw) });
  });
  lhInput.addEventListener('blur', e => {
    const v = lhOf(e.target.value);
    e.target.value = v > 0 ? String(v) : '';
    update({ lineHeight: v });
    lhEmpty = true;
  });

  const daysOf = raw => (raw === '' ? 14 : Math.max(0, Math.min(365, Math.round(Number(raw) || 0))));
  $('excludeDays').addEventListener('input', e => update({ excludeDays: daysOf(e.target.value.trim()) }));
  $('excludeDays').addEventListener('blur', e => {
    const v = daysOf(e.target.value.trim());
    e.target.value = String(v);
    update({ excludeDays: v });
  });

  $('scan-fonts').addEventListener('click', scanFonts);
  $('clear-history').addEventListener('click', async () => {
    await clearHistory();
    $('history-count').textContent = `已记录 0 / ${HISTORY_LIMIT} 首`;
    toast('历史已清空');
  });
  $('open-history').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('history.html') }));

  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.darkMode === 'auto') applyBodySettings(settings);
  });
}

/* ---------- 本机字体 ---------- */

const CJK_HEAD = /^[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

async function pickSampleLine() {
  try {
    if (!poemIndex || !settings) return fontSample;
    const poem = await pickPoem(poemIndex, settings);
    if (!poem) return fontSample;
    const stanza = (poem.stanzas && poem.stanzas[0]) || poem.lines || [];
    const line = String(stanza.join('') || poem.title || '').replace(/\s+/g, '');
    if (line) return line.slice(0, 14);
  } catch (e) { /* 池子未加载时用兜底句 */ }
  return '春江潮水连海平';
}

function fontCss(f) {
  return `"${f.fullName}", "${f.family}", serif`;
}

function renderFontList() {
  const list = $('font-list');
  const sampleEl = $('font-sample');
  sampleEl.textContent = `预览句：${fontSample}`;

  if (!fontFaces.length) { list.hidden = true; return; }
  list.hidden = false;
  list.textContent = '';

  const current = ($(fontTarget).value || '').trim().toLowerCase();

  for (const f of fontFaces) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'font-item';
    const hit = f.fullName.toLowerCase() === current || f.family.toLowerCase() === current;
    btn.dataset.on = String(hit);

    const fx = document.createElement('span');
    fx.className = 'fx';
    fx.textContent = fontSample;
    fx.style.fontFamily = fontCss(f);

    const fn = document.createElement('span');
    fn.className = 'fn';
    fn.textContent = f.fullName;

    btn.append(fx, fn);
    btn.addEventListener('click', () => {
      $(fontTarget).value = f.fullName;
      paintFontVariables();
      update({ [fontTarget]: f.fullName });
      renderFontList();
      toast(`已应用到${fontTarget === 'fontBody' ? '正文' : '标题'}：${f.fullName}`);
    });
    list.appendChild(btn);
  }
}

function markFontTarget() {
  $('font-target').textContent = `应用到${fontTarget === 'fontBody' ? '正文' : '标题'}`;
}

async function scanFonts() {
  const status = $('font-status');
  if (typeof window.queryLocalFonts !== 'function') {
    status.textContent = '当前浏览器不支持本地字体读取，可直接输入字体名';
    return;
  }
  status.textContent = '扫描中…';
  try {
    const faces = await window.queryLocalFonts();
    const seen = new Map();
    for (const face of faces) {
      const family = String(face.family || '').trim();
      if (!family) continue;
      const fullName = String(face.fullName || family).trim() || family;
      const key = fullName.toLowerCase();
      if (!seen.has(key)) seen.set(key, { family, fullName });
    }
    fontFaces = [...seen.values()].sort((a, b) => {
      const ca = CJK_HEAD.test(a.fullName) ? 0 : 1;
      const cb = CJK_HEAD.test(b.fullName) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return a.fullName.localeCompare(b.fullName, 'zh-Hans-CN');
    });

    const dl = $('font-options');
    dl.textContent = '';
    for (const f of fontFaces) {
      const opt = document.createElement('option');
      opt.value = f.fullName;
      dl.appendChild(opt);
    }

    renderFontList();
    status.textContent = `找到 ${fontFaces.length} 个字体，点击列表任一项即可应用`;
  } catch (e) {
    status.textContent = '未获得字体访问权限，可直接输入字体名';
  }
}

boot();
