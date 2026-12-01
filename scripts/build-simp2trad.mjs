// 生成「简 → 繁」单字对照表：OpenCC 的 TSCharacters.txt 反过来用
// 用途：查《说文》反切时，简体字先转成繁体再查（《说文》只有繁体/古字字头）
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SRC_URL = 'https://raw.githubusercontent.com/BYVoid/OpenCC/master/data/dictionary/TSCharacters.txt';
const cache = resolve('.cache/TSCharacters.txt');
const out = resolve('extension/data/simp2trad.json');

async function loadText() {
  try {
    return readFileSync(cache, 'utf8');
  } catch { /* 没缓存就去下载 */ }
  const r = await fetch(SRC_URL);
  if (!r.ok) throw new Error(`下载失败：${r.status}`);
  const text = await r.text();
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, text);
  return text;
}

const text = await loadText();
const map = {};
let lines = 0;
for (const raw of text.split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const [trad, ...simps] = line.split(/\s+/);
  if (!/^\p{Script=Han}$/u.test(trad || '')) continue;
  lines++;
  for (const s of simps) {
    if (!/^\p{Script=Han}$/u.test(s)) continue;
    if (s === trad) continue;
    // 一个简体对多个繁体时保留先出现的那个（OpenCC 里靠前的多为正字）
    if (!map[s]) map[s] = trad;
  }
}

const payload = {
  v: 1,
  source: '簡繁對照 · BYVoid/OpenCC TSCharacters（Apache-2.0）反查',
  map,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(payload));

const n = Object.keys(map).length;
console.log(`读入 ${lines} 行，产出 ${n} 组简→繁，${Buffer.byteLength(JSON.stringify(payload))} B`);
