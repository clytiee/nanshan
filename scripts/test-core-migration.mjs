/**
 * 精选集老开关迁移测试。
 * 场景：老设置 pools.core=false（整池关），新界面改用 poolItems.core[书名] 逐本控制。
 * 迁移要把 7 本全关、pools.core 置回 true，且幂等、不覆盖用户后来的手动改动。
 */
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok', name); } else { fail++; console.log('  FAIL', name); } };

const store = { local: {}, sync: {} };
const mkArea = area => ({
  get(k, cb) {
    const out = {};
    const list = k == null ? Object.keys(store[area]) : (typeof k === 'string' ? [k] : k);
    for (const x of list) if (x in store[area]) out[x] = store[area][x];
    cb(out);
  },
  set(obj, cb) { Object.assign(store[area], obj); if (typeof cb === 'function') cb(); },
  remove(k, cb) { for (const x of (Array.isArray(k) ? k : [k])) delete store[area][x]; if (typeof cb === 'function') cb(); },
});
globalThis.chrome = { storage: { local: mkArea('local'), sync: mkArea('sync') }, runtime: { lastError: null } };
globalThis.btoa = s => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = s => Buffer.from(s, 'base64').toString('binary');

const ST = await import('../extension/shared/store.js');
const { getSettings, applyRemoteSettings } = ST;
const BOOKS = ['唐诗三百首', '宋词三百首', '千家诗', '诗经', '楚辞', '水墨唐诗', '绝妙好词'];
// sync 优先，设置测试时 local + sync 都要清
const clear = () => { store.local = {}; store.sync = {}; };

console.log('\n== 老开关关闭 → 迁移 ==');
clear();
store.local.settings = { pools: { core: false, tang: true } };
let s = await getSettings();
ok(s.pools.core === true, 'pools.core 置回 true');
ok(Object.keys(s.poolItems.core).length === 7, '7 本书都写入新开关');
ok(BOOKS.every(b => s.poolItems.core[b] === false), '7 本书全部关闭');
ok(store.local.settings.poolItems.core !== undefined, '迁移结果写回本地');
ok(store.sync.settings && store.sync.settings.poolItems.core !== undefined, '迁移结果写回 sync');

console.log('\n== 幂等 ==');
s = await getSettings();
ok(Object.keys(s.poolItems.core).length === 7, '再读一次不重复迁移');
store.local.settings.poolItems.core['诗经'] = true; // 模拟用户手动改
s = await getSettings();
ok(s.poolItems.core['诗经'] === true, '用户手动打开的书不被重置');

console.log('\n== 老开关开着 → 不动 ==');
clear();
store.local.settings = { pools: { core: true } };
s = await getSettings();
ok(s.poolItems.core === undefined, '没关过精选集就不写新开关');

console.log('\n== 新开关已初始化 → 不动 ==');
clear();
store.local.settings = { pools: { core: false }, poolItems: { core: { 诗经: true } } };
s = await getSettings();
ok(s.pools.core === false, '新开关已存在时保留老开关原值');
ok(s.poolItems.core['诗经'] === true, '已初始化的新开关原样保留');

console.log('\n== 云端旧设置覆盖 → 也迁移 ==');
clear();
await applyRemoteSettings({ pools: { core: false }, orient: 'v' });
s = await getSettings();
ok(s.pools.core === true, '云端旧设置进来时同样迁移');
ok(BOOKS.every(b => s.poolItems.core[b] === false), '云端迁移后 7 本全关');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
