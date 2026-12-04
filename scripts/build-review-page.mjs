// 生成人工确认页：把候选条目逐行摊开，点行切换归属，导出结果给 --apply 用。
//   node scripts/build-review-page.mjs
import fs from 'fs';

const data = JSON.parse(fs.readFileSync('analysis/meta-split-candidates.json', 'utf8'));
const essays = fs
  .readFileSync('analysis/meta-split-essays.tsv', 'utf8')
  .split('\n').slice(1).filter(Boolean)
  .map(l => { const [pool, collection, id, title, chars] = l.split('\t'); return { pool, collection, id, title, chars: +chars }; });

// 预填：检出序 / 检出尾巴的地方先标上，用户只改错的
const pre = data.map(d => {
  const marks = d.lines.map(() => 'body');
  if (d.prefaceEnd) for (let i = 0; i < d.prefaceEnd; i++) marks[i] = 'pre';
  if (d.tailFrom !== null && d.tailFrom !== undefined) {
    const k = d.kind === 'source' ? 'src' : 'ann';
    for (let i = d.tailFrom; i < marks.length; i++) marks[i] = k;
  }
  return { id: d.id, pool: d.pool, collection: d.collection, title: d.title, kind: d.kind, lines: d.lines, marks };
});

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>附属文字拆分 · 人工确认</title>
<style>
:root{--ink:#2f2a24;--dim:#8c8377;--line:#e6ded0;--paper:#fbf8f1;--pre:#a8483a;--ann:#5c6b53;--src:#3f6a86}
*{box-sizing:border-box}
body{margin:0;font:14px/1.7 "Noto Serif SC","Songti SC",serif;color:var(--ink);background:#f2ede3}
.app{display:flex;height:100vh}
.side{width:300px;flex:0 0 300px;border-right:1px solid var(--line);background:var(--paper);display:flex;flex-direction:column}
.side h1{font-size:15px;margin:0;padding:14px 16px 8px;letter-spacing:.05em}
.stat{padding:0 16px 10px;color:var(--dim);font-size:12px}
.filters{display:flex;gap:6px;padding:0 12px 10px;flex-wrap:wrap}
.filters button{font:inherit;font-size:12px;padding:3px 9px;border:1px solid var(--line);background:#fff;border-radius:2px;cursor:pointer;color:var(--dim)}
.filters button.on{background:var(--ink);color:#fff;border-color:var(--ink)}
.list{overflow:auto;flex:1}
.item{padding:8px 14px;border-bottom:1px solid #efe9dd;cursor:pointer;font-size:13px}
.item:hover{background:#f6f1e6}
.item.cur{background:#efe7d6;box-shadow:inset 3px 0 0 var(--ink)}
.item .t{font-weight:600}
.item .m{color:var(--dim);font-size:12px}
.item .tag{display:inline-block;font-size:11px;padding:0 5px;border-radius:2px;margin-left:4px;border:1px solid var(--line)}
.tag.done{background:#5c6b53;color:#fff;border-color:#5c6b53}
.tag.skip{background:#c9bfa9;color:#fff;border-color:#c9bfa9}
.main{flex:1;display:flex;flex-direction:column;overflow:hidden}
.bar{display:flex;align-items:center;gap:10px;padding:10px 18px;border-bottom:1px solid var(--line);background:var(--paper)}
.bar .ttl{font-size:15px;font-weight:600}
.bar .sub{color:var(--dim);font-size:12px}
.bar .sp{flex:1}
.bar button{font:inherit;font-size:13px;padding:4px 12px;border:1px solid var(--line);background:#fff;border-radius:2px;cursor:pointer}
.bar button.primary{background:var(--ink);color:#fff;border-color:var(--ink)}
.bar button.ghost{color:var(--dim)}
.body{flex:1;overflow:auto;padding:22px 26px 120px;background:var(--paper)}
.poem{max-width:760px;margin:0 auto}
.hint{color:var(--dim);font-size:12px;margin-bottom:14px}
.ln{display:flex;gap:10px;padding:2px 6px;border-radius:2px;cursor:pointer;align-items:baseline}
.ln:hover{background:#f3eee2}
.ln.sel{outline:2px solid #a8483a;outline-offset:-2px}
.ln .n{width:26px;flex:0 0 26px;text-align:right;color:#c3baaa;font:11px/1.7 ui-monospace,monospace}
.ln .x{flex:1;white-space:pre-wrap}
.ln .k{font-size:11px;padding:0 5px;border-radius:2px;color:#fff;opacity:0}
.ln.pre{background:#fbf0ed}.ln.pre .k{background:var(--pre);opacity:1}
.ln.ann{background:#f1f4ef}.ln.ann .k{background:var(--ann);opacity:1}
.ln.src{background:#eef3f7}.ln.src .k{background:var(--src);opacity:1}
.ln.pre .x{color:#8f4237}.ln.ann .x{color:#4d5a46}.ln.src .x{color:#3a5f78}
.legend{display:flex;gap:14px;font-size:12px;color:var(--dim);margin-top:18px;flex-wrap:wrap}
.legend b{font-weight:600}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px}
.foot{position:fixed;left:300px;right:0;bottom:0;background:var(--paper);border-top:1px solid var(--line);padding:10px 18px;display:flex;gap:10px;align-items:center;font-size:13px;color:var(--dim)}
.foot .sp{flex:1}
textarea{position:fixed;inset:10% 20%;width:60%;height:70%;display:none;font:12px/1.5 ui-monospace,monospace;padding:12px;border:1px solid var(--line);z-index:9}
</style></head><body>
<div class="app">
  <div class="side">
    <h1>附属文字拆分</h1>
    <div class="stat" id="stat"></div>
    <div class="filters">
      <button data-f="todo" class="on">待确认</button>
      <button data-f="all">全部</button>
      <button data-f="done">已确认</button>
      <button data-f="essay">疑似文章</button>
    </div>
    <div class="list" id="list"></div>
  </div>
  <div class="main">
    <div class="bar">
      <div><div class="ttl" id="ttl"></div><div class="sub" id="sub"></div></div>
      <div class="sp"></div>
      <button class="ghost" id="prev">上一条</button>
      <button class="ghost" id="next">下一条</button>
      <button id="skip">跳过</button>
      <button class="primary" id="ok">确认这条</button>
    </div>
    <div class="body"><div class="poem" id="poem"></div></div>
    <div class="foot">
      <span id="count"></span><span class="sp"></span>
      <button id="reset" style="font:inherit;font-size:13px;padding:4px 12px;border:1px solid var(--line);background:#fff;cursor:pointer;color:#8c8377">重置进度</button>
      <button id="export" style="font:inherit;font-size:13px;padding:4px 12px;border:1px solid var(--line);background:#fff;cursor:pointer">导出结果</button>
    </div>
  </div>
</div>
<textarea id="out" spellcheck="false"></textarea>
<script>
const DATA = ${JSON.stringify(pre)};
const ESSAYS = ${JSON.stringify(essays)};
const KEY = 'nanshan-meta-review-v1';
let store = JSON.parse(localStorage.getItem(KEY) || '{}');
let filter = 'todo', cur = 0, sel = -1;
const save = () => localStorage.setItem(KEY, JSON.stringify(store));
const st = id => store[id] || (store[id] = { marks: null, done: false, skip: false, essay: false });
const LABEL = { body: '正文', pre: '序', ann: '赏析·注', src: '校记' };
const CYCLE = ['body', 'pre', 'ann', 'src'];

function visible() {
  return DATA.filter(d => {
    const s = store[d.id];
    if (filter === 'all') return true;
    if (filter === 'done') return s && (s.done || s.skip);
    if (filter === 'essay') return ESSAYS.some(e => e.id === d.id);
    return !(s && (s.done || s.skip));
  });
}
function renderList() {
  const list = visible();
  if (cur >= list.length) cur = Math.max(0, list.length - 1);
  document.getElementById('list').innerHTML = list.map((d, i) => {
    const s = store[d.id];
    const tag = s && s.done ? '<span class="tag done">确认</span>' : s && s.skip ? '<span class="tag skip">跳过</span>' : '';
    return \`<div class="item \${i === cur ? 'cur' : ''}" data-i="\${i}"><div class="t">\${esc(d.title)}</div><div class="m">\${esc(d.collection)} · \${esc(d.kind)} · \${d.lines.length} 行\${tag}</div></div>\`;
  }).join('') || '<div class="item m">没有待确认的条目</div>';
  document.getElementById('list').querySelectorAll('.item').forEach(el => el.onclick = () => { cur = +el.dataset.i; render(); });
  document.querySelectorAll('.filters button').forEach(b => b.classList.toggle('on', b.dataset.f === filter));
  const total = DATA.length;
  const done = Object.values(store).filter(s => s.done).length, skip = Object.values(store).filter(s => s.skip).length;
  document.getElementById('stat').textContent = \`候选 \${total} 条 · 已确认 \${done} · 跳过 \${skip}\`;
}
function esc(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function render() {
  renderList();
  const list = visible();
  const d = list[cur];
  if (!d) {
    const done = Object.values(store).filter(s => s.done).length, skip = Object.values(store).filter(s => s.skip).length;
    document.getElementById('ttl').textContent = '';
    document.getElementById('sub').textContent = '';
    document.getElementById('poem').innerHTML = '<p class="hint">当前筛选下没有条目（已确认 ' + done + ' 条 · 跳过 ' + skip + ' 条 · 共 ' + DATA.length + ' 条候选）。<br>换个筛选，或点右下角「重置进度」从头再来。</p>';
    document.getElementById('count').textContent = '第 0 / ' + list.length + ' 条';
    return;
  }
  const s = st(d.id);
  if (!s.marks) s.marks = d.marks.slice();
  const marks = s.marks;
  const cnt = { body: 0, pre: 0, ann: 0, src: 0 };
  marks.forEach(m => cnt[m]++);
  document.getElementById('ttl').textContent = d.title;
  const bodyLines = marks.filter(m => m === 'body').length;
  document.getElementById('sub').textContent = \`\${d.collection} · \${d.pool} · \${d.id} · 正文 \${bodyLines} 行 / 共 \${d.lines.length} 行\`;
  document.getElementById('poem').innerHTML = '<p class="hint">点某行选中，再按 <b>1</b> 此行起为正文（上方全是序）· <b>2</b> 此行起为赏析 · <b>3</b> 此行起为校记；直接点行则逐行切换归属。</p>' +
    '<div>' + d.lines.map((l, i) => \`<div class="ln \${marks[i] === 'body' ? '' : marks[i]}" data-i="\${i}"><span class="n">\${i}</span><span class="x">\${esc(l)}</span><span class="k">\${LABEL[marks[i]]}</span></div>\`).join('') + '</div>' +
    '<div class="legend"><span><span class="dot" style="background:var(--pre)"></span>序 \${cnt.pre} 行</span><span><span class="dot" style="background:var(--ann)"></span>赏析·注 \${cnt.ann} 行</span><span><span class="dot" style="background:var(--src)"></span>校记 \${cnt.src} 行</span><span><span class="dot" style="background:#d9d2c2"></span>正文 \${bodyLines} 行</span></div>';
  const lines = document.getElementById('poem').querySelectorAll('.ln');
  lines.forEach(el => {
    el.onclick = () => {
      const i = +el.dataset.i;
      lines.forEach(x => x.classList.remove('sel'));
      el.classList.add('sel'); sel = i;
      const nx = CYCLE[(CYCLE.indexOf(marks[i]) + 1) % CYCLE.length];
      marks[i] = nx; save(); render();
    };
  });
  if (sel >= 0 && lines[sel]) { lines[sel].classList.add('sel'); lines[sel].scrollIntoView({ block: 'center' }); }
  document.getElementById('count').textContent = \`第 \${cur + 1} / \${list.length} 条\`;
}
document.querySelectorAll('.filters button').forEach(b => b.onclick = () => { filter = b.dataset.f; cur = 0; sel = -1; render(); });
document.getElementById('prev').onclick = () => { cur = Math.max(0, cur - 1); sel = -1; render(); };
document.getElementById('next').onclick = () => { cur = Math.min(visible().length - 1, cur + 1); sel = -1; render(); };
document.addEventListener('keydown', e => {
  const d = visible()[cur]; if (!d) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const s = st(d.id); s.marks = s.marks || d.marks.slice();
  if (e.key === '1' && sel >= 0) { for (let i = 0; i < s.marks.length; i++) s.marks[i] = i < sel ? 'pre' : 'body'; save(); render(); }
  else if (e.key === '2' && sel >= 0) { for (let i = 0; i < s.marks.length; i++) s.marks[i] = i < sel ? 'body' : 'ann'; save(); render(); }
  else if (e.key === '3' && sel >= 0) { for (let i = 0; i < s.marks.length; i++) s.marks[i] = i < sel ? 'body' : 'src'; save(); render(); }
  else if (e.key === 'Enter') document.getElementById('ok').click();
  else if (e.key === 'ArrowRight') document.getElementById('next').click();
  else if (e.key === 'ArrowLeft') document.getElementById('prev').click();
});
document.getElementById('skip').onclick = () => { const d = visible()[cur]; if (!d) return; const s = st(d.id); s.skip = true; s.done = false; save(); cur = Math.min(cur, visible().length - 1); render(); };
document.getElementById('ok').onclick = () => { const d = visible()[cur]; if (!d) return; const s = st(d.id); s.done = true; s.skip = false; s.marks = s.marks || d.marks; save(); cur = Math.min(cur, visible().length - 1); render(); };
document.getElementById('reset').onclick = () => {
  if (!confirm('清空本地确认进度，重新开始？')) return;
  store = {}; save(); filter = 'todo'; cur = 0; sel = -1; render();
};
document.getElementById('export').onclick = () => {
  const out = {};
  for (const [id, s] of Object.entries(store)) if (s.done && s.marks) out[id] = s.marks;
  const txt = JSON.stringify({ version: 1, at: new Date().toISOString(), marks: out }, null, 1);
  const ta = document.getElementById('out');
  ta.value = txt; ta.style.display = 'block'; ta.select();
  document.getElementById('count').textContent = \`已导出 \${Object.keys(out).length} 条，Ctrl+A/Ctrl+C 复制，或直接保存为 analysis/meta-review.json\`;
};
render();
</script></body></html>`;

fs.writeFileSync('analysis/meta-review.html', html, 'utf8');
console.log('analysis/meta-review.html', Math.round(html.length / 1024) + ' KB', data.length, '条', essays.length, '文章');
