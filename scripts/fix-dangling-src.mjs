/* 悬空出处行精确补丁（2026-12-05）：尾注簇移 note 后暴露的无括号出处行/编排标记。
 * 按 id + 尾行数精确处理，只动列出的一条，不批量匹配。
 * 其余末行无句读的记录（「《诗》…」「命为《秦中吟》」等）是正文，不动。
 */
import fs from 'node:fs';
import path from 'node:path';

/* id → 移动的尾行数 */
const MOVES = [
  ['ciji', '41f05b8967', 1],   // 阳春白雪后集卷一
  ['ciji', '33c127f3d4', 1],   // 金石萃编补正卷三
  ['ciji', '904fa7210d', 1],   // 圭斋文集卷十四
  ['ciji', '50c55ec551', 4],   // 此下原有四首…案此四首俱丘处机词，见磻溪集（整块案语）
  ['ciji', '7856045799', 3],   // 此首前尚有…案此乃丘处机词，见磻溪集（整块案语）
  ['ciji', '7edb739358', 1],   // 珊瑚木难卷八
  ['ciji', 'ffc41f8277', 1],   // 永乐大典卷一万四千三百八十三寄字韵姚牧庵集
  ['ciji', 'df1bc9de95', 1],   // 以上见《侵村丛书》本《石湖词》和《补遗》
  ['shiji', '5ccbba34d9', 1],  // 同上（石湖词）
  ['shiji', '287b12d8b2', 1],  // 〔以上摘自宋许□《彦周诗话》〕
  ['shiji', '6d8eac73d5', 1],  // 〔以上摘自宋葛立力《韵语阳秋》〕方舟子辑抄
  ['shiji', 'ef86a6f22f', 1],  // 白居易诗全集?卷三
  ['shiji', 'd980182bfa', 1],  // ”《大唐传》
  ['shiji', 'ba8dd92e5a', 1],  // ──右《行辞新福歌》
  ['shiji', '3011a7b39f', 1],  // ──右《龟虽寿》
];

const byPool = new Map();
for (const [pool, id, n] of MOVES) byPool.set(id, { pool, n });

let done = 0;
for (const [pool, ids] of [['ciji', [...byPool].filter(([, v]) => v.pool === 'ciji').map(([k]) => k)],
                           ['shiji', [...byPool].filter(([, v]) => v.pool === 'shiji').map(([k]) => k)]]) {
  const dir = path.join('extension/data', pool);
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.ndjson')) continue;
    const file = path.join(dir, f);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let ch = false;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const o = JSON.parse(lines[i]);
      const mv = byPool.get(o.id);
      if (!mv) continue;
      const n = mv.n;
      const tail = o.lines.slice(o.lines.length - n);
      if (n >= o.lines.length) { console.error(`!! ${o.id} 尾行数超界，跳过`); continue; }
      const noteAdd = tail.join('');
      o.note = o.note ? `${o.note}\n${noteAdd}` : noteAdd;
      o.lines = o.lines.slice(0, o.lines.length - n);
      if (Array.isArray(o.stanzas) && o.stanzas.length) {
        /* stanzas 与 lines 应一致：从尾删 n 行 */
        const flat = o.stanzas.flat();
        if (JSON.stringify(flat) !== JSON.stringify(o.lines.concat(tail))) {
          console.error(`!! ${o.id} stanzas 与 lines 不一致，跳过`);
          continue;
        }
        const st = o.stanzas.map(g => [...g]);
        let left = n;
        for (let s = st.length - 1; s >= 0 && left > 0; s--) {
          const take = Math.min(left, st[s].length);
          st[s].length -= take;
          left -= take;
          if (!st[s].length) st.splice(s, 1);
        }
        if (left > 0) { console.error(`!! ${o.id} stanzas 行数不足，跳过`); continue; }
        o.stanzas = st;
      }
      lines[i] = JSON.stringify(o);
      done++;
      ch = true;
      console.log(`${o.id} (${pool}) 尾 ${n} 行 → note: ${JSON.stringify(noteAdd.slice(0, 40))}`);
    }
    if (ch) fs.writeFileSync(file, lines.join('\n'), 'utf8');
  }
}
console.log(`完成 ${done} / ${MOVES.length}`);
