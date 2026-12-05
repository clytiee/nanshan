// 原地修复 shiji 全批「切首」记录：把被 splitSeg 切走的题名残句并回正文首行，
// 并把题名改成正确值。逐行原地替换，保持 id、记录数、行序、文件换行符不变。
// 只读 + 定点写 extension/data/shiji/*.ndjson，绝不重跑 build / parse。
// 用法：node scripts/fix-split-heads.mjs          （预览，不写）
//       node scripts/fix-split-heads.mjs --apply  （写入）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'extension', 'data', 'shiji');
const APPLY = process.argv.includes('--apply');

const PUNC = /^[，。；！？：、,.!?;:）)】》」』\s]/;
const GLUE = /(自此后|时为|并序|并引|有序|并题|以下|自此)/;
// 上一条记录的题名若是编校/前言类噪声，沿用过来会张冠李戴，宁可保留原题名
const NOISE = /(编校|校注|校记|校勘|前言|序言|自序|目录|凡例|后记|附记|题记|一华|编次)/;
const bl = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension', 'data', 'blocklist.json'), 'utf8'));
const blocked = new Set((bl.items || []).map((x) => x.id).filter(Boolean));

let changed = 0, skipped = 0, glueCnt = 0, inheritCnt = 0, keepCnt = 0;
let filesChanged = 0;
const samples = [];

for (const f of fs.readdirSync(DATA).filter((x) => x.endsWith('.ndjson')).sort()) {
  const p = path.join(DATA, f);
  const raw = fs.readFileSync(p, 'utf8');
  const trailingNl = raw.endsWith('\n');
  const lines = raw.split('\n');
  if (trailingNl && lines[lines.length - 1] === '') lines.pop();
  const objs = lines.map((l) => {
    if (!l.trim()) return null;
    try { return JSON.parse(l); } catch { return null; }
  });
  // 先整体标记坏记录，再逐条修；「上一条正常记录」必须按修之前的形态取
  const bad = objs.map((d) => !!(d && d.lines && d.lines.length && PUNC.test(d.lines[0])));
  let dirty = false;

  for (let i = 0; i < objs.length; i++) {
    const d = objs[i];
    if (!d || !bad[i]) continue;
    if (blocked.has(d.id)) { skipped++; continue; }  // 尊重已拉黑的人工治理决定，不动

    const oldTitle = d.title || '';
    const oldFirst = d.lines[0];
    const first = oldTitle + oldFirst;

    let newTitle = oldTitle;
    const m = oldTitle.match(GLUE);
    if (m && m.index >= 2) {
      // 「遣怀自此后诗，在渭村作。」：真题名是「遣怀」，余下是题注
      newTitle = oldTitle.slice(0, m.index);
      glueCnt++;
    } else {
      // 「相悲一长叹，薄命与君同。」：这条是上一首被劈开的续行，题名沿用上一首。
      // 但上一首若本身是编校/前言噪声，或找不到，就保留原题名 —— 猜错比不改更糟。
      let j = i - 1;
      while (j >= 0 && (!objs[j] || bad[j])) j--;
      const prev = j >= 0 ? (objs[j].title || '') : '';
      if (prev && !NOISE.test(prev)) {
        const pm = prev.match(GLUE);
        newTitle = pm && pm.index >= 2 ? prev.slice(0, pm.index) : prev;
        inheritCnt++;
      } else {
        keepCnt++;
      }
    }

    d.title = newTitle;
    d.lines[0] = first;
    lines[i] = JSON.stringify(d) + (lines[i].endsWith('\r') ? '\r' : '');
    dirty = true;
    changed++;
    if (samples.length < 30) {
      samples.push({ f, line: i + 1, id: d.id, oldTitle, oldFirst, newTitle, first });
    }
  }

  if (dirty) {
    filesChanged++;
    if (APPLY) fs.writeFileSync(p, lines.join('\n') + (trailingNl ? '\n' : ''), 'utf8');
  }
}

console.log(APPLY ? '=== 已写入 ===' : '=== 预览（未写入，加 --apply 生效）===');
console.log('修复', changed, '条 / 涉及', filesChanged, '个分片 / 跳过已拉黑', skipped, '条');
console.log('题名来源：题注裁切', glueCnt, '· 沿用上一首', inheritCnt, '· 保留原题名（上一首是噪声/缺失）', keepCnt);
console.log('\n--- 前 30 条样例 ---');
for (const s of samples) {
  console.log(`${s.f}:${s.line} ${s.id}`);
  console.log(`   旧: 《${s.oldTitle}》 首行=${JSON.stringify(s.oldFirst)}`);
  console.log(`   新: 《${s.newTitle}》 首行=${JSON.stringify(s.first)}`);
}
