// 生成 governance/sources-map.json：把「池/集子 → 源目录或源文件 → 构建脚本 → 分片目录」显式化。
// 数据来源：
//   1) extension/data/index.json —— 运行时权威池清单（key/label/集子名/条数）
//   2) profiles.json / profiles.offline.json —— 少数池的显式源文件定义
//   3) scripts/*.mjs —— 路径常量与 KEY 常量反推（抓取/解析/构建脚本）
// 用法：node scripts/build-sources-map.mjs
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const sizeOf = (rel) => {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return 0;
  const st = fs.statSync(abs);
  if (!st.isDirectory()) return st.size;
  let n = 0;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) n += sizeOf(path.join(rel, e.name));
  return n;
};

const index = readJSON('extension/data/index.json');
const profiles = readJSON('profiles.json');
const offlineProfiles = exists('profiles.offline.json') ? readJSON('profiles.offline.json') : { pools: [] };

// ---------- 1. 脚本扫描 ----------
const SRC_RE = /sources\/[A-Za-z0-9_\-]{1,40}(?:\/[A-Za-z0-9_\-]{1,40})*/g;
const DATA_RE = /extension\/data\/[A-Za-z0-9_\-]{1,40}(?:\/[A-Za-z0-9_\-.]{1,40})?/g;
const LOCAL_RE = /scripts\/[A-Za-z0-9_\-]{1,60}\.json/g;
const KEY_RE = /(?:const\s+KEY\s*=\s*|key:\s*)['"]([a-z0-9_]{2,24})['"]/g;

const scriptFiles = fs.readdirSync(path.join(ROOT, 'scripts'))
  .filter((f) => f.endsWith('.mjs') && f !== 'build-sources-map.mjs').sort();

const scripts = [];
for (const f of scriptFiles) {
  const code = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
  const uniq = (a) => [...new Set(a)].sort();
  const srcs = uniq((code.match(SRC_RE) || []).map((s) => s.replace(/\/+$/, '')));
  const outs = uniq((code.match(DATA_RE) || []).map((s) => s.replace(/\/+$/, '')));
  const locals = uniq((code.match(LOCAL_RE) || []));
  const keys = uniq([...code.matchAll(KEY_RE)].map((m) => m[1]));
  if (!srcs.length && !outs.length && !locals.length) continue;
  const header = code.split('\n').slice(0, 6)
    .filter((l) => /^\s*\/\//.test(l))
    .map((l) => l.replace(/^\s*\/\/\s?/, '').trim())
    .filter((l) => l && !/^用法|^Usage/.test(l))
    .slice(0, 2).join(' ');
  scripts.push({
    script: `scripts/${f}`,
    role: /^fetch-/.test(f) ? '抓取' : /^parse-/.test(f) ? '解析' : /^build-/.test(f) ? '构建' : '辅助',
    note: header || null,
    keys,
    sources: srcs.map((s) => ({ path: s, exists: exists(s), bytes: sizeOf(s) })),
    localInputs: locals.map((s) => ({ path: s, exists: exists(s), bytes: sizeOf(s) })),
    outputs: outs,
  });
}

// 脚本正文里出现了哪些池 key（用于关联，不只靠 KEY 常量）
const codeByScript = new Map(scripts.map((s) => [s.script, fs.readFileSync(path.join(ROOT, s.script), 'utf8')]));

// ---------- 2. 池 → 源 ----------
const profileCollections = new Map(); // key -> collections[]
for (const p of profiles.pools || []) {
  if (!p.collections || !p.collections.length) continue;
  profileCollections.set(p.key, p.collections);
}
for (const p of offlineProfiles.pools || []) {
  if (p.collections && p.collections.length) profileCollections.set(p.key, p.collections);
}

const dataDirs = new Set(fs.readdirSync(path.join(ROOT, 'extension/data'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name));

const pools = index.pools.map((p) => {
  const dir = dataDirs.has(p.key) ? `extension/data/${p.key}` : null;

  // 关联脚本（强）：KEY 常量命中，或正文出现带引号的池 key，或输出路径命中分片目录
  const strong = scripts.filter((s) => {
    if (s.keys.includes(p.key)) return true;
    if (dir && s.outputs.some((o) => o === dir || o.startsWith(dir + '/'))) return true;
    return new RegExp(`['"]${p.key}['"]`).test(codeByScript.get(s.script) || '');
  });
  // 关联脚本（弱）：正文出现集子名（用于只在正文里写集名、路径靠常量拼的脚本）
  const names = Object.keys(p.collections || {}).filter((n) => n && n.length >= 2);
  const weak = names.length && !strong.length
    ? scripts.filter((s) => names.some((n) => (codeByScript.get(s.script) || '').includes(n)))
    : [];
  const linked = strong.length ? strong : weak;

  // 源清单：profiles.json 显式定义优先；否则汇总脚本里的 sources/ 与 scripts/*.json 中间件
  const declared = profileCollections.get(p.key) || [];
  const sources = declared.map((c) => {
    const rel = c.file ? path.posix.normalize(c.file.replace(/^\.\//, '')) : null;
    return {
      origin: 'profiles.json',
      collection: c.collection || null,
      path: rel,
      exists: rel ? exists(rel) : null,
      adapter: c.adapter || null,
    };
  });
  const extra = [];
  const seen = new Set(sources.map((s) => s.path));
  for (const s of linked) {
    for (const x of s.sources) {
      if (seen.has(x.path)) continue;
      seen.add(x.path);
      extra.push({ origin: 'script', collection: null, path: x.path, exists: x.exists, script: s.script });
    }
    for (const x of s.localInputs) {
      if (seen.has(x.path)) continue;
      seen.add(x.path);
      extra.push({ origin: 'script-intermediate', collection: null, path: x.path, exists: x.exists, script: s.script });
    }
  }

  const linkedByKey = scripts.filter((s) => s.script.includes(p.key));
  const primary = linkedByKey[0] || linked[0] || (profileCollections.has(p.key) ? scripts.find((s) => s.script === 'scripts/build.mjs') : null);

  return {
    key: p.key,
    label: p.label || null,
    enabled: p.enabled !== false,
    count: p.count ?? null,
    collections: p.collections || {},
    shards: (p.shards || []).length,
    dataDir: dir,
    primaryScript: primary ? primary.script : null,
    note: primary && primary.note ? primary.note : null,
    sourceDeclared: declared.length > 0,
    sources: [...sources, ...extra],
    scripts: linked.map((s) => s.script),
    linkStrength: strong.length ? 'strong' : weak.length ? 'weak' : 'none',
    mappingStatus: declared.length ? 'declared' : strong.length ? 'inferred' : weak.length ? 'weak' : 'unknown',
  };
});

// ---------- 3. sources/ 目录总览 ----------
const srcRoot = path.join(ROOT, 'sources');
const sourceDirs = fs.existsSync(srcRoot)
  ? fs.readdirSync(srcRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().map((d) => {
      const rel = `sources/${d}`;
      const usedByScripts = scripts.filter((s) => s.sources.some((x) => x.path === rel || x.path.startsWith(rel + '/'))).map((s) => s.script);
      const usedByPools = pools.filter((p) => p.sources.some((x) => x.path === rel || (x.path || '').startsWith(rel + '/'))).map((p) => p.key);
      return {
        dir: rel,
        bytes: sizeOf(rel),
        topEntries: fs.readdirSync(path.join(ROOT, rel)).slice(0, 20),
        scripts: [...new Set(usedByScripts)].sort(),
        pools: [...new Set(usedByPools)].sort(),
        status: usedByScripts.length ? 'referenced' : 'orphan',
      };
    }) : [];

const out = {
  generatedAt: new Date().toISOString(),
  note: '自动生成，勿手改。池清单取自 extension/data/index.json；源文件优先取 profiles.json 的 collections[].file，其余由 scripts/*.mjs 的路径常量与 KEY 常量反推，标 inferred 的需要人工复核。',
  totals: {
    pools: pools.length,
    poolsDeclared: pools.filter((p) => p.mappingStatus === 'declared').length,
    poolsInferred: pools.filter((p) => p.mappingStatus === 'inferred').length,
    poolsUnknown: pools.filter((p) => p.mappingStatus === 'unknown').length,
    scripts: scripts.length,
    sourceDirs: sourceDirs.length,
    orphanSourceDirs: sourceDirs.filter((s) => s.status === 'orphan').length,
  },
  externalSources: profiles.sources || {},
  pools,
  scripts,
  sourceDirs,
};

fs.mkdirSync(path.join(ROOT, 'governance'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'governance/sources-map.json'), JSON.stringify(out, null, 2) + '\n');

// ---------- 3.5 人读版 ----------
const rows = pools.map((p) => {
  const names = Object.keys(p.collections || {}).join('、') || p.label || '';
  const src = p.sources.filter((s) => s.origin !== 'script-intermediate').map((s) => '`' + s.path + '`').join('<br>') || '—';
  const inter = p.sources.filter((s) => s.origin === 'script-intermediate').map((s) => '`' + s.path + '`').join('<br>');
  return `| ${p.key} | ${names} | ${p.count ?? '—'} | ${src}${inter ? '<br>' + inter : ''} | ${p.primaryScript ? '`' + p.primaryScript + '`' : '—'} | ${p.mappingStatus} |`;
});
const orphan = sourceDirs.filter((s) => s.status === 'orphan');
const md = `# 源数据映射（自动生成）

> 由 \`scripts/build-sources-map.mjs\` 生成于 ${out.generatedAt}，请勿手改。
> 池清单取自 \`extension/data/index.json\`；源文件优先取 \`profiles.json\` 的 \`collections[].file\`，其余由 \`scripts/*.mjs\` 的路径常量与 KEY 常量反推。
> 状态说明：\`declared\` 有显式源文件定义；\`inferred\` 由脚本常量反推可信；\`weak\` 仅按集子名匹配，需人工复核。

| 池 key | 集子 | 条数 | 源目录/源文件 | 主构建脚本 | 状态 |
|---|---|---|---|---|---|
${rows.join('\n')}

## sources/ 目录

| 目录 | 体积 | 引用脚本数 | 关联池 | 状态 |
|---|---|---|---|---|
${sourceDirs.map((s) => `| \`${s.dir}\` | ${(s.bytes / 1048576).toFixed(1)}MB | ${s.scripts.length} | ${s.pools.join('、') || '—'} | ${s.status} |`).join('\n')}

${orphan.length ? `## 无脚本引用\n\n${orphan.map((s) => `- \`${s.dir}\`（${(s.bytes / 1048576).toFixed(1)}MB）`).join('\n')}\n` : ''}
`;
fs.writeFileSync(path.join(ROOT, 'governance/SOURCES.md'), md);

// ---------- 4. 摘要 ----------
const t = out.totals;
console.log(`池 ${t.pools}（declared ${t.poolsDeclared} / inferred ${t.poolsInferred} / unknown ${t.poolsUnknown}）`);
console.log(`脚本 ${t.scripts}；sources/ 目录 ${t.sourceDirs}（孤立 ${t.orphanSourceDirs}）`);
console.log('\n未定位到构建脚本的池：' + (pools.filter((p) => p.mappingStatus === 'unknown').map((p) => p.key).join(', ') || '（无）'));
console.log('孤立源目录：' + (sourceDirs.filter((s) => s.status === 'orphan').map((s) => s.dir).join(', ') || '（无）'));
console.log('输出：governance/sources-map.json');
