#!/usr/bin/env node
// 一次性清洗：把 stanzas 里能用更小的信息表达的分片压掉（规则见 scripts/lib/stanzas.mjs）。
//   词   2–4 片（最多四阕）保留；单片、片数 > 4、以及 PATTERN_BUILT 里那几本按谱切的，删字段。
//   非词 单片删字段；各片句数一致记 linesPerStanza；每行字数一致记 charsPerLine；都不齐保留数组。
// 顺手清掉没有信息量的退化字段（每片一句、每行一字）。
// 词牌谱只在显示时用，解析和清洗都不看它。
// 用法：node scripts/fix-stanzas.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { stanzaFields } from './lib/stanzas.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.slice(1)), '..');
const DATA = path.join(ROOT, 'extension', 'data');
const DRY = process.argv.includes('--dry');

// 这几本的 stanzas 是早期按词牌谱切出来的（源在 sources/ziyexing，本机没有，重建不了），
// 一律删掉字段：至少不假装是原文分片，显示时照旧按谱断行。
const PATTERN_BUILT = new Set(['元好问词集', '张翥词全集', '高启词集', '刘基词集', '杨慎词集']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith('.ndjson')) out.push(p);
  }
  return out;
}

const stat = new Map();
const blank = () => ({ keep: 0, squeeze: 0, strip: 0 });
const bump = (col, k, n = 1) => {
  const o = stat.get(col) || blank();
  o[k] += n;
  stat.set(col, o);
};

const fieldsOf = it => {
  const out = {};
  if (it.stanzas) out.stanzas = it.stanzas;
  if (it.linesPerStanza) out.linesPerStanza = it.linesPerStanza;
  if (it.charsPerLine) out.charsPerLine = it.charsPerLine;
  return out;
};

for (const file of walk(DATA)) {
  const before = fs.readFileSync(file, 'utf8');
  let touched = 0;
  const after = before.split('\n').map(line => {
    if (!line.trim()) return line;
    let it;
    try { it = JSON.parse(line); } catch { return line; }

    const col = it.collection || '?';
    let changed = false;
    if (it.linesPerStanza === 1) { delete it.linesPerStanza; changed = true; }
    if (it.charsPerLine !== undefined && it.charsPerLine < 2) { delete it.charsPerLine; changed = true; }

    const st = it.stanzas;
    const isCi = it.genre === '词';
    const keep = isCi && !PATTERN_BUILT.has(col) && Array.isArray(st) && st.length > 1 && st.length <= 4;

    if (!keep && (Array.isArray(st) || changed)) {
      const fields = PATTERN_BUILT.has(col) ? {} : stanzaFields({ lines: it.lines, stanzas: st, genre: it.genre });
      if (JSON.stringify(fieldsOf(it)) !== JSON.stringify(fields)) {
        delete it.stanzas; delete it.linesPerStanza; delete it.charsPerLine;
        Object.assign(it, fields);
        changed = true;
      }
      if (changed) { touched++; bump(col, Object.keys(fields).length ? 'squeeze' : 'strip'); }
    }

    if (!changed) { bump(col, 'keep'); return line; }
    return JSON.stringify(it);
  }).join('\n');

  if (touched && !DRY) fs.writeFileSync(file, after);
  if (touched) process.stdout.write(`${path.relative(ROOT, file)}  ${touched}\n`);
}

const rows = [...stat];
console.log('\n集子\t不动\t压缩\t删字段');
for (const [c, o] of rows) console.log(`${c}\t${o.keep}\t${o.squeeze}\t${o.strip}`);
const t = rows.reduce((a, [, o]) => ({
  k: a.k + o.keep, s: a.s + o.squeeze, d: a.d + o.strip,
}), { k: 0, s: 0, d: 0 });
console.log(`合计\t${t.k}\t${t.s}\t${t.d}${DRY ? '（dry run，未写盘）' : ''}`);
