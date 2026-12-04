// 集子级「审核提示」台账：抓取/解析时发现的异常、可疑点，供收录检查台红字展示。
// 两份文件，互不覆盖：
//   governance/fetch-notes.json   ← 抓取脚本写（页面体积、书名不符、作者行缺失…）
//   governance/collection-notes.json ← 构建脚本写（标题异常、正文过短、疑似粘连、去重丢弃…）
// 结构都是 { "<pool>|<collection>": { "at": "YYYY-MM-DD", "notes": ["…"] } }
// 每次跑按当前结果覆盖该来源的条目，异常消失就自动清掉。
import fs from 'node:fs';
import path from 'node:path';

const FILES = {
  fetch: path.join('governance', 'fetch-notes.json'),
  parse: path.join('governance', 'collection-notes.json'),
};

// 日期按 Asia/Shanghai 记，避免 UTC 在凌晨落成前一天
const localDate = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

function readFile(f) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')) || {};
  } catch {
    return {};
  }
}

/** 合并两份台账：{ "pool|collection": [{ at, notes }] } */
export function readNotes() {
  const merged = {};
  for (const f of Object.values(FILES)) {
    for (const [key, v] of Object.entries(readFile(f))) {
      const notes = Array.isArray(v) ? v : v.notes || [];
      const at = Array.isArray(v) ? '' : v.at || '';
      if (notes.length) (merged[key] = merged[key] || []).push({ at, notes });
    }
  }
  return merged;
}

/** 写某一来源的台账，返回写入后的提示列表 */
export function setNotes(pool, collection, notes, scope = 'parse') {
  const file = FILES[scope] || FILES.parse;
  const all = readFile(file);
  const key = `${pool}|${collection}`;
  const list = [...new Set((notes || []).filter(Boolean))];
  if (list.length) all[key] = { at: localDate(), notes: list };
  else delete all[key];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2) + '\n', 'utf8');
  return list;
}
