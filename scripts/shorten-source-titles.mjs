#!/usr/bin/env node
// 给 sources/quansongshi/poems.ndjson 里超长标题（实为诗序）做缩短：
// title 截 12 字（简体口径，与扩展数据一致），原标题存进新增字段 titleOriginal。
// build.mjs 的 poet 适配器会用 titleOriginal 计算 id（保持既有 id 不变）并写入 preface。
// 用法：node scripts/shorten-source-titles.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import OpenCC from 'opencc-js';

const SRC = path.resolve('sources/quansongshi/poems.ndjson');
const TMP = SRC + '.tmp';
const LIMIT = 24;   // 超过这么多字才缩短
const MAX = 12;     // 缩到多少字
const DRY = process.argv.includes('--dry');
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });
const SPLIT = /[，。；：！？]/;

function shortTitle(zh) {
  const head = zh.slice(0, MAX);
  const m = head.match(SPLIT);
  if (m && m.index >= 6) return head.slice(0, m.index);
  return head.replace(/[，。、；：]$/, '') + '…';
}

const rl = readline.createInterface({ input: fs.createReadStream(SRC, 'utf8'), crlfDelay: Infinity });
const out = DRY ? null : fs.createWriteStream(TMP, 'utf8');
let total = 0, changed = 0;
const samples = [];
for await (const line of rl) {
  if (!line.trim()) continue;
  total++;
  const o = JSON.parse(line);
  const simp = toSimplified(String(o.title || '').trim());
  if (simp.length > LIMIT) {
    o.titleOriginal = o.title;
    o.title = shortTitle(simp);
    changed++;
    if (samples.length < 5) samples.push(`${o.title}  ← ${simp.slice(0, 20)}…`);
  }
  if (out) out.write(JSON.stringify(o) + '\n');
}
if (out) await new Promise(r => out.end(r));
if (out) fs.renameSync(TMP, SRC);
console.log(`${DRY ? '预览' : '已写回'} ${SRC}`);
console.log(`共 ${total} 首，缩短 ${changed} 首`);
for (const s of samples) console.log('  ' + s);
