// 打印某条作品的逐行内容：node scripts/peek.mjs <id>
import fs from 'fs';
import path from 'path';

const id = process.argv[2];
const ROOT = path.join('extension', 'data');
const walk = d => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const fp = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'meta') walk(fp); continue; }
    if (!e.name.endsWith('.ndjson')) continue;
    const txt = fs.readFileSync(fp, 'utf8');
    if (!txt.includes(id)) continue;
    for (const line of txt.split('\n')) {
      if (!line.includes(id)) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.id !== id) continue;
      console.log(`${fp} | ${o.title} | ${o.collection} | ${o.lines.length} 行`);
      o.lines.forEach((l, i) => console.log(String(i).padStart(3), l));
      return;
    }
  }
};
walk(ROOT);
