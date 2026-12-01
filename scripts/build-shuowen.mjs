// 生成《说文解字》大徐本反切表：extension/data/shuowen.json
//
// 数据源：https://github.com/shuowenjiezi/shuowen （shuowen.org 的检索数据，Apache-2.0）
// 每字一个 json，字段 wordhead / pronunciation(大徐本反切) / pinyin / pinyin_full。
//
// 用法：
//   git clone --depth 1 https://github.com/shuowenjiezi/shuowen.git .cache/shuowen
//   node scripts/build-shuowen.mjs [.cache/shuowen/data]
//
// 输出结构：
//   { v, source, common, chars: { 字: 反切 } }
//   common —— GB2312 一级字（3755 常字），前端用它区分常用字/生僻字：
//             常用字的反切也存着（备用），只是默认不显示。

import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2] || '.cache/shuowen/data';
const OUT = 'extension/data/shuowen.json';

/** GB2312 一级字表：区位 16–55 区（B0A1–D7FE），共 3755 字，按拼音排序 */
function commonChars() {
  let dec;
  for (const label of ['gb18030', 'gbk', 'gb2312']) {
    try { dec = new TextDecoder(label); break; } catch { /* 试下一个 */ }
  }
  if (!dec) throw new Error('当前 Node 不支持 GB 系编码，无法生成常用字表');
  const buf = new Uint8Array(2);
  let out = '';
  for (let hi = 0xb0; hi <= 0xd7; hi++) {
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      buf[0] = hi;
      buf[1] = lo;
      const s = dec.decode(buf);
      if (s.length === 1 && s !== '\ufffd') out += s;
    }
  }
  return out;
}

const HAN = /^\p{Script=Han}$/u;
/** 反切形如「似嗟切」「力入切」：两字 + 切（少数作「反」） */
const FQ = /^[\p{Script=Han}]{2}[切反]$/u;

function main() {
  if (!fs.existsSync(SRC)) {
    console.error(`找不到说文数据目录：${SRC}`);
    console.error('先执行：git clone --depth 1 https://github.com/shuowenjiezi/shuowen.git .cache/shuowen');
    process.exit(1);
  }

  const chars = {};
  let files = 0;
  let dropped = 0;

  for (const name of fs.readdirSync(SRC)) {
    if (!name.endsWith('.json')) continue;
    files++;
    let it;
    try {
      it = JSON.parse(fs.readFileSync(path.join(SRC, name), 'utf8'));
    } catch {
      continue;
    }
    const ch = String(it.wordhead || '').trim();
    const fq = String(it.pronunciation || '').trim();
    if (ch.length !== 1 || !HAN.test(ch) || !FQ.test(fq)) { dropped++; continue; }
    if (!chars[ch]) chars[ch] = fq;
  }

  const common = commonChars();
  const set = new Set(common);
  const keys = Object.keys(chars);
  const rare = keys.filter(c => !set.has(c));

  const payload = {
    v: 1,
    source: '說文解字（大徐本）反切 · shuowenjiezi/shuowen',
    common,
    chars,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload));

  const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
  console.log(`读取 ${files} 个条目，收录 ${keys.length} 字（跳过 ${dropped}）`);
  console.log(`常用字表（GB2312 一级）${common.length} 字`);
  console.log(`生僻字（可注音）${rare.length} 字，例如：${rare.slice(0, 10).join(' ')}`);
  console.log(`写入 ${OUT}（${kb} KB）`);
}

main();
