// 修复历史入库数据里被「半角分号归一」截断的数字字符实体：
//   门&#18856； / 戚里荣。  →  门䦨戚里荣。
// 根因：build-jinyuan.mjs 旧版把半角 ; 一律改成全角 ；（实体结尾的分号也被改），
// 且没有解码数字实体。生成规则已修在 scripts/lib/ziyexing.mjs。
//
// 用法：node scripts/fix-entity-residue.mjs [--dry]
// 只改 lines（及与之同构的 stanzas），id 保持不变，避免牵动 search-index / blocklist。
import fs from 'node:fs';
import path from 'node:path';
import { decodeNumericEntities, clauses } from './lib/ziyexing.mjs';

const DATA = 'extension/data';
const DRY = process.argv.includes('--dry');
const BROKEN = /&#(?:\d+|x[0-9a-fA-F]+)；/;   // 实体结尾被写成全角分号

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ndjson')) files.push(p);
  }
})(DATA);

const asciiTerminator = s => s
  .replace(/&#x([0-9a-fA-F]+)；/g, '&#x$1;')
  .replace(/&#(\d+)；/g, '&#$1;');

let changedRecords = 0;
let changedFiles = 0;
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const rows = text.split('\n');
  let dirty = false;

  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].includes('&#')) continue;
    const rec = JSON.parse(rows[i]);
    const lines = rec.lines || [];
    if (!lines.some(l => BROKEN.test(l))) continue;

    const decoded = decodeNumericEntities(asciiTerminator(lines.join('')));
    const next = clauses(decoded);
    if (!next.length) { console.warn(`切句为空，跳过：${file} ${rec.id}`); continue; }
    if (JSON.stringify(next) === JSON.stringify(lines)) continue;   // 无需改动

    let nextStanzas;
    if (rec.stanzas) {
      if (JSON.stringify(rec.stanzas) !== JSON.stringify([lines])) {
        console.warn(`stanzas 非同构单段，跳过待人工：${file} ${rec.id}`);
        continue;
      }
      nextStanzas = [next];
    }

    console.log(`${DRY ? '[dry] ' : ''}${file.replace(/\\/g, '/')}  ${rec.id}  《${rec.title}》`);
    console.log(`  旧：${JSON.stringify(lines)}`);
    console.log(`  新：${JSON.stringify(next)}`);
    changedRecords++;
    dirty = true;
    if (DRY) continue;

    rec.lines = next;
    if (nextStanzas) rec.stanzas = nextStanzas;
    rows[i] = JSON.stringify(rec);
  }

  if (!dirty) continue;
  if (!DRY) fs.writeFileSync(file, rows.join('\n'), 'utf8');
  changedFiles++;
}

console.log(`\n${DRY ? '将修复' : '已修复'} ${changedRecords} 条 / ${changedFiles} 个文件`);
