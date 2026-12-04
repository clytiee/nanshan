// 估算：把字按「共现」聚簇分片，一首诗平均要取几片？
// 对照基线：按码位顺序切成同样片数（近似 unicode-range 分片的效果）
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'extension/data';
const SAMPLE_POEMS = 40000;   // 建图用的样本
const EVAL_POEMS = 10000;     // 评估用样本

function readPoems() {
  const out = [];
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ndjson')) files.push(p);
    }
  })(ROOT);
  for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const line of txt.split('\n')) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        const text = [o.title, o.author, o.dynasty, ...(o.lines || []), o.note || '', o.preface || ''].join('');
        const chars = new Set();
        for (const ch of text) {
          const c = ch.codePointAt(0);
          if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) chars.add(ch);
        }
        if (chars.size >= 8) out.push([...chars]);
      } catch { /* 跳过坏行 */ }
    }
  }
  return out;
}

const poems = readPoems();
console.log(`诗 ${poems.length} 首`);

// 字符表 + 频次
const charIdx = new Map();
const chars = [];
const freq = [];
for (const p of poems) {
  for (const ch of p) {
    let i = charIdx.get(ch);
    if (i === undefined) { i = chars.length; charIdx.set(ch, i); chars.push(ch); freq.push(0); }
    freq[i]++;
  }
}
const n = chars.length;
console.log(`字符 ${n}`);

// 相邻字对共现（bigram），样本内统计
const pair = new Map();
const S = Math.min(SAMPLE_POEMS, poems.length);
for (let s = 0; s < S; s++) {
  const p = poems[s];
  for (let i = 0; i + 1 < p.length; i++) {
    let a = charIdx.get(p[i]), b = charIdx.get(p[i + 1]);
    if (a > b) { const t = a; a = b; b = t; }
    const key = a * n + b;
    pair.set(key, (pair.get(key) || 0) + 1);
  }
}
// 邻接表
const adj = Array.from({ length: n }, () => []);
for (const [key, w] of pair) {
  if (w < 2) continue;
  const a = Math.floor(key / n), b = key % n;
  adj[a].push([b, w]);
  adj[b].push([a, w]);
}
console.log(`有效字对 ${[...pair.values()].filter(v => v >= 2).length}`);

// 贪心平衡聚簇：按频次降序处理，选「与已放入该簇的字共现权重 / 该簇当前负载」最大的簇
function cluster(k) {
  const load = new Array(k).fill(0);
  const assign = new Int32Array(n).fill(-1);
  const cap = Math.ceil(n / k * 1.6);   // 允许 1.6 倍不均衡
  const order = [...Array(n).keys()].sort((a, b) => freq[b] - freq[a]);
  const score = new Float64Array(k);
  for (const c of order) {
    score.fill(0);
    for (const [nb, w] of adj[c]) {
      const a = assign[nb];
      if (a >= 0) score[a] += w;
    }
    let best = -1, bestVal = -Infinity;
    for (let i = 0; i < k; i++) {
      if (load[i] >= cap) continue;
      // 共现越强越好；同分时优先负载小的簇
      const v = score[i] / (1 + load[i] * 0.02);
      if (v > bestVal) { bestVal = v; best = i; }
    }
    if (best < 0) { best = load.indexOf(Math.min(...load)); }
    assign[c] = best;
    load[best]++;
  }
  return assign;
}

// 基线：按码位顺序均分（模拟 unicode-range 连续区间分片）
function baseline(k) {
  const order = [...Array(n).keys()].sort((a, b) => chars[a].codePointAt(0) - chars[b].codePointAt(0));
  const assign = new Int32Array(n);
  const per = Math.ceil(n / k);
  order.forEach((c, i) => { assign[c] = Math.min(k - 1, Math.floor(i / per)); });
  return assign;
}

function evaluate(assign, k) {
  let total = 0, worst = 0;
  const base = poems.length - EVAL_POEMS;
  const seen = new Int32Array(k);
  let stamp = 0;
  for (let s = Math.max(0, base); s < poems.length; s++) {
    stamp++;
    let cnt = 0;
    for (const ch of poems[s]) {
      const a = assign[charIdx.get(ch)];
      if (seen[a] !== stamp) { seen[a] = stamp; cnt++; }
    }
    total += cnt;
    if (cnt > worst) worst = cnt;
  }
  const avg = total / Math.min(EVAL_POEMS, poems.length);
  return { avg: avg.toFixed(1), worst };
}

const K = 256;
console.log('\n片数\t方案\t平均每首要取\t最多');
for (const k of [128, 256, 512]) {
  const b = evaluate(baseline(k), k);
  const c = evaluate(cluster(k), k);
  console.log(`${k}\t码位连续\t${b.avg} 片\t${b.worst}`);
  console.log(`${k}\t共现聚簇\t${c.avg} 片\t${c.worst}`);
}
