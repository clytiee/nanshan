#!/usr/bin/env node
// 构建脚本：把 chinese-poetry 的异构 JSON 归一化为扩展可直接消费的 NDJSON 分片。
// 用法：node scripts/build.mjs [--pool=core|tang|songci|all] [--list]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { packPool, SHARD_SIZE, mapCollectionShards } from './lib/shards.mjs';
import { stanzaFields } from './lib/stanzas.mjs';

const require = createRequire(import.meta.url);
const OpenCC = require('opencc-js');
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles.json'), 'utf8'));
const SRC_ROOT = path.resolve(ROOT, CONFIG.sources.chinesePoetry);
const OUT_ROOT = path.join(ROOT, 'extension', 'data');

// 离线库：profiles.offline.json 只在本机存在（gitignore），里面定义的池
// 打上 offline 标记，分片写进 data/offline/，索引单独写 index.offline.json。
// 没有这个文件时构建行为与原来完全一致。
function readOfflinePools() {
  const p = path.join(ROOT, 'profiles.offline.json');
  if (!fs.existsSync(p)) return [];
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  return (cfg.pools || []).map(pool => ({ ...pool, offline: true }));
}

// 词牌断句表（用于把句级文本拼回词的行；汉典数据是句级）
let TUNES = {};
try {
  TUNES = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, 'tune-patterns.json'), 'utf8')).tunes || {};
} catch { TUNES = {}; }
// 常见别名 → 词表正名（汉典沿用《全宋词》原牌名）
const TUNE_ALIAS = {
  '醉落魄': '一斛珠', '江神子': '江城子', '酹江月': '念奴娇', '望江南': '忆江南',
  '南柯子': '南歌子', '丑奴儿': '采桑子', '凤栖梧': '蝶恋花', '秦楼月': '忆秦娥',
  '浣沙溪': '浣溪沙', '醉桃源': '阮郎归', '宴桃源': '阮郎归', '忆仙姿': '如梦令',
  '减字浣溪沙': '浣溪沙', '摊破浣溪沙': '浣溪沙', '糖多令': '唐多令',
};

const args = process.argv.slice(2);
const onlyPool = (args.find(a => a.startsWith('--pool=')) || '').split('=')[1] || 'all';

function readJson(rel) {
  // 不带 ./ 的相对路径按 chinese-poetry 源仓解析；./ 开头或绝对路径则按仓库根解析
  const p = path.isAbsolute(rel) ? rel
    : /^\.\.?[\\/]/.test(rel) ? path.resolve(ROOT, rel)
      : path.join(SRC_ROOT, rel);
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

/** 在句读处断句：。 ， ； ： ？ ！ 后切分，标点保留在句尾；顿号不切 */
function splitClauses(line) {
  return line.split(/(?<=[。，；：？！])/).map(s => s.trim()).filter(Boolean);
}

function cleanLines(arr) {
  const raw = (arr || []).map(s => toSimplified(String(s || '').trim())).filter(Boolean);
  return raw.flatMap(splitClauses);
}

function titleOf(s) {
  return toSimplified(String(s || '').trim());
}

function makeItem(base) {
  const raw = (base.lines || []).map(s => toSimplified(String(s || '').trim())).filter(Boolean);
  if (!raw.length) return null;
  // 原始段落先切成分句，但保留段落分组（一联一组），渲染时按组排布。
  // 古文散文原文是整段，切句会把一段拆成逐句显示，故 noSplit 时按段落原样保留。
  const stanzas = base.noSplit
    ? raw.map(s => [s])
    : raw.map(splitClauses).map(g => g.filter(Boolean)).filter(g => g.length);
  const lines = stanzas.flat();
  const rules = CONFIG.rules;
  if (rules.maxLines && lines.length > rules.maxLines) return null;
  const title = titleOf(base.title) || toSimplified(lines[0].slice(0, 12));
  const author = toSimplified(String(base.author || '').trim());
  // 散文 lines[0] 是整段，ID 仍取首句，保证重建前后 id 不变（历史/收藏不失效）
  const idSource = base.noSplit ? (splitClauses(lines[0])[0] || lines[0]) : lines[0];
  // idAuthor：作者被批量修正后，若仍沿用旧作者名参与 id 计算，可让重建前后 id 保持一致。
  // 未提供时按当前作者算（默认行为不变）。
  const idAuthor = base.idAuthor !== undefined ? toSimplified(String(base.idAuthor || '').trim()) : author;
  // idTitle：标题被缩短过（原题另存）时，id 仍按原题算，避免重建后 id 全变
  const idTitle = base.titleOriginal ? toSimplified(String(base.titleOriginal || '').trim()) : title;
  const key = `${base.collection}|${idTitle}|${idAuthor}|${idSource}`;
  return {
    id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10),
    title,
    author,
    dynasty: base.dynasty || '',
    genre: base.genre || '诗',
    collection: base.collection || '',
    rhythmic: base.rhythmic ? toSimplified(base.rhythmic) : undefined,
    tags: base.tags && base.tags.length ? base.tags.map(titleOf) : undefined,
    note: base.note ? toSimplified(base.note) : undefined,
    preface: base.titleOriginal
      ? (base.preface ? toSimplified(base.titleOriginal) + '\n' + toSimplified(base.preface)
        : toSimplified(base.titleOriginal))
      : (base.preface ? toSimplified(base.preface) : undefined),
    titleNote: base.titleNote ? toSimplified(base.titleNote) : undefined,
    lines,
    ...stanzaFields({ lines, stanzas, genre: base.genre || '诗' }),
  };
}

// —— 各来源的适配器：输出统一的 base 结构 ——
const adapters = {
  // 国学荟萃《宋词三百首》：{title, rhythmic, author, dynasty, lines, intro, translation, notes, analysis}
  // 只取进库字段，简介/译文/注释/赏析留在 items.json 备而不用
  guoxue300(root, cfg) {
    return root.map(x => ({
      title: x.title,
      rhythmic: x.rhythmic || String(x.title || '').split('·')[0],
      author: x.author,
      lines: x.lines,
      preface: x.preface && x.preface.length ? x.preface.join('\n') : undefined,
      collection: cfg.collection,
      dynasty: String(x.dynasty || cfg.dynasty).replace(/朝$/, ''),
      genre: cfg.genre,
    }));
  },

  // 唐诗三百首：author / paragraphs / title / tags（繁体）
  tang300(root, cfg) {
    return root.map(x => ({
      title: x.title, author: x.author, lines: x.paragraphs, tags: x.tags,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 宋词三百首：author / paragraphs / rhythmic（简体）
  songci300(root, cfg) {
    return root.map(x => ({
      title: x.rhythmic, rhythmic: x.rhythmic, author: x.author, lines: x.paragraphs,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 千家诗：{content:[{type, content:[{chapter, author:"（唐）孟浩然", paragraphs}]}]}
  // 注意：个别组诗是未展开结构，paragraphs 元素是 {subchapter, paragraphs}（如雪梅、秋兴八首），
  // 直接 String() 会变成「[object Object]」，必须拆成「题名 其N」多条。
  qianjiashi(root, cfg) {
    const out = [];
    for (const group of root.content || []) {
      for (const p of group.content || []) {
        const rawAuthor = String(p.author || '');
        const m = rawAuthor.match(/^[（(]([^）)]*)[）)]\s*(.*)$/);
        const dynasty = m ? toSimplified(m[1]) : cfg.dynasty;
        const author = m ? m[2] : rawAuthor;
        const paras = p.paragraphs || [];
        if (paras.some((x) => x && typeof x === 'object' && !Array.isArray(x))) {
          for (const sub of paras) {
            if (!sub || !Array.isArray(sub.paragraphs)) continue;
            out.push({
              title: `${p.chapter} ${sub.subchapter || ''}`.trim(),
              author, lines: sub.paragraphs,
              collection: cfg.collection, dynasty,
              genre: toSimplified(group.type || cfg.genre),
            });
          }
        } else {
          out.push({
            title: p.chapter, author, lines: paras,
            collection: cfg.collection, dynasty,
            genre: toSimplified(group.type || cfg.genre),
          });
        }
      }
    }
    return out;
  },
  shijing(root, cfg) {
    return root.map(x => ({
      title: x.title, author: '', lines: x.content,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
      note: [x.chapter, x.section].filter(Boolean).join(' · '),
    }));
  },
  chuci(root, cfg) {
    return root.map(x => ({
      title: x.title, author: x.author, lines: x.content,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
      note: x.section,
    }));
  },
  // 纳兰性德：title / para / author
  nalan(root, cfg) {
    return root.map(x => ({
      title: x.title, author: x.author, lines: x.para,
      rhythmic: String(x.title || '').split('·')[0],
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 水墨唐诗：author / title / paragraphs / prologue（prologue 是赏析）
  shuimo(root, cfg) {
    return root.map(x => ({
      title: x.title, author: x.author, lines: x.paragraphs, note: x.prologue,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 全唐诗 / 全宋诗 poet.*.N.json：titleOriginal 是缩短前的原题（诗序）
  poet(root, cfg) {
    return root.map(x => ({
      title: x.title, titleOriginal: x.titleOriginal, author: x.author, lines: x.paragraphs,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 全宋词 ci.song.N.json
  ci(root, cfg) {
    return root.map(x => ({
      title: x.rhythmic, rhythmic: x.rhythmic, author: x.author, lines: x.paragraphs,
      collection: cfg.collection, dynasty: cfg.dynasty, genre: cfg.genre,
    }));
  },
  // 古文岛「先秦」分类抓取结果：诗 / 楚辞 / 古文散文混排，正文已按 <br>、<p> 分段。
  // 池配置里可选 genres: ["诗", "楚辞"] 只收韵文；不填则全量收录。
  // 散文原文是整段，不能按标点切句，否则展开页会逐句换行；noSplit 让 makeItem 按段落原样保留。
  guwendao(items, cfg) {
    const want = cfg.genres && cfg.genres.length ? new Set(cfg.genres) : null;
    const max = CONFIG.rules.maxLines || 80;
    const splitClauses = s => s.split(/(?<=[。，；：？！])/).map(x => x.trim()).filter(Boolean);
    return items
      .filter(o => !want || want.has(o.genre))
      // 散文按段落保留，但过滤仍按「潜在句数」判断：超长古文不进池
      .filter(o => o.genre !== '文' || o.lines.flatMap(splitClauses).length <= max)
      .map(o => ({
        title: o.title,
        author: o.author,
        lines: o.lines,
        noSplit: o.genre === '文',
        collection: o.collection || cfg.collection,
        dynasty: o.dynasty || cfg.dynasty,
        genre: o.genre || cfg.genre,
        tags: o.tags,
      }));
  },
  // 古文岛「元曲三百首」抓取结果：曲牌在标题里，正文按原分段保留（不逐句切）
  yuanqu300(items, cfg) {
    return items.map(o => ({
      title: o.title,
      author: o.author,
      lines: o.lines,
      noSplit: true,
      collection: o.collection || cfg.collection,
      dynasty: o.dynasty === '元代' ? '元' : (o.dynasty || cfg.dynasty),
      genre: o.genre || cfg.genre,
      tags: o.tags,
    }));
  },
  // 汉典古籍「集部」诗文集抓取结果：句级，按两句一行合联
  shi(items, cfg) {
    const pair = sents => {
      const out = [];
      for (let i = 0; i < sents.length; i += 2) out.push(sents.slice(i, i + 2).join(''));
      return out;
    };
    return items.map(o => ({
      title: o.title,
      author: o.author,
      idAuthor: o.idAuthor,
      lines: pair((o.lines || []).filter(Boolean)),
      collection: o.collection || cfg.collection,
      dynasty: o.dynasty || cfg.dynasty,
      genre: o.genre || cfg.genre,
      note: [o.preface, o.titleNote].filter(Boolean).join(' ') || undefined,
      preface: o.preface || undefined,
      titleNote: o.titleNote || undefined,
    }));
  },
  // 汉典古籍《全宋词》抓取结果：句级，需按词牌断句表拼回行
  zdic(items, cfg) {
    const bare = s => s.replace(/[，。；：！？、·「」『』""'']/g, '').length;
    const pack = (sents, wpl) => {
      const out = [];
      let cur = '';
      let i = 0;
      for (const s of sents) {
        if (i >= wpl.length) { out.push(cur); cur = ''; i = 0; }
        cur += s;
        if (bare(cur) >= wpl[i]) { out.push(cur); cur = ''; i++; }
      }
      if (cur.trim()) out.push(cur);
      return out;
    };
    const pair = sents => {
      const out = [];
      for (let i = 0; i < sents.length; i += 2) out.push(sents.slice(i, i + 2).join(''));
      return out;
    };
    return items.map(o => {
      // 正名用于套词牌模板（别名如「酹江月」→「念奴娇」），标题仍保留汉典原牌名
      const canon = TUNES[o.tune] ? o.tune : (TUNES[TUNE_ALIAS[o.tune]] ? TUNE_ALIAS[o.tune] : o.tune);
      const d = TUNES[canon] || null;
      const wpl = d && d.wordsPerLine && d.wordsPerLine.length ? d.wordsPerLine : null;
      const sents = (o.lines || []).filter(Boolean);
      const lines = !sents.length ? [] : (wpl ? pack(sents, wpl) : pair(sents));
      return {
        title: o.tune, rhythmic: canon, author: o.author, lines,
        collection: o.collection || cfg.collection, dynasty: o.dynasty || cfg.dynasty, genre: cfg.genre,
        note: [o.preface, o.titleNote].filter(Boolean).join(' '),
        preface: o.preface || undefined,
        titleNote: o.titleNote || undefined,
      };
    });
  },
};

function matchGlob(pattern) {
  const [dirPart, filePattern] = pattern.split('/');
  const dir = path.join(SRC_ROOT, dirPart);
  const re = new RegExp('^' + filePattern.replace(/\./g, '\\.').replace(/\*/g, '\\d+') + '$');
  return fs.readdirSync(dir).filter(f => re.test(f)).sort();
}

function dedupe(items) {
  // 按 id 去重。id 已由 collection|title|idAuthor|首句 决定，等价于「同池同题同首句」。
  // 旧键含 author：同一首诗在不同卷重复收录（乐府古题的古辞与拟作、史书互见等）时
  // 作者标注不同，会被放行成重复 id。同 id 保留最后一次出现的版本（后卷往往标注更完整）。
  const map = new Map();
  for (const it of items) {
    const k = it.id || `${it.title}|${it.author}|${it.lines[0]}`;
    map.set(k, it);   // 已存在键只更新值，不改变插入顺序
  }
  return [...map.values()];
}

function collectPool(pool) {
  const items = [];
  if (pool.source) {
    // 直接读 NDJSON 行数据（如 scripts 抓取产物）
    const adapter = adapters[pool.adapter];
    if (!adapter) throw new Error(`未知 adapter: ${pool.adapter}`);
    const p = path.join(ROOT, pool.source);
    if (!fs.existsSync(p)) throw new Error(`数据源不存在：${p}`);
    const rows = fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    for (const base of adapter(rows, pool)) {
      const item = makeItem(base);
      if (item) items.push(item);
    }
    return CONFIG.rules.dedupe ? dedupe(items) : items;
  }
  if (pool.collections) {
    for (const cfg of pool.collections) {
      const adapter = adapters[cfg.adapter];
      if (!adapter) throw new Error(`未知 adapter: ${cfg.adapter}`);
      const raw = readJson(cfg.file);
      for (const base of adapter(raw, cfg)) {
        const item = makeItem(base);
        if (item) items.push(item);
      }
    }
  } else if (pool.glob) {
    const adapter = adapters[pool.adapter];
    const want = pool.authors ? new Set(pool.authors.map(a => toSimplified(a))) : null;
    for (const file of matchGlob(pool.glob)) {
      const raw = readJson(`${pool.glob.split('/')[0]}/${file}`);
      for (const base of adapter(raw, pool)) {
        if (want && !want.has(toSimplified(String(base.author || '').trim()))) continue;
        const item = makeItem(base);
        if (item) items.push(item);
      }
    }
  }
  if (CONFIG.rules.dedupe) return dedupe(items);
  return items;
}

function writePool(pool, items) {
  const relDir = pool.offline ? path.join('offline', pool.key) : pool.key;
  fs.mkdirSync(path.join(OUT_ROOT, relDir), { recursive: true });
  const groups = packPool(items, CONFIG.shardSize || SHARD_SIZE, { perCollection: true });
  // 集子可以声明独立子目录（如国学荟萃的《宋词三百首》放 data/guoxuehuicui/）
  const collectionDirs = {};
  for (const cfg of pool.collections || []) if (cfg.dir) collectionDirs[cfg.collection] = cfg.dir;
  for (const g of groups) {
    const dirs = new Set((g.collections || []).map(c => collectionDirs[c]).filter(Boolean));
    g.dir = dirs.size === 1 ? [...dirs][0] : relDir.replace(/\\/g, '/');
  }
  const writeDirs = new Set(groups.map(g => g.dir));
  for (const d of writeDirs) {
    const dir = path.join(OUT_ROOT, d);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.ndjson')) fs.unlinkSync(path.join(dir, f));
  }
  const shards = [];
  const shardCounts = {};
  for (const g of groups) {
    const body = g.items.map(it => JSON.stringify(it)).join('\n');
    fs.writeFileSync(path.join(OUT_ROOT, g.dir, g.name + '.ndjson'), body + '\n', 'utf8');
    shards.push(`${g.dir}/${g.name}.ndjson`);
    shardCounts[shards[shards.length - 1]] = g.items.length;
  }
  // 清掉上一次登记的、这次不再产出的分片（换目录/换切片时不留孤儿文件）
  try {
    const old = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, 'index.json'), 'utf8'));
    const prev = old.pools?.find(p => p.key === pool.key)?.shards || [];
    for (const s of prev) {
      if (shards.includes(s)) continue;
      const f = path.join(OUT_ROOT, s);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  } catch { /* 首次构建没有旧索引 */ }
  const byCollection = {};
  const bookAuthors = {};
  for (const it of items) {
    byCollection[it.collection] = (byCollection[it.collection] || 0) + 1;
    // 一本书对应一位作者时记下来，设置页可在书名旁淡显（同一本出现多位作者则留空）
    if (!it.collection || !it.author) continue;
    if (bookAuthors[it.collection] === undefined) bookAuthors[it.collection] = it.author;
    else if (bookAuthors[it.collection] !== it.author) bookAuthors[it.collection] = '';
  }
  const hasAuthors = Object.values(bookAuthors).some(Boolean);
  return {
    key: pool.key,
    label: pool.label,
    enabled: pool.enabled,
    count: items.length,
    shards,
    collections: byCollection,
    shardCounts,
    collectionShards: mapCollectionShards(groups, relDir.replace(/\\/g, '/')),    ...(hasAuthors ? { bookAuthors } : {}),
    ...(pool.offline ? { offline: true } : {}),
  };
}

/** 设置页的分组：分组与池解耦，profiles.json 里声明，页面只按这里的顺序与模式渲染 */
function resolveGroups(pools) {
  if (!Array.isArray(CONFIG.groups) || !CONFIG.groups.length) return null;
  const byKey = new Map(pools.map(p => [p.key, p]));
  return CONFIG.groups.map(g => {
    const keys = (g.pools || []).filter(k => byKey.has(k));
    return {
      key: g.key || g.label,
      label: g.label || '',
      mode: g.mode || 'books',
      ...(g.defaultOpen ? { defaultOpen: true } : {}),
      pools: keys,
    };
  }).filter(g => g.mode === 'authors' || g.pools.length);
}

function writeIndex(name, pools, isOffline) {
  const filePath = path.join(OUT_ROOT, name);
  let merged = pools;
  if (onlyPool !== 'all' && fs.existsSync(filePath)) {
    const old = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    merged = [...old.pools.map(p => pools.find(np => np.key === p.key) || p),
      ...pools.filter(np => !old.pools.some(p => p.key === np.key))];
  }
  // 没有任何离线池、也没有旧离线索引时，就不生成空的离线索引
  if (isOffline && !merged.length && !fs.existsSync(filePath)) return null;
  const groups = isOffline ? null : resolveGroups(merged);
  const index = {
    version: 1,
    builtAt: new Date().toISOString(),
    shardSize: CONFIG.shardSize,
    total: merged.reduce((s, p) => s + p.count, 0),
    ...(groups ? { groups } : {}),
    pools: merged,
  };
  fs.writeFileSync(filePath, JSON.stringify(index, null, 2), 'utf8');
  console.log(`${name}：${merged.length} 池，${index.total} 首`);
  return index;
}

function main() {
  const offlinePools = readOfflinePools();
  const allPools = [...CONFIG.pools, ...offlinePools];
  // 只有真正要读 chinese-poetry 源仓的池才依赖 SRC_ROOT（./ 开头或绝对路径的 collections 不依赖）
  const fromRepo = p => !!p.glob
    || (p.collections || []).some(c => !/^\.\.?[\\/]/.test(c.file) && !path.isAbsolute(c.file));
  const needSrc = allPools.filter(p => onlyPool === 'all' ? fromRepo(p) : (p.key === onlyPool && fromRepo(p)));
  if (needSrc.length && !fs.existsSync(SRC_ROOT)) {
    console.error(`数据源不存在：${SRC_ROOT}\n请修改 profiles.json 里的 sources.chinesePoetry`);
    process.exit(1);
  }
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const pools = [];
  const t0 = Date.now();
  for (const pool of allPools) {
    if (onlyPool !== 'all' && pool.key !== onlyPool) continue;
    process.stdout.write(`构建 ${pool.key} (${pool.label}) ... `);
    const items = collectPool(pool);
    const meta = writePool(pool, items);
    pools.push(meta);
    console.log(`${meta.count} 首 / ${meta.shards.length} 片 ; ${JSON.stringify(meta.collections)}`);
  }
  const mainIndex = writeIndex('index.json', pools.filter(p => !p.offline), false);
  const offIndex = writeIndex('index.offline.json', pools.filter(p => p.offline), true);
  console.log(`\n完成，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (mainIndex) console.log(`常规库 ${mainIndex.total} 首${offIndex ? `，离线库 ${offIndex.total} 首` : ''}`);
}

main();
