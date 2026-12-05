// 生成「诗库集子 · book id 对照表」网页（离线可读，数据内嵌）
// node scripts/build-book-id-table.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const idx = readJson('extension/data/index.json');
const off = readJson('extension/data/index.offline.json');
const zenShi = readJson('sources/zdic-shi/catalog.json');
const zenCi = readJson('sources/zdic-ciji/catalog.json');
const sourcePages = readJson('governance/source-pages.json');

const groupOf = new Map();
for (const g of idx.groups || []) {
  if (g.mode === 'authors') continue;
  for (const k of g.pools || []) groupOf.set(k, g.label || g.key);
}
const groupLabel = key => groupOf.get(key) || '按作者';

const shiIds = new Map(zenShi.map(b => [b.title, String(b.id)]));
const ciIds = new Map(zenCi.map(b => [b.title, String(b.id)]));

// 源站没有「汉典目录 id」的集子，用抓取时实际使用的 book id / 书键
const extra = {
  'ciji|花间集': { site: '古诗文网', id: 'c32bcb6bbc93' },
  'ciji|尊前集': { site: '典藏网', id: '9854' },
  'ciji|东山词': { site: '典藏网', id: '16604' },
  'ciji|惜香乐府': { site: '典藏网', id: '10211' },
  'ciji|山中白云词': { site: '典藏网', id: '9092' },
  'shiji|明诗别裁集': { site: '典藏网', id: '11146' },
};
for (const name of Object.keys(sourcePages.songmingjiaci || {})) {
  extra[`songmingjiaci|${name}`] = { site: '识典古籍', id: 'SDZJ0286' };
}

const ziyeKeys = {
  '元好问诗集': 'yuanhaowen-shi', '元好问词集': 'yuanhaowen-ci', '王冕诗文集': 'wangmian',
  '张翥诗全集': 'zhangzhu-shi', '张翥词全集': 'zhangzhu-ci', '刘因诗词集': 'liuyin',
  '刘基诗集': 'liuji-shi', '刘基词集': 'liuji-ci', '高启诗集': 'gaoqi-shi', '高启词集': 'gaoqi-ci',
  '杨基诗选集': 'yangji', '徐贲诗选集': 'xuben', '张羽诗选集': 'zhangyu',
  '杨慎诗选集': 'yangshen-shi', '杨慎词集': 'yangshen-ci',
};
const ciFromSong = new Set(['后村长短句', '樵歌', '须溪词', '于湖词', '龙川词', '花外集', '草窗词']);
const shiFromSong = new Set(['诚斋集', '简斋集', '临川集', '山谷诗集', '石湖诗集']);
const gushiwenAuthors = new Set(['何景明诗集', '唐寅诗集', '夏完淳诗集', '徐渭诗集', '李东阳诗集', '李攀龙诗集', '李梦阳诗集', '王世贞诗集', '袁中道诗集', '袁宏道诗集', '袁宗道诗集', '谢榛诗集', '谭元春诗集', '钟惺诗集', '陈子龙诗集']);

function noIdNote(key, name) {
  // 子夜星系：注明书键；raw 目录不在本机时额外标注（如 yangshen-*，另一台机器抓的）
  if (ziyeKeys[name]) {
    const dir = `sources/ziyexing/${ziyeKeys[name]}`;
    return fs.existsSync(path.join(ROOT, dir))
      ? `子夜星书键 ${ziyeKeys[name]}`
      : `子夜星书键 ${ziyeKeys[name]}（raw 未抓 / 不在本机）`;
  }
  if (ciFromSong.has(name)) return '从全宋词辑出';
  if (shiFromSong.has(name)) return '从全宋诗辑出';
  if (gushiwenAuthors.has(name)) return '古诗文网作者页';
  if (name === '明词综') return '子夜星书键 mingcizong';
  if (name === '全金元词' || name === '全唐五代词') return '殆知阁文本';
  if (key === 'quansongshi') return '离线全宋诗';
  if (key === 'zdic') return '汉典全宋词目录';
  if (key === 'selected' || key === 'core') return '选本/合集，无单本 id';
  if (name === '全唐诗' || name === '全宋词') return 'chinese-poetry 外部库，无 raw';
  return '源站无单本 book id';
}

const rows = [];
const PREVIEW_ROOT = 'analysis/raw-preview';

/** 把要预览的 raw 文件镜像到 analysis/raw-preview/ 下，相对路径即可在面板/本地打开。
 *  用硬链接（同盘）避免成倍占空间；已有文件不重复处理，历史多余文件不影响使用。
 *  fixCharset：正文已是 UTF-8 但 meta 仍声明 gb2312 的页面（子夜星系列），镜像时改写声明，
 *  不能走硬链接（改链接文件会动到源文件）。 */
function stageRaw(rel, fixCharset = false) {
  if (!rel || !fs.existsSync(path.join(ROOT, rel))) return null;
  const destRel = path.join(PREVIEW_ROOT, rel).split(path.sep).join('/');
  const dest = path.join(ROOT, destRel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (!fs.existsSync(dest) || fixCharset) {
    if (fixCharset) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      fs.rmSync(dest, { force: true }); // dest 可能是硬链接，先删再写，避免改到源文件
      fs.writeFileSync(dest, text.replace(/(charset\s*=\s*)gb2312/gi, '$1utf-8'));
    } else {
      try { fs.linkSync(path.join(ROOT, rel), dest); }
      catch { fs.copyFileSync(path.join(ROOT, rel), dest); }
    }
  }
  return destRel.replace(/^analysis\//, '');
}

const natCmp = (a, b) => {
  const ax = a.split(/(\d+)/), bx = b.split(/(\d+)/);
  for (let i = 0; i < Math.max(ax.length, bx.length); i++) {
    const x = ax[i] || '', y = bx[i] || '';
    if (x === y) continue;
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(x) - Number(y);
    return x.localeCompare(y, 'zh-Hans-CN');
  }
  return 0;
};
const listAll = (dir, filter = () => true) => {
  try {
    return fs.readdirSync(path.join(ROOT, dir)).filter(filter).sort(natCmp).map(f => `${dir}/${f}`);
  } catch { return []; }
};
const readJsonSafe = rel => {
  try { return readJson(rel); } catch { return null; }
};

/** 每个集子对应的 raw 文件列表（fetch 脚本约定的落盘路径；多文件全列，前端可展开） */
function rawFor(key, name) {
  if (key === 'shiji' && shiIds.has(name)) {
    const id = shiIds.get(name);
    const vols = zenShi.find(b => String(b.id) === id)?.vols || [];
    const files = vols.map(v => `sources/zdic-shi/raw/${id}-${v}.html`).filter(p => fs.existsSync(path.join(ROOT, p)));
    return files.length ? { files, unit: '卷' } : null;
  }
  if (key === 'ciji' && ciIds.has(name)) {
    return { files: [`sources/zdic-ciji/raw/${ciIds.get(name)}.html`], unit: '页' };
  }
  if (key === 'ciji' && name === '明词综') {
    const files = listAll('sources/mingcizong', f => f.endsWith('.htm'));
    return files.length ? { files, unit: '页', fix: true } : null;
  }
  if (key === 'songmingjiaci') {
    const raw = sourcePages.songmingjiaci?.[name]?.raw;
    return raw ? { files: [raw], unit: '页' } : null;
  }
  const cijiAddDirs = { '花间集': 'huajianji', '尊前集': 'zunqianji', '东山词': 'dongshan', '惜香乐府': 'xishang', '山中白云词': 'shanzhong' };
  if (key === 'ciji' && cijiAddDirs[name]) {
    const dir = `sources/ciji-add/${cijiAddDirs[name]}`;
    const chapters = readJsonSafe(`${dir}/chapters.json`);
    if (chapters?.length) {
      const files = chapters.map(c => `${dir}/${c.id}.html`).filter(p => fs.existsSync(path.join(ROOT, p)));
      return files.length ? { files, unit: '章' } : null;
    }
  }
  if (key === 'shiji' && name === '明诗别裁集') {
    const files = listAll('sources/mingshi-biecai', f => f.endsWith('.html'));
    return files.length ? { files, unit: '卷' } : null;
  }
  if (ziyeKeys[name]) {
    const dir = `sources/ziyexing/${ziyeKeys[name]}`;
    const pages = listAll(dir, f => f.endsWith('.htm') && f !== '_index.htm');
    // 单页成集（如高启词《扣舷集》一卷，pages.json 为 []）：_index.htm 本身就是正文页，
    // 不能当目录页排除，否则整本集子会显示「无 raw」。
    const files = pages.length ? pages : listAll(dir, f => f.endsWith('.htm'));
    return files.length ? { files, unit: '页', fix: true } : null;
  }
  if (gushiwenAuthors.has(name)) {
    const p = `sources/gushiwen/${name.replace(/(诗集|词集)$/, '')}.json`;
    if (fs.existsSync(path.join(ROOT, p))) return { files: [p], unit: '个 JSON' };
  }
  if (key === 'zdic') {
    const files = listAll('sources/zdic-quansongci/raw', f => f.endsWith('.html'));
    return files.length ? { files, unit: '卷' } : null;
  }
  if (key === 'selected' && name === '宋词三百首') {
    const files = listAll('sources/guoxue/songcisanbaishou/raw', f => f.endsWith('.html'));
    return files.length ? { files, unit: '页' } : null;
  }
  if (key === 'guwendao') {
    const files = listAll('sources/guwendao-xianqin/raw', f => f.endsWith('.html'));
    return files.length ? { files, unit: '页' } : null;
  }
  if (key === 'yuanqu300') {
    const files = listAll('sources/yuanqu300/raw', f => f.endsWith('.html'));
    return files.length ? { files, unit: '页' } : null;
  }
  return null;
}

for (const p of [...idx.pools, ...(off.pools || [])]) {
  const key = p.key;
  for (const [name, count] of Object.entries(p.collections || {})) {
    const e = extra[`${key}|${name}`];
    let idSite = '', idValue = '';
    if (e) {
      idSite = e.site;
      idValue = e.id;
    } else if (key === 'shiji' && shiIds.has(name)) {
      idSite = '汉典';
      idValue = shiIds.get(name);
    } else if (key === 'ciji' && ciIds.has(name)) {
      idSite = '汉典';
      idValue = ciIds.get(name);
    }
    const raw = rawFor(key, name);
    const rawFiles = (raw ? raw.files : []).map(f => stageRaw(f, raw.fix)).filter(Boolean);
    rows.push({
      name, pool: key, poolLabel: p.label || key, group: groupLabel(key), count: Number(count) || 0,
      idSite, idValue, note: idValue ? '' : noIdNote(key, name),
      rawFiles, rawUnit: rawFiles.length ? raw.unit : '',
      featured: key === 'shiji' && name === '陶渊明诗全集',
    });
  }
}
rows.sort((a, b) => {
  const order = ['精选集', 'chinese-poetry', '综合', '词集', '诗集', '按作者'];
  return order.indexOf(a.group) - order.indexOf(b.group)
    || a.pool.localeCompare(b.pool)
    || b.count - a.count
    || a.name.localeCompare(b.name, 'zh-Hans-CN');
});

const withId = rows.filter(r => r.idValue).length;
const withRaw = rows.filter(r => r.rawFiles.length).length;
const rawFileTotal = rows.reduce((n, r) => n + r.rawFiles.length, 0);
const groups = [...new Set(rows.map(r => r.group))];
const pools = [...new Set(rows.map(r => r.pool))];
const data = JSON.stringify(rows).replace(/</g, '\\u003c');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>诗库集子 · book id 对照表</title>
<style>
  :root {
    --paper: #f7f4ec; --paper2: #fffdf7; --ink: #25211b; --ink2: #5d574d;
    --line: #ded6c5; --accent: #8b3a2f; --accent-soft: #f3e4df;
    --muted: #968e80; --shadow: 0 12px 36px rgba(60,48,30,.08);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 42px 24px 64px; background: var(--paper); color: var(--ink);
    font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif;
    line-height: 1.6;
  }
  .wrap { max-width: 1180px; margin: 0 auto; }
  header { border-bottom: 1px solid var(--line); padding-bottom: 22px; margin-bottom: 22px; }
  h1 { font-size: 30px; letter-spacing: .08em; margin: 0 0 8px; font-weight: 600; }
  .sub { color: var(--ink2); font-size: 14px; }
  .sub b { color: var(--accent); font-weight: 600; }
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 18px 0 14px;
  }
  input[type=search], select {
    font: inherit; font-size: 14px; color: var(--ink); background: var(--paper2);
    border: 1px solid var(--line); border-radius: 6px; padding: 8px 11px; outline: none;
  }
  input[type=search] { flex: 1 1 260px; min-width: 220px; }
  input[type=search]:focus, select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  label.chk { font-size: 13px; color: var(--ink2); display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .count-line { font-size: 13px; color: var(--muted); margin: 0 0 10px; }
  .card { background: var(--paper2); border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); overflow: hidden; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  thead th {
    position: sticky; top: 0; background: #efe9dc; border-bottom: 1px solid var(--line);
    text-align: left; padding: 11px 14px; font-weight: 600; font-size: 13px; letter-spacing: .06em;
    cursor: pointer; user-select: none; white-space: nowrap;
  }
  thead th:hover { color: var(--accent); }
  thead th::after { content: " ↕"; color: var(--muted); font-size: 11px; }
  thead th.sorted-asc::after { content: " ↑"; color: var(--accent); }
  thead th.sorted-desc::after { content: " ↓"; color: var(--accent); }
  tbody td { border-bottom: 1px solid #ede7da; padding: 10px 14px; vertical-align: middle; }
  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:hover { background: #fbf8f1; }
  tbody tr.featured { background: var(--accent-soft); }
  .name { font-size: 15px; font-weight: 600; }
  .meta { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .tag { display: inline-block; font-size: 11px; color: var(--accent); border: 1px solid var(--accent); border-radius: 3px; padding: 0 5px; margin-left: 7px; vertical-align: 2px; }
  .pool { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
  .pool small { display: block; font-family: inherit; color: var(--muted); font-size: 11px; margin-top: 2px; }
  .grp { display: inline-block; border-radius: 4px; padding: 2px 8px; background: #eee8db; color: var(--ink2); font-size: 12.5px; white-space: nowrap; }
  .bid { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; font-weight: 600; }
  .bid .site { font-family: inherit; font-weight: 400; font-size: 11px; color: var(--muted); margin-right: 6px; }
  .none { color: #aaa398; font-size: 13px; }
  .none small { display: block; font-size: 11px; color: #bbb4a8; margin-top: 2px; }
  .rawlink { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: var(--accent); text-decoration: none; border-bottom: 1px dashed #cfa9a1; cursor: pointer; }
  .rawlink:hover { color: #6d2b22; border-bottom-style: solid; }
  .rawopen { display: inline-block; margin-left: 6px; font-size: 12px; line-height: 1; color: var(--muted); text-decoration: none; border: 1px solid var(--line); border-radius: 4px; padding: 2px 5px; }
  .rawopen:hover { color: var(--accent); border-color: var(--accent); }
  .rawcell small { display: block; font-size: 11px; color: var(--muted); margin-top: 2px; }
  .rawtoggle { display: block; margin-top: 3px; font: inherit; font-size: 11px; color: var(--muted); background: transparent; border: 0; padding: 0; cursor: pointer; }
  .rawtoggle:hover { color: var(--accent); }
  .rawlist { margin-top: 5px; max-height: 200px; overflow: auto; border-left: 2px solid var(--line); padding-left: 8px; display: grid; gap: 3px; }
  .rawlist[hidden] { display: none; }
  .rawitem { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .rawitem .rawopen { margin-left: 0; }
  .modal { position: fixed; inset: 0; background: rgba(38,32,24,.55); display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 50; }
  .modal[hidden] { display: none; }
  .modal-card { width: min(980px, 100%); height: min(88vh, 900px); background: var(--paper2); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 24px 60px rgba(30,24,14,.35); display: flex; flex-direction: column; overflow: hidden; }
  .modal-head { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--line); background: #efe9dc; }
  .modal-title { flex: 1; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: var(--ink2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .modal-close { font: inherit; font-size: 13px; color: var(--ink2); background: transparent; border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
  .modal-close:hover { color: var(--accent); border-color: var(--accent); }
  .modal-frame { flex: 1; border: 0; background: #fff; width: 100%; }
  .sidepanel { position: fixed; top: 0; right: 0; bottom: 0; width: var(--side-w, min(620px, 55vw)); z-index: 30; display: flex; flex-direction: column; background: var(--paper2); border-left: 1px solid var(--line); box-shadow: -12px 0 32px rgba(30,24,14,.14); }
  .side-resize { position: absolute; top: 0; left: -4px; width: 8px; height: 100%; cursor: col-resize; z-index: 2; }
  .side-resize:hover { background: rgba(196,90,74,.25); }
  body.resizing { cursor: col-resize; user-select: none; }
  .sidepanel[hidden] { display: none; }
  .side-head { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--line); background: #efe9dc; }
  .side-title { flex: 1; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: var(--ink2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .side-frame { flex: 1; border: 0; background: #fff; width: 100%; }
  body.side-open .wrap { margin-right: var(--side-w, min(620px, 55vw)); }
  .wrap { transition: margin-right .25s ease; }
  .viewmode { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); }
  .viewmode select { font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper2); color: var(--ink); }
  @media (max-width: 720px) { body.side-open .wrap { margin-right: 0; } .sidepanel { width: 100vw; } .side-resize { display: none; } }
  .empty { padding: 40px; text-align: center; color: var(--muted); }
  footer { margin-top: 20px; color: var(--muted); font-size: 12.5px; line-height: 1.8; }
  footer code { font-family: ui-monospace, monospace; color: var(--ink2); }
  html[data-theme="dark"]{
    --paper:#151310; --paper2:#1e1b16; --ink:#e8e2d6; --ink2:#b3aa9a;
    --line:#2e2a23; --accent:#d07a68; --accent-soft:#3a2622; --muted:#968e80;
    --shadow:0 12px 36px rgba(0,0,0,.4);
  }
  html[data-theme="dark"] thead th{background:#262219}
  html[data-theme="dark"] tbody td{border-bottom-color:#2b261f}
  html[data-theme="dark"] tbody tr:hover{background:#25211a}
  html[data-theme="dark"] tbody tr.featured{background:#3a2622}
  html[data-theme="dark"] .grp{background:#2b261e;color:#b3aa9a}
  html[data-theme="dark"] .modal-head, html[data-theme="dark"] .side-head{background:#262219}
  html[data-theme="dark"] .modal-frame, html[data-theme="dark"] .side-frame{background:#1e1b16}
  html[data-theme="dark"] .none{color:#8f887a}
  html[data-theme="dark"] .none small{color:#7d766a}
  html[data-theme="dark"] .rawlink{color:#d07a68;border-bottom-color:#8a4f45}
  html[data-theme="dark"] .rawlink:hover{color:#e09585}
  .theme-btn{font:inherit;font-size:12.5px;padding:6px 11px;border:1px solid var(--line);border-radius:6px;background:var(--paper2);color:var(--ink);cursor:pointer}
  @media (max-width: 720px) {
    body { padding: 24px 12px 48px; }
    th, td { padding: 9px 10px; }
    .meta, .pool small { display: none; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>诗库集子 · book id 对照表</h1>
    <div class="sub">共 <b>${rows.length}</b> 个集子 · ${pools.length} 个池 · <b>${withId}</b> 个有源站 book id · <b>${withRaw}</b> 个集子可看 raw（共 ${rawFileTotal} 个文件）。陶渊明诗全集（汉典 <b>1197</b>）是本表的一个样例。</div>
    <div style="margin-top:10px"><button id="theme" class="theme-btn" type="button">深色</button></div>
  </header>
  <div class="toolbar">
    <input id="q" type="search" placeholder="搜集子名 / 池 / 类别 / book id">
    <select id="group"><option value="">全部显示类别</option>${groups.map(g => `<option>${g}</option>`).join('')}</select>
    <select id="pool"><option value="">全部池子</option>${pools.map(p => `<option>${p}</option>`).join('')}</select>
    <label class="viewmode">raw 文件
      <select id="hasraw">
        <option value="">全部</option>
        <option value="yes">有（可预览）</option>
        <option value="no">无（未抓 / 不在本机）</option>
      </select>
    </label>
    <label class="viewmode">book id
      <select id="hasid">
        <option value="">全部</option>
        <option value="yes">有</option>
        <option value="no">无</option>
      </select>
    </label>
    <label class="viewmode">预览方式
      <select id="viewMode">
        <option value="modal">浮层</option>
        <option value="side">右侧嵌入式</option>
      </select>
    </label>
  </div>
  <div class="count-line" id="countLine"></div>
  <div class="card">
    <table id="t">
      <thead><tr>
        <th data-k="name">集子名字</th><th data-k="pool">所属池子</th>
        <th data-k="group">所属显示类别</th>        <th data-k="rawFiles">raw 文件</th><th data-k="idValue">book id</th>
      </tr></thead>
      <tbody id="body"></tbody>
    </table>
    <div class="empty" id="empty" hidden>没有匹配的集子</div>
  </div>
  <footer>
    说明：book id 取自各源站实际使用的编号。汉典 id 来自 <code>sources/zdic-*/catalog.json</code>；识典古籍为书号 <code>SDZJ0286</code>；典藏网 / 古诗文网为抓取目录页时的 book id。没有单本编号的集子标“—”，并在下方注明来源形态（按作者抓取、从总辑辑出、子夜星书键等）。
    raw 文件按 fetch 脚本的落盘约定列出，已镜像到 <code>analysis/raw-preview/</code>：点文件名在本页浮层里预览，点旁边的 <span class="rawopen" style="pointer-events:none">↗</span> 在新标签页打开；多卷 / 多章的集子点「共 N 卷 / 章 / 页 ▾」展开完整文件列表。
  </footer>
</div>
<div class="modal" id="modal" hidden>
  <div class="modal-card">
    <div class="modal-head">
      <div class="modal-title" id="modalTitle"></div>
      <a class="rawopen" id="modalOpen" href="#" target="_blank" rel="noopener">↗ 新标签</a>
      <button class="modal-close" id="modalClose" type="button">关闭 ✕</button>
    </div>
    <iframe class="modal-frame" id="modalFrame" title="raw 预览"></iframe>
  </div>
</div>
<div class="sidepanel" id="sidePanel" hidden>
  <div class="side-resize" id="sideResize" title="拖动调整宽度"></div>
  <div class="side-head">
    <div class="side-title" id="sideTitle"></div>
    <a class="rawopen" id="sideOpen" href="#" target="_blank" rel="noopener">↗ 新标签</a>
    <button class="modal-close" id="sideClose" type="button">关闭 ✕</button>
  </div>
  <iframe class="side-frame" id="sideFrame" title="raw 预览"></iframe>
</div>
<script>
const ROWS = ${data};
const q = document.getElementById('q');
const groupSel = document.getElementById('group');
const poolSel = document.getElementById('pool');
const hasId = document.getElementById('hasid');
const hasRaw = document.getElementById('hasraw');
const tbody = document.getElementById('body');
const empty = document.getElementById('empty');
const countLine = document.getElementById('countLine');
let sortKey = '', sortDir = 1;

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = n => n.toLocaleString('zh-CN');
const base = p => String(p).split('/').pop();

const rawCell = r => {
  const files = r.rawFiles || [];
  if (!files.length) return '<span class="none">—</span>';
  const parts = [
    '<a class="rawlink" href="' + esc(files[0]) + '" data-raw="' + esc(files[0]) + '">' + esc(base(files[0])) + '</a>',
    '<a class="rawopen" href="' + esc(files[0]) + '" target="_blank" rel="noopener" title="新标签页打开">↗</a>',
  ];
  if (files.length > 1) {
    const unit = esc(r.rawUnit || '个文件');
    parts.push('<button class="rawtoggle" type="button" data-n="' + files.length + '" data-unit="' + unit + '">共 ' + files.length + ' ' + unit + ' ▾</button>');
    parts.push('<div class="rawlist" hidden>' + files.map(f =>
      '<div class="rawitem"><a class="rawlink" href="' + esc(f) + '" data-raw="' + esc(f) + '">' + esc(base(f)) + '</a>'
      + '<a class="rawopen" href="' + esc(f) + '" target="_blank" rel="noopener" title="新标签页打开">↗</a></div>'
    ).join('') + '</div>');
  } else {
    parts.push('<small>' + esc(r.rawUnit === '个 JSON' ? 'JSON 数据' : '1 ' + (r.rawUnit || '个文件')) + '</small>');
  }
  return parts.join('');
};

function render() {
  const term = q.value.trim().toLowerCase();
  let list = ROWS.filter(r => {
    if (groupSel.value && r.group !== groupSel.value) return false;
    if (poolSel.value && r.pool !== poolSel.value) return false;
    if (hasId.value === 'yes' && !r.idValue) return false;
    if (hasId.value === 'no' && r.idValue) return false;
    const hasFiles = (r.rawFiles || []).length > 0;
    if (hasRaw.value === 'yes' && !hasFiles) return false;
    if (hasRaw.value === 'no' && hasFiles) return false;
    if (!term) return true;
    return [r.name, r.pool, r.poolLabel, r.group, r.idSite, r.idValue, r.note, ...(r.rawFiles || [])]
      .some(v => String(v).toLowerCase().includes(term));
  });
  if (sortKey) {
    list = [...list].sort((a, b) => {
      const pick = r => sortKey === 'idValue' ? (r.idValue || '~')
        : sortKey === 'rawFiles' ? ((r.rawFiles || [])[0] || '~')
        : r[sortKey];
      const x = String(pick(a));
      const y = String(pick(b));
      return x.localeCompare(y, 'zh-Hans-CN') * sortDir;
    });
  }
  tbody.innerHTML = list.map(r => \`<tr\${r.featured ? ' class="featured"' : ''}>
    <td><div class="name">\${esc(r.name)}\${r.featured ? '<span class="tag">样例</span>' : ''}</div><div class="meta">\${fmt(r.count)} 首</div></td>
    <td><span class="pool">\${esc(r.pool)}<small>\${esc(r.poolLabel)}</small></span></td>
    <td><span class="grp">\${esc(r.group)}</span></td>
    <td class="rawcell">\${rawCell(r)}</td>
    <td>\${r.idValue
      ? \`<span class="bid"><span class="site">\${esc(r.idSite)}</span>\${esc(r.idValue)}</span>\`
      : \`<span class="none">—<small>\${esc(r.note || '无单本 book id')}</small></span>\`}</td>
  </tr>\`).join('');
  empty.hidden = list.length > 0;
  countLine.textContent = \`显示 \${list.length} / \${ROWS.length} 个集子\`;
}

[q, groupSel, poolSel, hasId, hasRaw].forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', render));
document.querySelectorAll('thead th').forEach(th => th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; }
  document.querySelectorAll('thead th').forEach(x => { x.classList.remove('sorted-asc', 'sorted-desc'); });
  th.classList.add(sortDir > 0 ? 'sorted-asc' : 'sorted-desc');
  render();
}));

const modal = document.getElementById('modal');
const modalFrame = document.getElementById('modalFrame');
const modalTitle = document.getElementById('modalTitle');
const modalOpen = document.getElementById('modalOpen');
const openModal = src => {
  modalTitle.textContent = src;
  modalOpen.href = src;
  modalFrame.src = src;
  modal.hidden = false;
};
const closeModal = () => {
  modal.hidden = true;
  modalFrame.src = 'about:blank';
};
document.getElementById('modalClose').addEventListener('click', closeModal);
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

const viewMode = document.getElementById('viewMode');
const sidePanel = document.getElementById('sidePanel');
const sideFrame = document.getElementById('sideFrame');
const sideTitle = document.getElementById('sideTitle');
const sideOpen = document.getElementById('sideOpen');
const openSide = src => {
  sideTitle.textContent = src;
  sideOpen.href = src;
  sideFrame.src = src;
  sidePanel.hidden = false;
  document.body.classList.add('side-open');
};
const closeSide = () => {
  sidePanel.hidden = true;
  sideFrame.src = 'about:blank';
  document.body.classList.remove('side-open');
};
document.getElementById('sideClose').addEventListener('click', closeSide);
const setSideW = px => {
  px = Math.max(320, Math.min(px, window.innerWidth - 320));
  document.documentElement.style.setProperty('--side-w', px + 'px');
};
try {
  const savedW = parseInt(localStorage.getItem('sidePanelWidth'), 10);
  if (savedW) setSideW(savedW);
} catch {}
const sideResize = document.getElementById('sideResize');
sideResize.addEventListener('mousedown', e => {
  e.preventDefault();
  document.body.classList.add('resizing');
  sideFrame.style.pointerEvents = 'none';
  const onMove = ev => setSideW(window.innerWidth - ev.clientX);
  const onUp = () => {
    document.body.classList.remove('resizing');
    sideFrame.style.pointerEvents = '';
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    try { localStorage.setItem('sidePanelWidth', parseInt(getComputedStyle(document.documentElement).getPropertyValue('--side-w'), 10) || ''); } catch {}
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
});
try { viewMode.value = localStorage.getItem('previewMode') || 'modal'; } catch {}
viewMode.addEventListener('change', () => {
  try { localStorage.setItem('previewMode', viewMode.value); } catch {}
  if (viewMode.value !== 'side') closeSide();
});
const openPreview = src => viewMode.value === 'side' ? openSide(src) : openModal(src);
tbody.addEventListener('click', e => {
  const toggle = e.target.closest('.rawtoggle');
  if (toggle) {
    const list = toggle.nextElementSibling;
    const open = list.hidden;
    list.hidden = !open;
    toggle.textContent = open
      ? '收起 ▴'
      : '共 ' + toggle.dataset.n + ' ' + toggle.dataset.unit + ' ▾';
    return;
  }
  const a = e.target.closest('a.rawlink');
  if (!a) return;
  e.preventDefault();
  openPreview(a.dataset.raw);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!modal.hidden) closeModal();
  else if (!sidePanel.hidden) closeSide();
});
/* 主题：本地记忆，默认跟随系统 */
const themeBtn = document.getElementById('theme');
const THEME_KEY = 'bookIdTableTheme';
function applyTheme(t) {
  document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
  themeBtn.textContent = t === 'dark' ? '浅色' : '深色';
}
let savedTheme = null;
try { savedTheme = localStorage.getItem(THEME_KEY); } catch {}
applyTheme(savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch {}
});
render();
</script>
</body>
</html>
`;

const out = path.join(ROOT, 'analysis/book-id-table.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`写出 ${out}：${rows.length} 个集子，${withId} 个有 book id，${withRaw} 个集子 / ${rawFileTotal} 个 raw 文件可预览`);
