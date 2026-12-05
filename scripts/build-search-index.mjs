// 生成全屏页搜索用的轻量索引：只含 id / 标题 / 作者 / 朝代 / 词牌 / 集子，供输入即时匹配
// 输出 extension/data/search-index.json（常规库）与 search-index.offline.json（离线库）
// 用法：node scripts/build-search-index.mjs  （幂等）
import fs from 'node:fs';
import path from 'node:path';

const DATA = 'extension/data';

function buildOne(indexName, outName) {
  const indexPath = path.join(DATA, indexName);
  if (!fs.existsSync(indexPath)) return null;
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));

  const out = [];
  const seen = new Set();
  for (const pool of index.pools) {
    for (const shard of pool.shards) {
      const file = path.join(DATA, shard);
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        const it = JSON.parse(line);
        if (!it.id || seen.has(it.id)) continue;
        seen.add(it.id);
        out.push({ i: it.id, t: it.title || '', a: it.author || '', d: it.dynasty || '', r: it.rhythmic || '', c: it.collection || '' });
      }
    }
  }

  const outPath = path.join(DATA, outName);
  fs.writeFileSync(outPath, JSON.stringify(out) + '\n', 'utf8');
  const mb = (fs.statSync(outPath).size / 1048576).toFixed(2);
  console.log(`${outName}：${out.length} 条，${mb} MB`);
  return out.length;
}

buildOne('index.json', 'search-index.json');
buildOne('index.offline.json', 'search-index.offline.json');
