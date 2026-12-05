/* 修复池内残留的 HTML 实体与合体字标记（2026-12-05）。
 *
 * 背景：用户报 cc95f9ae03（赵长卿《蝶恋花》）正文有未解码的 &lt; &gt;。
 * 全池扫描共 9 条命中（8 条需改，其中 3 条因 title 参与而 id 变化）：
 * - 合体字标记（典藏网 &lt;黑宛&gt; 一类，部件表见 lib/entities.mjs）：
 *   ciji  cc95f9ae03 <黑宛>→黦（惜香乐府·蝶恋花）
 *   ciji  63e8634b89 <女恋>→娈（明词综·念奴娇）
 *   shiji 5d956c3681 <风白><风卓>→𩙦𩙩（明诗别裁集·乐神曲七首）
 *   shiji 7f700673f5 <风寿>→䬞（明诗别裁集·林良画两角鹰歌）
 *   shiji 36c16d9689 <面力>→勔（明诗别裁集·石公山）
 * - 数字实体：
 *   shiji 0f38efc711 / 8a2bc7d1a8 标题 &#x3000;→全角空格（唐寅诗集·咏鸡诗）→ id 变
 *   shiji 7dc8565faf 标题 &#x3000;→全角空格（徐渭诗集）→ id 变
 *   tao_yuan_ming c603651fc2 正文 &#34;→"（搜神后记·农夫骂雷公）
 *
 * 不动：{部件} 花括号合体字记法（全库数百处，独立议题）。
 *
 * id 口径：title / lines[0] 变了才重算。公式按记录验证——先在旧字段上试
 * 「collection|title|author|lines[0]」与「collection|title|lines[0]」两种
 * （gushiwen-ming 系构建不含作者），能复现旧 id 的公式即该记录的公式。
 * 改完逐池查重、扫残留。仅原地改行，不删分片（回收延迟风险不适用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeEntities, resolveComposites, COMPOSITES } from './lib/entities.mjs';

const DATA = 'extension/data';
const charFor = parts => COMPOSITES[parts];

const fixString = s => {
  let out = decodeEntities(s);              // &#x3000;→　、&#34;→"、&lt;→<
  out = resolveComposites(out);             // <黑宛>→黦（&lt;X&gt; 已在上一步变 <X>，双保险）
  return out;
};

function walkFix(v) {
  if (typeof v === 'string') return fixString(v);
  if (Array.isArray(v)) return v.map(walkFix);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = k === 'id' ? val : walkFix(val);
    return out;
  }
  return v;
}

const idWith = (o, withAuthor) => {
  const key = withAuthor
    ? `${o.collection}|${o.title}|${o.author}|${o.lines[0]}`
    : `${o.collection}|${o.title}|${o.lines[0]}`;
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
};

let touched = 0, idChanged = 0;
const report = [];

for (const dir of fs.readdirSync(DATA).filter(d => fs.statSync(path.join(DATA, d)).isDirectory())) {
  const poolDir = path.join(DATA, dir);
  for (const f of fs.readdirSync(poolDir)) {
    if (!f.endsWith('.ndjson')) continue;
    const file = path.join(poolDir, f);
    const raw = fs.readFileSync(file, 'utf8');
    const lines = raw.split('\n');
    let fileChanged = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      // 快速跳过：无实体、无合体字标记
      if (!/&(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/.test(line) && !/<[^<>\n]{1,8}>/.test(line)) continue;
      const o = JSON.parse(line);
      const before = JSON.stringify(o);
      const fixed = walkFix(o);
      // id 处理
      const changed = JSON.stringify(fixed) !== before;
      if (!changed) continue;
      const partsIn = ['title', 'lines'].some(k => o[k] !== fixed[k]);
      if (partsIn) {
        // 找到能复现旧 id 的公式
        let formula = null;
        if (idWith(o, true) === o.id) formula = true;
        else if (idWith(o, false) === o.id) formula = false;
        if (formula === null) {
          console.error(`!! 无法复现旧 id ${o.id}（${f} ${o.title}），跳过该条`);
          continue;
        }
        const newId = idWith(fixed, formula);
        fixed.id = newId;
        idChanged++;
        report.push(`id ${o.id} → ${newId}（${dir}/${f} ${fixed.title}）`);
      }
      lines[i] = JSON.stringify(fixed);
      touched++;
      fileChanged = true;
      if (!partsIn) report.push(`fix ${o.id} → ${fixed.id}（${dir}/${f} ${fixed.title.slice(0, 12)}）`);
    }
    if (fileChanged) fs.writeFileSync(file, lines.join('\n'), 'utf8');
  }
}

console.log(`改动 ${touched} 条，其中 id 变化 ${idChanged} 条`);
for (const r of report) console.log(' ' + r);

/* 回读对账：残留扫描 + 池内 id 查重 */
console.log('--- 回读对账 ---');
const seen = new Map();
let residue = 0, dupes = 0;
for (const dir of fs.readdirSync(DATA).filter(d => fs.statSync(path.join(DATA, d)).isDirectory())) {
  const poolDir = path.join(DATA, dir);
  for (const f of fs.readdirSync(poolDir)) {
    if (!f.endsWith('.ndjson')) continue;
    for (const line of fs.readFileSync(path.join(poolDir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      if (/&(?:[a-zA-Z]{2,}|#\d+|#x[0-9a-fA-F]+);/.test(line) || /&(?:lt|gt);/.test(line)) {
        const o = JSON.parse(line);
        residue++;
        console.log('残留:', dir + '/' + f, o.id, o.title);
      }
      const o = JSON.parse(line);
      const k = dir + ':' + o.id;
      if (seen.has(k)) { dupes++; console.log('id 重复:', k, seen.get(k)); }
      seen.set(k, dir + '/' + f);
    }
  }
}
console.log(`实体/标记残留 ${residue} 条，池内 id 重复 ${dupes} 条`);
