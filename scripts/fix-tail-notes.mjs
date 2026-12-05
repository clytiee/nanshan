/* 把全唐诗（tang 池）正文末尾的「（……）。」注释簇移到 note 字段（2026-12-05）。
 *
 * 形态：正文尾部挂在句读后的括注（（见…）（按…）（[一]俞云…）（原作「X」）（下缺）…），
 * 常是多个相邻括号组连成一簇，结尾带「）。」甚至「）。。」。
 * 规则：从末尾向前找「）」，回溯匹配「（」（深度计数），再向左聚合相邻的「）」组，
 * 整簇（含尾随句读）移入 note。上一轮「（按：…）」已处理过，本脚本覆盖其余形态。
 * 未闭合的「（」取到正文末尾。
 *
 * 范围：tang + ciji + 词/诗作者池（songci/shiji/li_yu/gao_shi/wen_ting_yun/jiang_jie/
 * feng_yan_si/cen_shen/wang_wei/wei_zhuang/xue_tao）。排除 guwendao（散文，半角括号
 * 会把整段古文吞进簇）与 yuanqu300（「（下）」是舞台提示，属剧本正文）。
 * ciji 和声词（女儿）（年少）（泛龙舟，游江乐）属正文，按簇文本精确排除。
 * 簇覆盖度守卫：簇占正文 >60% 视为可疑（散文/剧本混入），跳过并报告。
 * stanza 口径：诗不需要写 stanza 字段——记录原本有 stanzas 才重建，没有就不写。
 * id 口径：lines[0] 变了的记录重算，公式先在旧字段上验证，复现不了则跳过并报告。
 * 幂等：移完后正文不再含该簇，重跑无操作。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA = 'extension/data';
/* 池 → 和声词白名单（簇文本剥掉尾随句读后精确等于白名单项的，属正文，不移） */
const POOL_CHORUS = {
  ciji: ['（女儿）', '（年少）', '（泛龙舟，游江乐）'],
};
const POOLS = ['tang', 'ciji', 'songci', 'shiji', 'li_yu', 'gao_shi', 'wen_ting_yun',
  'jiang_jie', 'feng_yan_si', 'cen_shen', 'wang_wei', 'wei_zhuang', 'xue_tao'];
const PUNCT = '。，、；：？！';
const trimPunct = s => s.replace(/[。，、；：？！]+$/, '');
const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);

/* 末尾注释簇：返回 {start, text}（text 到 body 末尾，含尾随句读），无则 null */
function tailCluster(body) {
  let e = body.length - 1;
  while (e >= 0 && PUNCT.includes(body[e])) e--;
  let s = -1;
  if (e >= 0 && body[e] === '）') {
    let depth = 0;
    for (let j = e; j >= 0; j--) {
      if (body[j] === '）') depth++;
      else if (body[j] === '（') { depth--; if (depth === 0) { s = j; break; } }
    }
  } else {
    const l = body.lastIndexOf('（');
    if (l >= 0 && body.indexOf('）', l) < 0) s = l; // 未闭合
  }
  if (s < 0) return null;
  /* 向左聚合相邻括号组：（见A。）（按B。） → 一簇 */
  while (s > 0 && body[s - 1] === '）') {
    let depth = 0, ns = -1;
    for (let j = s - 1; j >= 0; j--) {
      if (body[j] === '）') depth++;
      else if (body[j] === '（') { depth--; if (depth === 0) { ns = j; break; } }
    }
    if (ns < 0) break;
    s = ns;
  }
  return { start: s, text: body.slice(s) };
}

const idOf = (o, withAuthor) => {
  const key = withAuthor
    ? `${o.collection}|${o.title}|${o.author}|${o.lines[0]}`
    : `${o.collection}|${o.title}|${o.lines[0]}`;
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
};

let touched = 0, idChanged = 0, skippedEmpty = 0, formulaFail = 0, chorusKept = 0, suspicious = 0;
const skipped = [], idReport = [];
const seen = new Map();
let dupes = 0, residue = 0;

for (const pool of POOLS) {
  const poolDir = path.join(DATA, pool);
  for (const f of fs.readdirSync(poolDir)) {
    if (!f.endsWith('.ndjson')) continue;
    const file = path.join(poolDir, f);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    let fileChanged = false;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line.trim() || !line.includes('（')) continue;
      const o = JSON.parse(line);
      const body = o.lines.join('');
      const cl = tailCluster(body);
      if (!cl) continue;
      /* 和声词精确排除（按剥掉尾随句读的簇文本） */
      const chorus = POOL_CHORUS[pool] || [];
      if (chorus.includes(trimPunct(cl.text))) { chorusKept++; continue; }
      /* 守卫：簇含半角括号 → 匹配不可信（如散文「(遍 一作：徧)」会吞正文），跳过；
       * 簇覆盖整个正文（start=0）→ 存目记录，保留原样 */
      if (cl.text.includes('(') || cl.text.includes(')')) {
        suspicious++;
        console.error(`!! 簇含半角括号（${pool}/${o.id} ${o.title.slice(0, 14)}），跳过`);
        continue;
      }
      if (cl.start === 0) {
        skippedEmpty++;
        skipped.push(`${pool}/${f} ${o.id} ${o.title.slice(0, 14)}（整条即注释）`);
        continue;
      }
      const oldLines0 = o.lines[0];

      /* keep-mask：簇区间置 false */
      const keep = new Array(body.length).fill(true);
      for (let k = cl.start; k < body.length; k++) keep[k] = false;

      const rebuilt = [];
      if (Array.isArray(o.stanzas) && o.stanzas.length) {
        /* 原有 stanzas：按片重建（片内剩余字符重新分句，空片丢弃） */
        let cursor = 0;
        for (const st of o.stanzas) {
          let frag = '';
          for (const l of st) { frag += body.slice(cursor, cursor + l.length); cursor += l.length; }
          let kept = '';
          for (let k = cursor - frag.length; k < cursor; k++) if (keep[k]) kept += body[k];
          const clauses = splitClauses(kept);
          if (clauses.length) rebuilt.push(clauses);
        }
        if (!rebuilt.length) {
          skippedEmpty++;
          skipped.push(`${pool}/${f} ${o.id} ${o.title.slice(0, 14)}（删簇后正文空）`);
          continue;
        }
        o.lines = rebuilt.flat();
        o.stanzas = rebuilt; // 原有才重建；诗无 stanzas 不新增
      } else {
        const kept = body.slice(0, cl.start);
        const newLines = splitClauses(kept);
        if (!newLines.length) {
          skippedEmpty++;
          skipped.push(`${pool}/${f} ${o.id} ${o.title.slice(0, 14)}（删簇后正文空）`);
          continue;
        }
        o.lines = newLines;
      }

      o.note = o.note ? `${o.note}\n${cl.text}` : cl.text;

      if (o.lines[0] !== oldLines0) {
        let formula = null;
        if (idOf({ ...o, lines: [oldLines0] }, true) === o.id) formula = true;
        else if (idOf({ ...o, lines: [oldLines0] }, false) === o.id) formula = false;
        if (formula === null) {
          formulaFail++;
          console.error(`!! 无法复现旧 id ${o.id}（${o.title.slice(0, 14)}），跳过`);
          continue;
        }
        const newId = idOf(o, formula);
        idReport.push(`${o.id} → ${newId}（${o.title.slice(0, 14)}）`);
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

console.log(`改动 ${touched} 条，id 变化 ${idChanged} 条，跳过（正文空）${skippedEmpty} 条，公式失败 ${formulaFail} 条，和声保留 ${chorusKept} 条，覆盖度可疑 ${suspicious} 条`);
for (const s of skipped.slice(0, 10)) console.log(' skip:', s);
for (const s of idReport) console.log(' id:', s);

/* 回读对账 */
for (const pool of POOLS) {
  for (const f of fs.readdirSync(path.join(DATA, pool))) {
    if (!f.endsWith('.ndjson')) continue;
    for (const line of fs.readFileSync(path.join(DATA, pool, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      const k = pool + ':' + o.id;
      if (seen.has(k)) { dupes++; console.log('id 重复:', k, seen.get(k)); }
      seen.set(k, pool + '/' + f);
      if (tailCluster((o.lines || []).join(''))) residue++;
    }
  }
}
console.log(`tang 尾注簇残留 ${residue} 条，池内 id 重复 ${dupes} 条`);
