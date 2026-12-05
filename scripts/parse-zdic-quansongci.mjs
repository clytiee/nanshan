import fs from 'node:fs';
import path from 'node:path';
import { cleanZdicMarkers } from './lib/zdic-markers.mjs';

const RAW = 'sources/zdic-quansongci/raw';
const data = JSON.parse(fs.readFileSync('extension/data/tune-patterns.json', 'utf8'));
const tuneSet = new Set(Object.keys(data.tunes));

const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function extractBody(html) {
  const start = html.indexOf('<div class="article-body');
  if (start < 0) return '';
  const seg = html.slice(start);
  const end = seg.indexOf('<div class="share-bottom');
  let chunk = end > 0 ? seg.slice(0, end) : seg;
  chunk = chunk.replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return cleanZdicMarkers(decode(chunk));
}

const PUNCT = '，。；：！？';
const plainShort = s => s.length >= 2 && s.length <= 10 && ![...s].some(c => PUNCT.includes(c) || '（）()《》“”"\'\\、'.includes(c));

const poems = [];
const unknown = new Map();
let kept = 0;

function splitInline(line) {
  const pieces = [];
  let last = 0;
  const re = /([^\s\u3000，。；：！？（）()《》“”"'\\、]{2,9})(（[^）]*）)?/g;
  let m;
  while ((m = re.exec(line))) {
    if (m.index === 0) continue;
    const prev = line[m.index - 1];
    if (!/[。！？，；\s\u3000]/.test(prev)) continue;
    const name = m[1];
    if (!tuneSet.has(name) && !(m[2] && plainShort(name))) continue;
    const after = line[m.index + m[0].length];
    if (after && !/[\s\u3000]/.test(after)) continue;
    pieces.push(line.slice(last, m.index).trim());
    last = m.index;
  }
  pieces.push(line.slice(last).trim());
  return pieces.filter(Boolean);
}

const pagesRaw = fs.readdirSync(RAW).filter(f => f.endsWith('.html'));
const authorOf = new Map();
for (const line of fs.readFileSync('sources/zdic-quansongci/pages.ndjson', 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const o = JSON.parse(line);
  authorOf.set(o.id, o.author);
}

for (const f of pagesRaw) {
  const id = f.replace('.html', '');
  const author = authorOf.get(id) || '';
  const text = extractBody(fs.readFileSync(path.join(RAW, f), 'utf8')).replace(/\r/g, '');
  const lines = text.split('\n')
    .map(s => s.replace(/^[\s\u3000]+/, '').replace(/[\s\u3000]+$/, ''))
    .filter(Boolean)
    .flatMap(splitInline);
  let cur = null;
  const finish = () => { if (cur && cur.tune) poems.push(cur); cur = null; };
  for (let line of lines) {
    let m = line.match(/^([^\s\u3000，。；：！？（）()《》“”"'\\、]{2,9})(（[^）]*）)?(?=$|[\s\u3000])([\s\S]*)$/);
    const head = m ? m[1] : '';
    const note = m ? (m[2] || '').replace(/^（|）$/g, '') : '';
    const rest = m ? (m[3] || '').replace(/^[\s\u3000]+/, '') : '';
    const isTuneHead = !!m && (tuneSet.has(head) || plainShort(head));
    if (isTuneHead && !/^[A-Za-z0-9]/.test(head)) {
      if (!tuneSet.has(head)) unknown.set(head, (unknown.get(head) || 0) + 1);
      finish();
      cur = { author, pageId: id, tune: head, titleNote: note, preface: '', stanzas: [], raw: line.slice(0, 200) };
      if (!rest) continue;
      line = rest;
    }
    if (!cur) { cur = { author, pageId: id, tune: '', titleNote: '', preface: '', stanzas: [], raw: '' }; }
    // 序
    if (/\\/.test(line) && !cur.stanzas.length) {
      const at = line.indexOf('\\');
      cur.preface += (cur.preface ? ' ' : '') + line.slice(0, at).trim();
      const after = line.slice(at).replace(/^[\\\/]+/, '').trim();
      if (after) cur.stanzas.push([after]);
      continue;
    }
    cur.stanzas.push([line]);
  }
  finish();
}

// 展平并切句
for (const p of poems) {
  const flat = [];
  p.stanzas = p.stanzas.map(st => {
    const s = st.join(' ').replace(/\u3000/g, ' ').replace(/\\/g, ' ').replace(/\s+/g, ' ').trim();
    const arr = s ? s.split(/(?<=[，。；：！？])/).map(x => x.trim()).filter(Boolean) : [];
    flat.push(...arr);
    return arr;
  }).filter(st => st.length);
  p.lines = flat;
  delete p.raw;
}

fs.writeFileSync('sources/zdic-quansongci/poems.ndjson', poems.map(p => JSON.stringify(p)).join('\n') + '\n');

let ok = 0, bad = 0; const bads = [];
for (const p of poems) {
  const pat = data.tunes[p.tune];
  const expect = pat && pat.wordsPerLine ? pat.wordsPerLine.length : null;
  if (!expect || !p.lines.length) continue;
  if (p.lines.length === expect) ok++; else { bad++; if (bads.length < 12) bads.push(`${p.author}《${p.tune}》${p.lines.length}≠${expect}`); }
}
console.log('词条', poems.length, '带序', poems.filter(p => p.preface).length, '带括注', poems.filter(p => p.titleNote).length);
console.log('表外词牌', unknown.size, '| 行数吻合', ok, '不吻合', bad);
console.log('表外高频:', [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, c]) => `${n}×${c}`).join(' '));
bads.forEach(b => console.log(' ', b));
