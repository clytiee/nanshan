import fs from 'node:fs';
import path from 'node:path';

const root = 'extension/data';
const set = new Set();
let files = 0, lines = 0;

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ndjson')) {
      files++;
      const txt = fs.readFileSync(p, 'utf8');
      for (const line of txt.split('\n')) {
        if (!line.trim()) continue;
        lines++;
        for (const ch of line) {
          const c = ch.codePointAt(0);
          if (c >= 0x3400 && c <= 0x9fff) set.add(ch);
          else if (c >= 0xf900 && c <= 0xfaff) set.add(ch);
          else if (c >= 0x20000 && c <= 0x3ffff) set.add(ch);
        }
      }
    }
  }
}
walk(root);

// 只保留汉字与来源无关的统计
const chars = [...set].sort();
fs.writeFileSync(path.join(process.env.TEMP || '.', 'corpus-chars.txt'), chars.join(''), 'utf8');
const basic = chars.filter(c => c.codePointAt(0) <= 0x9fff).length;
const ext = chars.length - basic;
console.log(`分片 ${files} 个，${lines} 条记录`);
console.log(`去重汉字 ${chars.length}：基本区 ${basic}，扩展区 ${ext}`);
// 常见字覆盖：GB2312 一二级字 6763
const gb = chars.filter(c => { const x = c.codePointAt(0); return x >= 0x4e00 && x <= 0x9fa5; }).length;
console.log(`基本区汉字 ${gb}`);
