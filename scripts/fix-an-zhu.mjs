/* 把正文 lines 里的「（按：…）」按语移到 note 字段（2026-12-05）。
 *
 * 背景：全唐诗敦煌辑校一系（tang 574 / li_yu / gao_shi / wen_ting_yun 共 577 条）
 * 的按语挂在正文尾部、跨多行，随机展示时混在诗句里。
 * 规则：从「（按：」到其匹配的「）」（全角括号计数，支持嵌套）整体移入 note；
 * 未闭合的按语取到正文末尾。多条按语用换行连接；已有 note 则追加。
 *
 * 行重建口径：按语删除后，每个 stanza 内剩余字符拼回一段，
 * 用 build.mjs 同款 splitClauses（按 `。，；：？！` 后切）重新分句，
 * 保持 stanza 分组不变（按语都在尾部，前面的 stanza 不受影响）。
 * 空 stanza 丢弃；删除后正文变空的记录跳过并报告。
 *
 * id 口径：lines[0] 变了的记录重算 id，公式先用旧字段验证
 * （collection|title|author|lines[0] 与无作者两种），能复现旧 id 的才算数。
 * 改完查重、扫残留。原地改行，不删分片。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);

/* 在正文中找所有按语 span：返回 [{start, end, text}]（end 含闭括号） */
function findAnSpans(body) {
  const spans = [];
  let i = 0;
  while (i < body.length) {
    const s = body.indexOf('（按：', i);
    if (s < 0) break;
    let depth = 0, e = -1;
    for (let j = s; j < body.length; j++) {
      if (body[j] === '（') depth++;
      else if (body[j] === '）') { depth--; if (depth === 0) { e = j; break; } }
    }
    if (e < 0) e = body.length - 1; // 未闭合：取到末尾
    spans.push({ start: s, end: e, text: body.slice(s, e + 1) });
    i = e + 1;
  }
  return spans;
}

const idOf = (o, withAuthor) => {
  const key = withAuthor
    ? `${o.collection}|${o.title}|${o.author}|${o.lines[0]}`
    : `${o.collection}|${o.title}|${o.lines[0]}`;
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
};

let touched = 0, idChanged = 0, skippedEmpty = 0;
const skipped = [], idReport = [];
const seen = new Map();
let dupes = 0, residue = 0;

for (const dir of fs.readdirSync(DATA).filter(d => fs.statSync(path.join(DATA, d)).isDirectory())) {
  const poolDir = path.join(DATA, dir);
  for (const f of fs.readdirSync(poolDir)) {
    if (!f.endsWith('.ndjson')) continue;
    const file = path.join(poolDir, f);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let fileChanged = false;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line.trim() || !line.includes('（按：')) continue;
      const o = JSON.parse(line);
      const oldLines0 = o.lines[0];
      const body = o.lines.join('');
      const spans = findAnSpans(body);
      if (!spans.length) continue;

      /* 按 stanza 重建：每行记录其在 body 中的字符区间 */
      const keep = new Array(body.length).fill(true);
      for (const sp of spans) for (let k = sp.start; k <= sp.end; k++) keep[k] = false;

      const stanzas = o.stanzas || [o.lines];
      const rebuilt = [];
      let cursor = 0;
      for (const st of stanzas) {
        let frag = '';
        for (const l of st) { frag += body.slice(cursor, cursor + l.length); cursor += l.length; }
        let kept = '';
        for (let k = cursor - frag.length; k < cursor; k++) if (keep[k]) kept += body[k];
        const cl = splitClauses(kept);
        if (cl.length) rebuilt.push(cl);
      }

      if (!rebuilt.length) {
        skippedEmpty++;
        skipped.push(`${dir}/${f} ${o.id} ${o.title.slice(0, 14)}（删按语后正文空）`);
        continue;
      }

      const newLines = rebuilt.flat();
      const noteAdd = spans.map(s => s.text).join('\n');
      o.note = o.note ? `${o.note}\n${noteAdd}` : noteAdd;
      o.lines = newLines;
      o.stanzas = rebuilt;

      if (newLines[0] !== oldLines0) {
        let formula = null;
        if (idOf({ ...o, lines: [oldLines0] }, true) === o.id) formula = true;
        else if (idOf({ ...o, lines: [oldLines0] }, false) === o.id) formula = false;
        if (formula === null) {
          console.error(`!! 无法复现旧 id ${o.id}（${o.title.slice(0, 14)}），跳过`);
          continue;
        }
        const newId = idOf(o, formula);
        idReport.push(`${o.id} → ${newId}（${dir}/${f} ${o.title.slice(0, 14)}）`);
        o.id = newId;
        idChanged++;
      }

      lines[li] = JSON.stringify(o);
      touched++;
      fileChanged = true;
    }
    if (fileChanged) fs.writeFileSync(file, lines.join('\n'), 'utf8');
  }
}

console.log(`改动 ${touched} 条，id 变化 ${idChanged} 条，跳过（正文空）${skippedEmpty} 条`);
for (const s of skipped) console.log(' skip:', s);
for (const s of idReport) console.log(' id:', s);

/* 回读对账 */
console.log('--- 回读对账 ---');
for (const dir of fs.readdirSync(DATA).filter(d => fs.statSync(path.join(DATA, d)).isDirectory())) {
  const poolDir = path.join(DATA, dir);
  for (const f of fs.readdirSync(poolDir)) {
    if (!f.endsWith('.ndjson')) continue;
    for (const line of fs.readFileSync(path.join(poolDir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      const k = dir + ':' + o.id;
      if (seen.has(k)) { dupes++; console.log('id 重复:', k, seen.get(k)); }
      seen.set(k, dir + '/' + f);
      if ((o.lines || []).join('').includes('（按：')) { residue++; console.log('残留:', dir + '/' + f, o.id, o.title.slice(0, 14)); }
    }
  }
}
console.log(`按语残留 ${residue} 条，池内 id 重复 ${dupes} 条`);
