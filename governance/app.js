/* 南山 · 数据质量治理控台前端：无框架、无依赖 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fmt = n => Number(n || 0).toLocaleString('zh-CN');
  function syncCount(el, n, clearBtn) {
    el.textContent = n ? `已选 ${n}` : '';
    el.classList.toggle('on', n > 0);
    if (clearBtn) clearBtn.hidden = n === 0;
  }

  let meta = null;
  let mode = 'all';
  let sortDir = 'asc';
  let page = 1;
  let ed = null;
  let sourceToken = null;
  const selectedGroups = new Set();
  const selectedPools = new Set();
  const excludedPools = new Set();
  const excludedColls = new Set();
  const selectedColls = new Set();
  const WHY_LABELS = [['blocked', '黑名单'], ['missing', '缺字'], ['long', '超长'], ['junk', '杂字']];
  const selectedWhys = new Set();

  const TEXT_FIELDS = ['id', 'q', 'title', 'author', 'preface', 'body', 'note', 'titleNote'];
  const LEN_FIELDS = ['titleMin', 'titleMax', 'bodyMin', 'bodyMax', 'totalMin', 'totalMax'];

  /* 与后端 split_keywords 一致：空格/逗号/分号分词，双引号保留空格 */  function splitKeywords(s) {
    const out = [];
    let buf = '', quoted = false;
    for (const ch of String(s || '')) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && (/\s/.test(ch) || ',，;；'.includes(ch))) {
        if (buf) { out.push(buf); buf = ''; }
      } else buf += ch;
    }
    if (buf) out.push(buf);
    return out;
  }

  function allKeywords() {
    const set = new Set();
    for (const f of TEXT_FIELDS) if (f !== 'id') for (const k of splitKeywords($('f-' + f).value)) set.add(k);
    return [...set].sort((a, b) => b.length - a.length);
  }

  function hl(text) {
    const keys = allKeywords();
    const s = String(text == null ? '' : text);
    if (!keys.length) return esc(s);
    const re = new RegExp('(' + keys.map(escRe).join('|') + ')', 'gi');
    return s.split(re).map((part, i) => i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part)).join('');
  }

  async function api(url, opts) {
    const res = await fetch(url, opts);
    let data;
    try { data = await res.json(); } catch { throw new Error('服务返回了非 JSON（' + res.status + '）'); }
    if (!res.ok || data.error) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function poolLabel(key) {
    const p = (meta.pools || []).find(x => x.key === key);
    return p ? (p.label || p.key) : key;
  }

  /* 集子输入框的搜索历史（最近用过的词，去重、最多 30 条） */
  const COLL_HIST_KEY = 'govCollHistory';

  function collHistory() {
    try {
      const v = JSON.parse(localStorage.getItem(COLL_HIST_KEY) || '[]');
      return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch { return []; }
  }

  function pushCollHistory(term) {
    const t = String(term || '').trim();
    if (!t) return;
    const list = [t, ...collHistory().filter(x => x !== t)].slice(0, 30);
    try { localStorage.setItem(COLL_HIST_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }

  function renderCollList() {
    const hist = collHistory();
    const seen = new Set(hist);
    $('collection-list').innerHTML =
      hist.map(c => `<option value="${esc(c)}">最近用过</option>`).join('') +
      ((meta && meta.collections) || []).filter(c => !seen.has(c.name)).slice(0, 1200)
        .map(c => `<option value="${esc(c.name)}">${fmt(c.count)} 首</option>`).join('');
  }

  function renderFacets() {
    syncCount($('group-summary'), selectedGroups.size, $('group-clear'));
    $('f-group').innerHTML = (meta.groups || []).map(g => {
      const key = g.key || '(未分组)';
      return `<label class="check"><input type="checkbox" value="${esc(key)}" ${selectedGroups.has(key) ? 'checked' : ''}><span>${esc(key)}<em>${fmt(g.count)}</em></span></label>`;
    }).join('') || '<span class="hint">无</span>';

    renderPools();
    renderCollList();
    $('total-tip').textContent = (meta.rules && meta.rules.totalLen) || '总长 = 标题 + 前言 + 正文';
    $('meta-line').textContent = `${fmt(meta.total)} 首 · ${meta.pools.length} 池 · ${meta.builtAt ? new Date(meta.builtAt).toLocaleString('zh-CN') : '未建索引'}`;
    $('stale-note').hidden = !meta.stale;
  }

  function renderPools() {
    const filter = $('f-pool-filter').value.trim().toLowerCase();
    const allowed = selectedGroups.size
      ? new Set([...selectedGroups].flatMap(g => meta.groupPools[g] || [])) : null;
    const list = (meta.pools || []).filter(p =>
      (!allowed || allowed.has(p.key)) &&
      (!filter || (p.label + p.key).toLowerCase().includes(filter)));
    $('f-pool').innerHTML = list.map(p =>
      `<label class="check"><input type="checkbox" value="${esc(p.key)}" ${selectedPools.has(p.key) ? 'checked' : ''}><span>${esc(p.label)}<em>${fmt(p.count)}</em></span></label>`
    ).join('') || '<span class="hint">无</span>';
    syncCount($('pool-summary'), selectedPools.size, $('pool-clear'));
  }

  function renderWhys() {
    $('f-why').innerHTML = WHY_LABELS.map(([v, label]) =>
      `<label class="check"><input type="checkbox" value="${v}" ${selectedWhys.has(v) ? 'checked' : ''}><span>${label}</span></label>`
    ).join('');
  }

  function renderIncluded() {
    syncCount($('coll-summary'), selectedColls.size, $('coll-clear'));
    $('coll-chips').innerHTML = [...selectedColls].map(v =>
      `<span class="chip inc" data-val="${esc(v)}" title="点击移除"><i>集子</i>${esc(v)}<b>×</b></span>`
    ).join('');
  }

  function renderExcluded() {
    const chips = [
      ...[...excludedPools].map(v => ({ kind: 'pool', v, label: poolLabel(v) })),
      ...[...excludedColls].map(v => ({ kind: 'coll', v, label: v })),
    ];
    $('excl-chip-list').innerHTML = chips.map(c =>
      `<span class="chip exc" data-kind="${c.kind}" data-val="${esc(c.v)}" title="点击移除"><i>${c.kind === 'pool' ? '池' : '集子'}</i>${esc(c.label)}<b>×</b></span>`
    ).join('');
    $('excl-clear').hidden = chips.length === 0;
  }

  function collectQuery() {    const p = new URLSearchParams();
    for (const g of selectedGroups) p.append('group', g);
    for (const k of selectedPools) p.append('pool', k);
    for (const k of excludedPools) p.append('notPool', k);
    for (const k of excludedColls) p.append('notColl', k);
    for (const k of selectedColls) p.append('coll', k);
    for (const w of selectedWhys) p.append('why', w);
    for (const f of TEXT_FIELDS) {
      const v = $('f-' + f).value.trim();
      if (v) p.set(f, v);
    }
    for (const f of LEN_FIELDS) {
      const v = $('f-' + f).value.trim();
      if (v !== '') p.set(f, v);
    }
    p.set('mode', mode);
    const pick = pickMode();
    if (pick) {
      p.set(pick === 'only' ? 'onlyRandom' : 'notRandom', '1');
      const lim = $('f-junkLimit').value.trim();
      if (lim !== '') p.set('junkLimit', lim);
    }
    if ($('f-noParen').checked) p.set('noParen', '1');
    p.set('sort', $('f-sort').value);
    p.set('dir', sortDir);
    p.set('page', String(page));
    p.set('pageSize', $('f-size').value);
    return p;
  }

  /** 搜索条件存 localStorage，刷新后原样恢复 */
  const STATE_KEY = 'govSearch';

  function saveState() {
    try { localStorage.setItem(STATE_KEY, collectQuery().toString()); } catch { /* 隐私模式等忽略 */ }
  }

  function restoreState() {
    let p;
    try { p = new URLSearchParams(localStorage.getItem(STATE_KEY) || ''); } catch { return false; }
    if (![...p.keys()].length) return false;
    for (const g of p.getAll('group')) selectedGroups.add(g);
    for (const k of p.getAll('pool')) selectedPools.add(k);
    for (const k of p.getAll('notPool')) excludedPools.add(k);
    for (const k of p.getAll('notColl')) excludedColls.add(k);
    for (const k of p.getAll('coll')) selectedColls.add(k);
    for (const w of p.getAll('why')) selectedWhys.add(w);
    renderWhys();
    renderExcluded();
    renderIncluded();
    for (const f of TEXT_FIELDS.concat(LEN_FIELDS)) {
      if (p.has(f)) $('f-' + f).value = p.get(f);
    }
    if (p.get('mode') === 'any') mode = 'any';
    setPickMode(p.get('onlyRandom') === '1' ? 'only' : (p.get('notRandom') === '1' ? 'not' : ''));
    if (p.has('junkLimit')) $('f-junkLimit').value = p.get('junkLimit');
    $('f-noParen').checked = p.get('noParen') === '1';
    document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    if (p.get('sort')) $('f-sort').value = p.get('sort');
    if (p.get('dir') === 'desc') sortDir = 'desc';
    $('dir').textContent = sortDir === 'asc' ? '升序' : '降序';
    if (p.get('pageSize')) $('f-size').value = p.get('pageSize');
    const n = Number(p.get('page'));
    page = Number.isFinite(n) && n > 0 ? n : 1;
    return true;
  }

  async function search(reset = true) {
    if (reset) page = 1;
    const p = collectQuery();
    saveState();
    pushCollHistory($('f-collection').value);
    renderCollList();
    setSearching(true);
    try {
      const r = await api('/api/search?' + p.toString());
      $('result-count').textContent = fmt(r.total);
      renderRows(r.rows);
      renderPager(r.total, r.page, r.pageSize);
    } catch (e) {
      $('result-count').textContent = '—';
      $('rows').innerHTML = '';
      $('empty').hidden = false;
      $('empty').textContent = '检索失败：' + e.message;
    } finally {
      setSearching(false);
    }
  }

  let searchTimer = null;

  function setSearching(on) {
    const box = $('loading');
    box.hidden = !on;
    document.body.classList.toggle('searching', on);
    $('filters').classList.toggle('searching', on);
    if (on) {
      $('loading-text').textContent = '检索中…';
      clearTimeout(searchTimer);
      // 条件较宽时后端要逐条比对随机口径，超过 1 秒补个说明免得以为卡死
      searchTimer = setTimeout(() => {
        if (!box.hidden) $('loading-text').textContent = '检索中…（条件较宽时需几秒）';
      }, 1000);
    } else {
      clearTimeout(searchTimer);
    }
  }

  function renderRows(rows) {
    $('empty').hidden = rows.length > 0;
    $('rows').innerHTML = rows.map(r => `
      <tr data-pool="${esc(r.pool)}" data-shard="${esc(r.shard)}" data-line="${r.lineNo}"${r.blocked ? ' class="row-blk"' : ''} data-id="${esc(r.id || '')}" data-coll="${esc(r.collection || '')}">
        <td class="sel"><input type="checkbox" class="rowcb"></td>
        <td class="ttl"><span class="dupe" title="选中本页同标题的记录">⧉</span><span class="ttl-t">${hl(r.title) || '—'}</span></td>
        <td class="note"><div class="note-t">${hl(r.note || '')}</div></td>
        <td><div class="snippet">${hl(r.bodySnippet.replace(/\r?\n/g, ''))}</div></td>
        <td><span class="tag">${hl(r.group)}</span></td>
        <td class="poolcell"><span class="poolname">${hl(poolLabel(r.pool))}</span><button type="button" class="ex" data-ex="pool" data-val="${esc(r.pool)}" title="排除整个池">排除池</button><span class="collname">${r.collection ? hl(r.collection) : '—'}</span>${r.collection ? `<button type="button" class="ex" data-ex="coll" data-val="${esc(r.collection)}" title="排除这个集子">排除</button>` : ''}</td>
        <td>${hl(r.author) || '—'}</td>
        <td class="blk">${r.blocked ? '<span class="bltag">黑名单</span>' : ''}</td>
        <td class="why">${(r.pickWhy || []).map(w => `<span class="wtag">${esc(w)}</span>`).join('')}</td>
        <td class="num">${r.titleLen}</td><td class="num">${r.bodyLen}</td><td class="num">${r.totalLen}</td>
        <td class="ops"><button type="button" class="op">编辑</button>${
          r.blocked ? '' : '<button type="button" class="op bl">拉黑</button>'}</td>
      </tr>`).join('');
    if (typeof syncSelState === 'function') syncSelState();
  }

  function renderPager(total, cur, size) {
    const pages = Math.max(1, Math.ceil(total / size));
    const nums = [];
    const from = Math.max(1, Math.min(cur - 3, pages - 6));
    const to = Math.min(pages, from + 6);
    if (from > 1) { nums.push(1); if (from > 2) nums.push('…'); }
    for (let i = from; i <= to; i++) nums.push(i);
    if (to < pages) { if (to < pages - 1) nums.push('…'); nums.push(pages); }
    $('pager').innerHTML = `
      <button type="button" data-page="${cur - 1}" ${cur <= 1 ? 'disabled' : ''}>上一页</button>
      ${nums.map(n => n === '…' ? '<span class="gap">…</span>' :
        `<button type="button" data-page="${n}" class="${n === cur ? 'on' : ''}">${n}</button>`).join('')}
      <button type="button" data-page="${cur + 1}" ${cur >= pages ? 'disabled' : ''}>下一页</button>`;
  }

  /* ---------------- 编辑抽屉 ---------------- */

  function readEditor() {
    return {
      title: $('d-title').value,
      author: $('d-author').value,
      preface: $('d-preface').value,
      body: $('d-lines').value,
      note: $('d-note').value,
      titleNote: $('d-titleNote').value,
    };
  }

  function editorLengths(v) {
    const title = v.title;
    const preface = v.preface.trim();
    const lines = v.body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const tl = title.length;
    const bl = lines.reduce((s, l) => s + l.length, 0);
    return { title: tl, body: bl, total: tl + preface.length + bl, lines: lines.length };
  }

  function updateDirty() {
    if (!ed) return;
    const v = readEditor();
    const dirty = JSON.stringify(v) !== JSON.stringify(ed.snapshot);
    $('d-save').disabled = !dirty;
    $('drawer').classList.toggle('dirty', dirty);
    const L = editorLengths(v);
    $('d-lens').innerHTML = `标题 <b>${L.title}</b> · 正文 <b>${L.body}</b> · 总长 <b>${L.total}</b> · 行数 <b>${L.lines}</b>`;
    if (!dirty && !$('d-status').classList.contains('err')) $('d-status').textContent = '无改动';
    else if (dirty) $('d-status').textContent = '有未保存的改动';
  }

  async function openEditor(row) {
    if (ed && JSON.stringify(readEditor()) !== JSON.stringify(ed.snapshot) &&
        !confirm('有未保存的改动，确定切换？')) return;
    const key = row && row.dataset
      ? { pool: row.dataset.pool, shard: row.dataset.shard, lineNo: Number(row.dataset.line) }
      : (row || {});
    const q = new URLSearchParams({ pool: key.pool, shard: key.shard, line: key.lineNo });
    let data;
    try {
      data = await api('/api/item?' + q.toString());
    } catch (e) {
      $('d-status').textContent = '读取失败：' + e.message;
      $('d-status').classList.add('err');
      return;
    }
    const lines0 = data.item.lines || [];
    // 首句汉字不足 2 个（纯标点残句等）时，改用第二句定位；仍不行再退回「标题+正文」
    const cjkCount = s => (String(s || '').match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
    const first0 = lines0[0] || data.item.title || '';
    const second0 = lines0[1] || '';
    const firstLine = cjkCount(first0) >= 2
      ? first0
      : cjkCount(second0) >= 2
        ? second0
        : [data.item.title, ...lines0].filter(Boolean).join('').slice(0, 24) || first0;
    ed = { data, firstLine };
    $('d-title-head').textContent = data.item.title || '（无题）';
    $('d-title').value = data.item.title || '';
    $('d-author').value = data.item.author || '';
    $('d-preface').value = data.item.preface || '';
    $('d-lines').value = (data.item.lines || []).join('\n');
    $('d-note').value = data.item.note || '';
    $('d-titleNote').value = data.item.titleNote || '';
    $('d-meta').innerHTML = [
      ['诗库类别', data.group], ['所属池子', poolLabel(data.pool)], ['集子', data.collection || '—'],
      ['id', data.id], ['分片', data.shard], ['行号', String(data.lineNo)],
    ].map(([k, v]) => `<b>${esc(k)}</b><span title="${esc(v)}">${esc(v)}</span>`).join('');
    $('d-stanza-tip').hidden = !data.item.stanzas;
    $('d-blacklist').disabled = !data.id;
    $('d-del').disabled = !data.id;
    $('d-status').classList.remove('err');
    $('d-status').textContent = '';
    ed.snapshot = readEditor();
    document.querySelectorAll('#rows tr').forEach(tr => tr.classList.toggle('active',
      tr.dataset.pool === key.pool && tr.dataset.shard === key.shard && tr.dataset.line === String(key.lineNo)));
    $('drawer').hidden = false;
    setPinned(pinned);
    updateDirty();
    $('d-title').focus();
    syncNav();
    srcCands = [];
    $('s-cand').hidden = true;
    $('s-cand').innerHTML = '';
    loadSource(false);
  }

  /* ---------------- 原始资料 ---------------- */

  let srcCands = [];

  function renderCands(cands, cur) {
    srcCands = Array.isArray(cands) ? cands : [];
    const sel = $('s-cand');
    if (srcCands.length <= 1) { sel.hidden = true; sel.innerHTML = ''; return; }
    const opts = srcCands.map((c, i) =>
      `<option value="${esc(c.file)}">${i + 1}. ${esc(c.file.split('/').pop())} · ${c.confidence}${c.score ? ' ' + c.score : ''}</option>`);
    if (cur && !srcCands.some(c => c.file === cur)) {
      opts.unshift(`<option value="${esc(cur)}">当前 · ${esc(cur.split('/').pop())}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = cur || srcCands[0].file;
    sel.hidden = false;
  }

  async function loadSource(all, pickFile) {
    if (!ed) return;
    const token = ed.data.id + ':' + ed.data.lineNo + ':' + ed.firstLine;
    sourceToken = token;
    $('s-status').hidden = false;
    $('s-status').textContent = '正在定位原始文件…';
    $('s-file').textContent = '—';
    $('s-frame').hidden = true;
    $('s-frame').onload = null;
    $('s-frame').srcdoc = '';
    $('s-pre').hidden = true;
    $('s-pre').textContent = '';
    const lines = ed.data.item.lines || [];
    const q = new URLSearchParams({
      pool: ed.data.pool, firstLine: ed.firstLine,
      author: ed.data.item.author || '',
      hint: (ed.firstLine === lines[1] ? (lines[2] || '') : (lines[1] || '')) ||
        lines.slice(1).join('').slice(0, 12),
    });
    if (all) q.set('all', '1');
    if (pickFile) q.set('file', pickFile);
    try {
      const r = await api('/api/source?' + q.toString());
      if (sourceToken !== token) return;
      if (!r.ok) {
        $('s-status').textContent = r.reason + (all ? '（已全库查找）' : '；可点「全库找一次」再试');
        return;
      }
      $('s-file').textContent = r.file + (r.confidence === 'loose' ? '  · 去标点匹配'
        : r.confidence === 'wildcard' ? '  · 简繁通配' : r.confidence === 'manual' ? '  · 手动选择' : '');
      renderCands(r.candidates && r.candidates.length ? r.candidates : srcCands, r.file);
      $('s-status').hidden = true;
      if (r.type === 'html') {
        $('s-frame').onload = () => {
          const doc = $('s-frame').contentDocument;
          if (!doc || !doc.body || !r.needle) return;
          const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            const i = node.textContent.indexOf(r.needle);
            if (i < 0) continue;
            const mark = doc.createElement('mark');
            mark.textContent = r.needle;
            const tail = node.splitText(i);
            tail.deleteData(0, r.needle.length);
            node.parentNode.insertBefore(mark, tail);
            mark.scrollIntoView({ block: 'center' });
            break;
          }
        };
        $('s-frame').srcdoc = r.content;
        $('s-frame').hidden = false;
      } else {
        const pre = $('s-pre');
        const text = r.content || '';
        const i = r.needle ? text.indexOf(r.needle) : -1;
        if (i >= 0) {
          const frag = document.createDocumentFragment();
          frag.append(document.createTextNode(text.slice(0, i)));
          const mark = document.createElement('mark');
          mark.textContent = r.needle;
          frag.append(mark, document.createTextNode(text.slice(i + r.needle.length)));
          pre.append(frag);
        } else pre.textContent = text;
        pre.hidden = false;
        const mark = pre.querySelector('mark');
        if (mark) mark.scrollIntoView({ block: 'center' });
      }
    } catch (e) {
      if (sourceToken !== token) return;
      $('s-status').textContent = '读取原始资料失败：' + e.message;
    }
  }

  /** 编辑页里在当前结果列表内切上一首 / 下一首 */
  function currentRowIndex() {
    if (!ed) return -1;
    const rows = [...$('rows').children];
    return rows.findIndex(tr => tr.dataset.pool === ed.data.pool &&
      tr.dataset.shard === ed.data.shard && Number(tr.dataset.line) === Number(ed.data.lineNo));
  }

  function syncNav() {
    const rows = [...$('rows').children];
    const i = currentRowIndex();
    $('d-prev').disabled = i <= 0;
    $('d-next').disabled = i < 0 || i >= rows.length - 1;
  }

  async function stepEditor(delta) {
    const rows = [...$('rows').children];
    const i = currentRowIndex();
    const tr = rows[i + delta];
    if (i < 0 || !tr) return;
    if (JSON.stringify(readEditor()) !== JSON.stringify(ed.snapshot) &&
        !confirm('有未保存的改动，确定切换？')) return;
    await openEditor(tr);
    tr.scrollIntoView({ block: 'nearest' });
  }

  /* 抽屉「钉住」：钉住后点外面/遮罩不再关闭，方便对着列表逐首改 */
  const PIN_KEY = 'govPinDrawer';
  let pinned = false;
  try { pinned = localStorage.getItem(PIN_KEY) === '1'; } catch { /* ignore */ }

  function setPinned(on) {
    pinned = !!on;
    $('d-pin').classList.toggle('on', pinned);
    $('d-pin').textContent = pinned ? '已钉住' : '钉住';
    $('drawer').classList.toggle('pinned', pinned);
    // 钉住时不压暗背景，列表仍可看
    $('backdrop').hidden = pinned || $('drawer').hidden;
    try { localStorage.setItem(PIN_KEY, pinned ? '1' : '0'); } catch { /* ignore */ }
  }

  function closeEditor() {
    if (!ed) return;
    if (JSON.stringify(readEditor()) !== JSON.stringify(ed.snapshot) &&
        !confirm('有未保存的改动，确定关闭？')) return;
    ed = null;
    $('drawer').hidden = true;
    $('backdrop').hidden = true;
    document.querySelectorAll('#rows tr').forEach(tr => tr.classList.remove('active'));
  }

  async function saveEditor() {
    if (!ed || $('d-save').disabled) return;
    const v = readEditor();
    $('d-save').disabled = true;
    $('d-status').classList.remove('err');
    $('d-status').textContent = '写入中…';
    const payload = {
      pool: ed.data.pool, shard: ed.data.shard, lineNo: ed.data.lineNo,
      expectedSha1: ed.data.expectedSha1, fields: v,
    };
    try {
      const r = await api('/api/item', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      ed.data.expectedSha1 = r.expectedSha1;
      ed.data.item = r.item;
      ed.data.lengths = r.lengths;
      ed.snapshot = readEditor();
      $('d-title-head').textContent = r.item.title || '（无题）';
      $('d-status').textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN');
      updateDirty();
      // 改完自动按当前条件重搜，列表（含集子列、黑名单列）即时跟上
      await search(false);
      document.querySelectorAll('#rows tr').forEach(x => x.classList.toggle('active',
        x.dataset.pool === r.pool && x.dataset.shard === r.shard && x.dataset.line === String(r.lineNo)));
      $('d-status').textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN');
    } catch (e) {
      $('d-status').textContent = '保存失败：' + e.message;
      $('d-status').classList.add('err');
    }
    $('d-save').disabled = JSON.stringify(v) === JSON.stringify(ed.snapshot);
  }

  async function deleteEditor() {
    if (!ed || !ed.data.id) return;
    const t = ed.data.item.title || ed.data.id;
    if (!confirm('删除「' + t + '」？\n会从 ' + ed.data.shard + ' 第 ' + ed.data.lineNo + ' 行移除，后续行号整体前移。')) return;
    const btn = $('d-del');
    btn.disabled = true;
    $('d-status').classList.remove('err');
    $('d-status').textContent = '删除中…';
    try {
      await api('/api/item', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pool: ed.data.pool, shard: ed.data.shard, lineNo: ed.data.lineNo,
          expectedSha1: ed.data.expectedSha1,
        }),
      });
      ed = null;
      $('drawer').hidden = true;
      $('backdrop').hidden = true;
      document.querySelectorAll('#rows tr').forEach(tr => tr.classList.remove('active'));
      await search(false);
      alert('已删除 · 分片已更新\n注意：扩展的 index.json 里该池首数/分片计数不会自动变，需要重建该池分片与索引。');
    } catch (e) {
      $('d-status').textContent = '删除失败：' + e.message;
      $('d-status').classList.add('err');
      btn.disabled = false;
    }
  }

  async function blacklistEditor() {
    if (!ed || !ed.data.id) return;
    const btn = $('d-blacklist');
    btn.disabled = true;
    $('d-status').classList.remove('err');
    $('d-status').textContent = '加入黑名单中…';
    const payload = {
      id: ed.data.id, pool: ed.data.pool,
      title: ed.data.item.title || '', collection: ed.data.collection || '',
    };
    try {
      const r = await api('/api/blocklist', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      $('d-status').textContent = r.already
        ? '这首已在黑名单中'
        : '已加入黑名单 · 重载扩展后生效 · ' + new Date().toLocaleTimeString('zh-CN');
      await search(false);
    } catch (e) {
      $('d-status').textContent = '加入黑名单失败：' + e.message;
      $('d-status').classList.add('err');
    }
    btn.disabled = false;
  }

  /* ---------------- 事件 ---------------- */

  /* 左侧搜索区折叠：状态存本地，刷新后保持 */
  const SIDE_KEY = 'govSideCollapsed';

  function setSideCollapsed(on) {
    document.querySelector('.app').classList.toggle('side-collapsed', on);
    $('side-open').hidden = !on;
    try { localStorage.setItem(SIDE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  }

  $('side-toggle').addEventListener('click', () => setSideCollapsed(true));
  $('side-open').addEventListener('click', () => setSideCollapsed(false));

  $('filters').addEventListener('submit', e => { e.preventDefault(); search(true); });
  $('f-reset').addEventListener('click', () => {
    // 表单内曾有 id="reset" 的按钮，命名元素访问会遮蔽原生 reset()；直接调原型方法更稳
    HTMLFormElement.prototype.reset.call($('filters'));
    selectedGroups.clear(); selectedPools.clear();
    excludedPools.clear(); excludedColls.clear(); selectedColls.clear();
    selectedWhys.clear(); renderWhys();
    mode = 'all';
    $('f-sort').value = 'pool';
    sortDir = 'asc';
    $('f-size').value = '50';
    page = 1;
    $('dir').textContent = '升序';
    try { localStorage.removeItem(STATE_KEY); } catch { /* ignore */ }
    document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === 'all'));
    renderFacets(); renderExcluded(); renderIncluded(); renderCollList(); search(true);
  });
  $('f-group').addEventListener('change', e => {
    e.target.checked ? selectedGroups.add(e.target.value) : selectedGroups.delete(e.target.value);
    syncCount($('group-summary'), selectedGroups.size, $('group-clear'));
    renderPools();
  });
  $('f-pool').addEventListener('change', e => {
    e.target.checked ? selectedPools.add(e.target.value) : selectedPools.delete(e.target.value);
    renderPools();
  });
  $('f-pool-filter').addEventListener('input', renderPools);
  $('group-clear').addEventListener('click', () => {
    selectedGroups.clear();
    renderFacets();
    renderPools();
    search(true);
  });
  $('pool-clear').addEventListener('click', () => {
    selectedPools.clear();
    renderPools();
    search(true);
  });
  $('coll-clear').addEventListener('click', () => {
    selectedColls.clear();
    renderIncluded();
    search(true);
  });
  $('rows').addEventListener('click', e => {
    const b = e.target.closest('button.ex'); if (!b) return;
    e.stopImmediatePropagation();
    const v = b.dataset.val; if (!v) return;
    if (b.dataset.ex === 'pool') { excludedPools.add(v); selectedPools.delete(v); }
    else excludedColls.add(v);
    renderPools(); renderExcluded(); search(true);
  });
  $('excl-chips').addEventListener('click', e => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    (chip.dataset.kind === 'pool' ? excludedPools : excludedColls).delete(chip.dataset.val);
    renderExcluded(); search(true);
  });
  $('excl-clear').addEventListener('click', () => {
    excludedPools.clear(); excludedColls.clear();
    renderPools(); renderExcluded(); search(true);
  });
  function pickMode() {
    const el = document.querySelector('input[name="pickMode"]:checked');
    return el ? el.value : '';
  }

  function setPickMode(v) {
    document.querySelectorAll('input[name="pickMode"]').forEach(r => { r.checked = r.value === (v || ''); });
  }

  $('pick').addEventListener('change', () => search(true));
  $('f-why').addEventListener('change', e => {
    if (!e.target.value) return;
    e.target.checked ? selectedWhys.add(e.target.value) : selectedWhys.delete(e.target.value);
    search(true);
  });
  $('f-junkLimit').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); search(true); }
  });
  function addCollFromInput() {
    const v = $('f-collection').value.trim();
    if (!v) return;
    selectedColls.add(v);
    pushCollHistory(v);
    $('f-collection').value = '';
    renderIncluded();
    search(true);
  }
  $('f-collection').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addCollFromInput(); }
  });
  $('f-collection').addEventListener('change', addCollFromInput);
  $('coll-chips').addEventListener('click', e => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    selectedColls.delete(chip.dataset.val);
    renderIncluded(); search(true);
  });
  $('mode').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    mode = b.dataset.mode;
    document.querySelectorAll('#mode button').forEach(x => x.classList.toggle('on', x === b));
  });
  $('f-sort').addEventListener('change', () => search(false));
  $('f-size').addEventListener('change', () => search(true));
  $('dir').addEventListener('click', () => {
    sortDir = sortDir === 'asc' ? 'desc' : 'asc';
    $('dir').textContent = sortDir === 'asc' ? '升序' : '降序';
    search(false);
  });
  $('pager').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    page = Number(b.dataset.page); search(false);
    document.querySelector('.table-wrap').scrollTop = 0;
  });
  async function blacklistRow(tr, btn) {
    const id = tr.dataset.id;
    if (!id) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '…';
    try {
      const r = await api('/api/blocklist', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id, pool: tr.dataset.pool,
          title: tr.querySelector('.ttl-t').textContent.trim(),
          collection: tr.dataset.coll || '',
        }),
      });
      if (!r.added && !r.already) throw new Error('未写入');
      tr.classList.add('row-blk');
      btn.remove();
      await search(false);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = old;
      alert('加入黑名单失败：' + e.message);
    }
  }

  /* ---------------- 批量改标题 ---------------- */

  const rowTitle = tr => {
    const t = (tr.querySelector('.ttl-t').textContent || '').trim();
    return t === '—' ? '' : t;
  };

  /* 标题旁的图标：一次勾选本页所有同标题的行（再点一次取消） */
  function selectSameTitle(tr, icon) {
    const t = rowTitle(tr);
    if (!t) return;
    const same = [...$('rows').children].filter(x => rowTitle(x) === t);
    const toggleOff = same.every(x => x.querySelector('.rowcb').checked);
    same.forEach(x => { x.querySelector('.rowcb').checked = !toggleOff; });
    syncSelState();
    $('rows').querySelectorAll('.dupe').forEach(d => {
      d.classList.toggle('on', rowTitle(d.closest('tr')) === t && !toggleOff);
    });
  }
  const selectedRows = () => [...$('rows').children].filter(tr => tr.querySelector('.rowcb')?.checked);

  function syncSelState() {
    const all = [...$('rows').children];
    const n = selectedRows().length;
    $('batch-title').disabled = n === 0;
    $('batch-title').textContent = n ? `批量改标题（${n}）` : '批量改标题';
    const box = $('sel-all');
    box.checked = n > 0 && n === all.length;
    box.indeterminate = n > 0 && n < all.length;
    all.forEach(tr => {
      const d = tr.querySelector('.dupe');
      if (d) d.classList.toggle('on', tr.querySelector('.rowcb').checked);
    });
  }

  function titleTransform(mode, v) {
    const f = s => s;
    if (mode === 'set') return () => v.value || '';
    if (mode === 'replace') {
      if (!v.find) return f;
      return s => s.split(v.find).join(v.with);
    }
    if (mode === 'affix') return s => (v.prefix || '') + s + (v.suffix || '');
    if (mode === 'strip') return s => {
      let out = s;
      for (const ch of (v.chars || '')) out = out.split(ch).join('');
      return out.replace(/\s+/g, ' ').trim();
    };
    return f;
  }

  const BATCH_FIELDS = {
    set: `<label class="dfield"><span>新标题</span><input id="b-value" placeholder="全部设成这一句"></label>`,
    replace: `<div class="field two"><label class="dfield"><span>查找</span><input id="b-find"></label>
      <label class="dfield"><span>替换为</span><input id="b-with"></label></div>`,
    affix: `<div class="field two"><label class="dfield"><span>前缀</span><input id="b-prefix"></label>
      <label class="dfield"><span>后缀</span><input id="b-suffix"></label></div>`,
    strip: `<label class="dfield"><span>要去掉的字符</span><input id="b-chars" placeholder="如「其一」两字就填「其一」"></label>`,
  };

  function readBatchValues() {
    const mode = $('b-mode').value;
    const val = id => ($(id) ? $(id).value : '');
    return {
      mode,
      value: val('b-value'), find: val('b-find'), with: val('b-with'),
      prefix: val('b-prefix'), suffix: val('b-suffix'), chars: val('b-chars'),
    };
  }

  function renderBatchPreview() {
    const v = readBatchValues();
    const tf = titleTransform(v.mode, v);
    const rows = selectedRows();
    $('b-count').textContent = `· 选中 ${rows.length} 行`;
    $('b-list').innerHTML = rows.slice(0, 30).map(tr => {
      const old = rowTitle(tr);
      const nw = tf(old);
      return `<li class="${old === nw ? 'same' : ''}"><span class="o">${esc(old) || '（无题）'}</span>
        <i>→</i><span class="n">${esc(nw) || '（空）'}</span></li>`;
    }).join('') + (rows.length > 30 ? `<li class="more">…还有 ${rows.length - 30} 行</li>` : '');
  }

  function renderBatchFields() {
    $('b-fields').innerHTML = BATCH_FIELDS[$('b-mode').value] || '';
    $('b-fields').querySelectorAll('input').forEach(el =>
      el.addEventListener('input', renderBatchPreview));
    renderBatchPreview();
  }

  function openBatch() {
    if (!selectedRows().length) return;
    $('b-status').textContent = '';
    $('b-status').classList.remove('err');
    renderBatchFields();
    $('batch').hidden = false;
    ($('b-value') || $('b-find') || $('b-prefix') || $('b-chars') || {}).focus?.();
  }

  async function runBatch() {
    const v = readBatchValues();
    const tf = titleTransform(v.mode, v);
    const rows = selectedRows();
    if (!rows.length) return;
    if (v.mode === 'replace' && !v.find) { $('b-status').textContent = '请填查找内容'; return; }
    if (v.mode === 'affix' && !v.prefix && !v.suffix) { $('b-status').textContent = '前后缀都空着'; return; }
    if (v.mode === 'strip' && !v.chars) { $('b-status').textContent = '请填要去掉的字符'; return; }
    if (!confirm(`将修改 ${rows.length} 行的标题，确定？`)) return;
    const btn = $('b-run');
    btn.disabled = true;
    let done = 0, changed = 0, failed = 0;
    for (const tr of rows) {
      const old = rowTitle(tr);
      const nw = tf(old);
      done++;
      $('b-status').textContent = `处理中 ${done}/${rows.length}…`;
      if (old === nw) continue;
      try {
        const q = new URLSearchParams({ pool: tr.dataset.pool, shard: tr.dataset.shard, line: tr.dataset.line });
        const d = await api('/api/item?' + q.toString());
        await api('/api/item', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pool: tr.dataset.pool, shard: tr.dataset.shard, lineNo: Number(tr.dataset.line),
            expectedSha1: d.expectedSha1, fields: { title: nw },
          }),
        });
        changed++;
      } catch (e) {
        failed++;
        tr.classList.add('row-fail');
      }
    }
    btn.disabled = false;
    $('b-status').textContent = `完成：改 ${changed} 首${failed ? `，失败 ${failed} 首（标红）` : ''}`;
    await search(false);
    if (!failed) setTimeout(() => { $('batch').hidden = true; }, 700);
  }

  $('sel-all').addEventListener('change', e => {
    [...$('rows').children].forEach(tr => { tr.querySelector('.rowcb').checked = e.target.checked; });
    syncSelState();
  });
  $('rows').addEventListener('change', e => {
    if (e.target.classList.contains('rowcb')) syncSelState();
  });
  $('batch-title').addEventListener('click', openBatch);
  $('b-close').addEventListener('click', () => { $('batch').hidden = true; });
  $('b-mode').addEventListener('change', renderBatchFields);
  $('b-run').addEventListener('click', runBatch);

  $('rows').addEventListener('click', e => {
    const bl = e.target.closest('button.bl');
    if (e.target.closest('.sel')) return;
    const dupe = e.target.closest('.dupe');
    const tr = e.target.closest('tr');
    if (!tr) return;
    if (dupe) { selectSameTitle(tr, dupe); return; }
    if (bl) { blacklistRow(tr, bl); return; }
    openEditor(tr);
  });
  $('d-close').addEventListener('click', closeEditor);
  $('d-pin').addEventListener('click', () => setPinned(!pinned));
  $('s-global').addEventListener('click', () => loadSource(true));
  $('s-cand').addEventListener('change', e => {
    if (e.target.value) loadSource(false, e.target.value);
  });
  $('backdrop').addEventListener('click', closeEditor);
  $('d-save').addEventListener('click', saveEditor);
  $('d-prev').addEventListener('click', () => stepEditor(-1));
  $('d-next').addEventListener('click', () => stepEditor(1));
  $('d-blacklist').addEventListener('click', blacklistEditor);
  $('d-del').addEventListener('click', deleteEditor);
  ['d-title', 'd-author', 'd-preface', 'd-lines', 'd-note', 'd-titleNote'].forEach(id =>
    $(id).addEventListener('input', updateDirty));
  document.addEventListener('keydown', e => {
    if (e.key === '[' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      setSideCollapsed(!document.querySelector('.app').classList.contains('side-collapsed'));
      return;
    }
    if (!$('drawer').hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveEditor(); }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); stepEditor(-1); }
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); stepEditor(1); }
    }
  });
  TEXT_FIELDS.concat(LEN_FIELDS).forEach(f => {
    $('f-' + f).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(true); } });
  });

  $('reindex').addEventListener('click', async () => {
    try {
      const r = await api('/api/reindex', { method: 'POST' });
      if (!r.started) return;
      $('busy').hidden = false; $('reindex').disabled = true;
      $('busy').textContent = '索引中… 0%';
      pollIndex();
    } catch (e) { alert('重建失败：' + e.message); }
  });

  function showProgress(m) {
    const p = m.progress || {};
    const total = p.total || 0, done = Math.min(p.done || 0, total);
    const pct = total ? Math.floor(done / total * 100) : 0;
    $('busy').textContent = total
      ? `索引中… ${pct}%（${done}/${total} 分片 · ${fmt(p.rows || 0)} 首）`
      : '索引中…';
  }

  function pollIndex() {
    setTimeout(async () => {
      try {
        const m = await api('/api/meta');
        if (m.indexing) { showProgress(m); return pollIndex(); }
        meta = m;
        $('busy').hidden = true; $('reindex').disabled = false;
        renderFacets();
        await search(true);
        maybeDeepLink();
      } catch (e) {
        $('busy').textContent = '查询状态失败：' + e.message;
      }
    }, 800);
  }

  function maybeDeepLink() {
    const q = new URLSearchParams(location.search);
    if (q.get('pool') && q.get('shard') && q.get('line')) {
      openEditor({ pool: q.get('pool'), shard: q.get('shard'), lineNo: Number(q.get('line')) });
    }
  }

  const THEME_KEY = 'govTheme';

  function applyTheme(t) {
    document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
    $('theme').textContent = t === 'dark' ? '浅色' : '深色';
  }

  function initTheme() {
    let t = null;
    try { t = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
    if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    applyTheme(t);
    $('theme').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
    });
  }

  (async function init() {
    initTheme();
    try {
      meta = await api('/api/meta');
    } catch (e) {
      $('meta-line').textContent = '后端未就绪：' + e.message;
      return;
    }
    restoreState();
    setPinned(pinned);
    try { setSideCollapsed(localStorage.getItem(SIDE_KEY) === '1'); } catch { /* ignore */ }
    renderFacets();
    renderExcluded();
    renderWhys();
    if (meta.indexing) {
      $('busy').hidden = false; $('reindex').disabled = true;
      showProgress(meta);
      return pollIndex();
    }
    await search(false);
    maybeDeepLink();
  })();
})();
