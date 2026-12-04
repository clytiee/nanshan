/* 南山 · 数据质量治理控台前端：无框架、无依赖 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fmt = n => Number(n || 0).toLocaleString('zh-CN');

  let meta = null;
  let mode = 'all';
  let sortDir = 'asc';
  let page = 1;
  let ed = null;
  let sourceToken = null;
  const selectedGroups = new Set();
  const selectedPools = new Set();

  const TEXT_FIELDS = ['collection', 'q', 'title', 'author', 'preface', 'body', 'note', 'titleNote'];
  const LEN_FIELDS = ['titleMin', 'titleMax', 'bodyMin', 'bodyMax', 'totalMin', 'totalMax'];

  /* 与后端 split_keywords 一致：空格/逗号/分号分词，双引号保留空格 */
  function splitKeywords(s) {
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
    for (const f of TEXT_FIELDS) for (const k of splitKeywords($('f-' + f).value)) set.add(k);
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

  function renderFacets() {
    $('f-group').innerHTML = (meta.groups || []).map(g => {
      const key = g.key || '(未分组)';
      return `<label class="check"><input type="checkbox" value="${esc(key)}" ${selectedGroups.has(key) ? 'checked' : ''}><span>${esc(key)}<em>${fmt(g.count)}</em></span></label>`;
    }).join('') || '<span class="hint">无</span>';

    renderPools();
    $('collection-list').innerHTML = (meta.collections || []).slice(0, 1200)
      .map(c => `<option value="${esc(c.name)}">${fmt(c.count)} 首</option>`).join('');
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
    $('pool-summary').textContent = selectedPools.size ? `已选 ${selectedPools.size}` : '';
  }

  function collectQuery() {
    const p = new URLSearchParams();
    for (const g of selectedGroups) p.append('group', g);
    for (const k of selectedPools) p.append('pool', k);
    for (const f of TEXT_FIELDS) {
      const v = $('f-' + f).value.trim();
      if (v) p.set(f, v);
    }
    for (const f of LEN_FIELDS) {
      const v = $('f-' + f).value.trim();
      if (v !== '') p.set(f, v);
    }
    p.set('mode', mode);
    p.set('sort', $('f-sort').value);
    p.set('dir', sortDir);
    p.set('page', String(page));
    p.set('pageSize', $('f-size').value);
    return p;
  }

  async function search(reset = true) {
    if (reset) page = 1;
    const p = collectQuery();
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
    }
  }

  function renderRows(rows) {
    $('empty').hidden = rows.length > 0;
    $('rows').innerHTML = rows.map(r => `
      <tr data-pool="${esc(r.pool)}" data-shard="${esc(r.shard)}" data-line="${r.lineNo}">
        <td><span class="tag">${hl(r.group)}</span></td>
        <td><span class="poolname">${hl(poolLabel(r.pool))}</span><span class="collname">${r.collection ? hl(r.collection) : '—'}</span></td>
        <td class="ttl">${hl(r.title) || '—'}</td>
        <td>${hl(r.author) || '—'}</td>
        <td class="num">${r.titleLen}</td><td class="num">${r.bodyLen}</td><td class="num">${r.totalLen}</td>
        <td><div class="snippet">${hl(r.bodySnippet.replace(/\r?\n/g, ''))}</div></td>
        <td><button type="button" class="op">编辑</button></td>
      </tr>`).join('');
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
    ed = { data, firstLine: (data.item.lines || [])[0] || data.item.title || '' };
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
    $('d-status').classList.remove('err');
    $('d-status').textContent = '';
    ed.snapshot = readEditor();
    document.querySelectorAll('#rows tr').forEach(tr => tr.classList.toggle('active',
      tr.dataset.pool === key.pool && tr.dataset.shard === key.shard && tr.dataset.line === String(key.lineNo)));
    $('drawer').hidden = false;
    $('backdrop').hidden = false;
    updateDirty();
    $('d-title').focus();
    loadSource(false);
  }

  async function loadSource(all) {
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
      hint: lines[1] || (lines.slice(1).join('').slice(0, 12)),
    });
    if (all) q.set('all', '1');
    try {
      const r = await api('/api/source?' + q.toString());
      if (sourceToken !== token) return;
      if (!r.ok) {
        $('s-status').textContent = r.reason + (all ? '（已全库查找）' : '；可点「全库找一次」再试');
        return;
      }
      $('s-file').textContent = r.file + (r.confidence === 'loose' ? '  · 去标点匹配'
        : r.confidence === 'wildcard' ? '  · 简繁通配' : '');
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
      const tr = [...document.querySelectorAll('#rows tr')].find(x =>
        x.dataset.pool === r.pool && x.dataset.shard === r.shard && x.dataset.line === String(r.lineNo));
      if (tr) {
        const cells = tr.children;
        cells[2].textContent = r.item.title || '—';
        cells[3].textContent = r.item.author || '—';
        cells[4].textContent = r.lengths.title;
        cells[5].textContent = r.lengths.body;
        cells[6].textContent = r.lengths.total;
        cells[7].innerHTML = '<div class="snippet">' + esc((r.item.lines || []).join(' ').slice(0, 160)) + '</div>';
      }
      updateDirty();
      $('d-status').textContent = '已保存 · ' + new Date().toLocaleTimeString('zh-CN');
    } catch (e) {
      $('d-status').textContent = '保存失败：' + e.message;
      $('d-status').classList.add('err');
    }
    $('d-save').disabled = JSON.stringify(v) === JSON.stringify(ed.snapshot);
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
    } catch (e) {
      $('d-status').textContent = '加入黑名单失败：' + e.message;
      $('d-status').classList.add('err');
    }
    btn.disabled = false;
  }

  /* ---------------- 事件 ---------------- */

  $('filters').addEventListener('submit', e => { e.preventDefault(); search(true); });
  $('reset').addEventListener('click', () => {
    $('filters').reset();
    selectedGroups.clear(); selectedPools.clear();
    mode = 'all';
    document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === 'all'));
    renderPools(); search(true);
  });
  $('f-group').addEventListener('change', e => {
    e.target.checked ? selectedGroups.add(e.target.value) : selectedGroups.delete(e.target.value);
    renderPools();
  });
  $('f-pool').addEventListener('change', e => {
    e.target.checked ? selectedPools.add(e.target.value) : selectedPools.delete(e.target.value);
    $('pool-summary').textContent = selectedPools.size ? `已选 ${selectedPools.size}` : '';
  });
  $('f-pool-filter').addEventListener('input', renderPools);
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
  $('rows').addEventListener('click', e => {
    const tr = e.target.closest('tr'); if (tr) openEditor(tr);
  });
  $('d-close').addEventListener('click', closeEditor);
  $('s-global').addEventListener('click', () => loadSource(true));
  $('backdrop').addEventListener('click', closeEditor);
  $('d-save').addEventListener('click', saveEditor);
  $('d-blacklist').addEventListener('click', blacklistEditor);
  ['d-title', 'd-author', 'd-preface', 'd-lines', 'd-note', 'd-titleNote'].forEach(id =>
    $(id).addEventListener('input', updateDirty));
  document.addEventListener('keydown', e => {
    if (!$('drawer').hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveEditor(); }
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
      pollIndex();
    } catch (e) { alert('重建失败：' + e.message); }
  });

  function pollIndex() {
    setTimeout(async () => {
      try {
        const m = await api('/api/meta');
        if (m.indexing) return pollIndex();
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

  (async function init() {
    try {
      meta = await api('/api/meta');
    } catch (e) {
      $('meta-line').textContent = '后端未就绪：' + e.message;
      return;
    }
    renderFacets();
    if (meta.indexing) {
      $('busy').hidden = false; $('reindex').disabled = true;
      return pollIndex();
    }
    await search(true);
    maybeDeepLink();
  })();
})();
