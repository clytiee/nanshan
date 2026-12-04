// 只读扫描：估算各池里"正文之外的附属文字"（序、注释、译文、赏析）的规模。
// 不修改任何数据，输出统计 + 少量样本，供拆分方案评估。
import fs from 'fs';
import path from 'path';

const ROOT = 'extension/data';
const numLine = /^[（(]?\d{1,2}[\.、）)．]\s*/;           // 1《迈陂塘》： / 2 问人间： / （一）
const kwLine = /^(赏析|鉴赏|注释|注解|译文|翻译|评析|简析|创作背景|写作背景|题解|【赏析】|【注释】)/;
const essayTail = /[。！？；]$/;                          // 散文句
const cycStart = /^(泰和|元祐|元丰|绍熙|淳熙|庆元|嘉定|开禧|大观|政和|宣和|建炎|绍兴|乾道|淳祐|宝祐|咸淳|德祐|至元|大德|延祐|泰定)[一二三四五六七八九十〇元]+年|^序[：:]|^并序|^小序/; // 干支/年号开头

const pools = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => d.name)
  .filter(n => n !== 'meta');

const stat = {};
let sample = [];

for (const pool of pools) {
  const files = [];
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else if (e.name.endsWith('.ndjson')) files.push(fp);
    }
  };
  walk(path.join(ROOT, pool));
  for (const fp of files) {
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const lines = o.lines || [];
      const s = stat[pool] ||= { poems: 0, chars: 0, numHit: 0, kwHit: 0, cycHit: 0, tailHit: 0, tailChars: 0, cross: 0 };
      s.poems++;
      s.chars += lines.join('').length;
      let firstNum = lines.findIndex(l => numLine.test(l));
      const kwIdx = lines.findIndex(l => kwLine.test(l));
      if (firstNum >= 0 || kwIdx >= 0) {
        const cut = Math.min(...[firstNum, kwIdx].filter(i => i >= 0));
        const tail = lines.slice(cut);
        const tailLen = tail.join('').length;
        // 只有"尾部"且够长才认作附属文字，避免误伤正文里的数字
        if (tailLen >= 30 && (tailLen / Math.max(1, lines.join('').length)) > 0.25) {
          s.numHit += firstNum >= 0 ? 1 : 0;
          s.kwHit += kwIdx >= 0 ? 1 : 0;
          s.tailHit++;
          s.tailChars += tailLen;
          s.cross++;
          if (sample.length < 40) sample.push({ pool, id: o.id, t: o.title, cut, tailLen, first: tail[0].slice(0, 24) });
        }
      }
      const head = lines.slice(0, 6).join('');
      if (cycStart.test(lines[0] || '') || /并序|小序|序曰/.test(head)) s.cycHit++;
      const essayish = lines.filter(l => l.length > 16 && essayTail.test(l)).length;
      if (essayish >= 5) s.tailHit += 0;
    }
  }
}

const rows = Object.entries(stat).sort((a, b) => b[1].tailHit - a[1].tailHit);
let totTail = 0, totPoems = 0;
for (const [k, v] of rows) {
  totTail += v.tailChars; totPoems += v.poems;
  if (v.tailHit > 0 || v.cycHit > 0) {
    console.log(`${k}\t${v.poems}\t附属${v.tailHit}\t${(v.tailChars / 10000).toFixed(1)}万字\t序${v.cycHit}`);
  }
}
console.log(`合计 ${totPoems} 首，附属文字约 ${(totTail / 10000).toFixed(1)} 万字`);
fs.writeFileSync('analysis/scan-meta-parts.json', JSON.stringify({ stat, sample }, null, 1));
console.log('样本', JSON.stringify(sample.slice(0, 12), null, 1));
