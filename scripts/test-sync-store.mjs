/**
 * 跨设备同步单元测试。
 * 重点：mock 模拟 chrome.storage.sync 的真实配额（单字段 8192B、总量 102400B），
 * 上次就是因为 mock 没模拟配额，漏掉了「单 key 塞 60KB」的致命 bug。
 */
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok', name); } else { fail++; console.log('  FAIL', name); } };

const store = { local: {}, sync: {} };
let lastError = null;

const mkArea = area => ({
  get(k, cb) {
    const out = {};
    const list = k == null ? Object.keys(store[area]) : (typeof k === 'string' ? [k] : k);
    for (const x of list) if (x in store[area]) out[x] = store[area][x];
    cb(out);
  },
  set(obj, cb) {
    if (area === 'sync') {
      for (const [k, v] of Object.entries(obj)) {
        const size = JSON.stringify(v).length + k.length;
        if (size > 8192) { lastError = `QUOTA_BYTES_PER_ITEM ${k} = ${size}`; cb(); return; }
      }
      let total = 0;
      for (const [k, v] of Object.entries({ ...store.sync, ...obj })) total += JSON.stringify(v).length + k.length;
      if (total > 102400) { lastError = `QUOTA_BYTES total = ${total}`; cb(); return; }
    }
    Object.assign(store[area], obj);
    cb();
  },
  remove(k, cb) {
    for (const x of (Array.isArray(k) ? k : [k])) delete store[area][x];
    cb();
  },
});

globalThis.chrome = {
  storage: { local: mkArea('local'), sync: mkArea('sync') },
  runtime: {
    get lastError() { const e = lastError; lastError = null; return e; },
  },
};
globalThis.btoa = s => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = s => Buffer.from(s, 'base64').toString('binary');

const S = await import('../extension/shared/sync-store.js');

console.log('\n== 编解码 ==');
const hex = n => n.toString(16).padStart(10, '0');
const packed = S.packIds([{ id: hex(0xabcdef), ts: 1700000000000 }]);
ok(packed.length === 9, '9 字节/条');
const unpacked = S.unpackIds(packed);
ok(unpacked.length === 1 && unpacked[0].id === hex(0xabcdef), 'id 往返');
ok(Math.abs(unpacked[0].ts - 1700000000000) < 1000, 'ts 秒级往返');
ok(S.unpackIds(new Uint8Array(7)).length === 0, '坏长度容错');
ok(S.unpackIds(new Uint8Array(18)).length === 0, '全零字节（ts=0）视为坏数据过滤');

console.log('\n== 合并 ==');
const merged = S.mergeByIds([{ id: 'aa', ts: 100 }, { id: 'bb', ts: 300 }], [{ id: 'aa', ts: 200 }]);
ok(merged.find(x => x.id === 'aa').ts === 200, '同 id 取较新');
ok(merged[0].id === 'bb', '按 ts 降序');
ok(S.slimIds([{ id: 'x', ts: 5 }, { ts: 9 }]).length === 1, '无 id 条目被过滤');

console.log('\n== 分块与配额（核心修复） ==');
store.local = { __device_id__: 'aaaaaaaa' };
store.sync = {};
const big = Array.from({ length: 2000 }, (_, i) => ({ id: hex(i + 1), ts: 1733000000000 - i * 1000 }));
const seeded = await S.seedOutbox('history', big);
ok(seeded.enabled && seeded.count === 2000, '2000 条种子写入成功');
ok(seeded.chunks === 4, '分成 4 块（600/块）');
const chunkKeys = Object.keys(store.sync).filter(k => k.startsWith('sync_out_'));
ok(chunkKeys.length === 4, 'sync 里恰好 4 个 outbox key');
const maxSize = Math.max(...chunkKeys.map(k => JSON.stringify(store.sync[k]).length + k.length));
ok(maxSize < 8192, `单字段最大 ${maxSize}B < 8192B（旧版会超）`);
const totalSize = Object.entries(store.sync).reduce((s, [k, v]) => s + JSON.stringify(v).length + k.length, 0);
ok(totalSize < 102400, `总量 ${totalSize}B < 102400B`);

console.log('\n== 拉取与消费 ==');
store.local = { __device_id__: 'bbbbbbbb' };
const pulled = await S.pullIds('history');
ok(pulled.enabled, 'sync 可用');
ok(pulled.ids.length === 2000, 'B 拉到 2000 条');
ok(pulled.missing.length === 2000, 'B 本地全缺');
ok(pulled.outboxes.length === 4, 'outboxes 含 4 块');
await S.consumeIds(pulled.outboxes, pulled.missing.slice(0, 25));
const afterConsume = await S.pullIds('history');
ok(afterConsume.missing.length === 1975, '消费 25 条后剩 1975');
ok(!Object.keys(store.sync).some(k => JSON.stringify(store.sync[k]).length + k.length > 8192), '消费后重写仍不超限');

console.log('\n== 降级 ==');
store.sync = {};
lastError = 'not signed in';
const off = await S.pullIds('history');
ok(off.enabled === false, 'sync 不可用时优雅降级');

console.log('\n== 种子迁移场景 ==');
store.sync = {};
lastError = null;
store.local = { __device_id__: 'cccccccc', history: big.slice(0, 10) };
const r2 = await S.seedOutbox('history', store.local.history);
ok(r2.enabled && r2.count === 10, '小历史种子成功');
ok(Object.keys(store.sync).every(k => JSON.stringify(store.sync[k]).length + k.length < 8192), '每块都合规');

console.log('\n== 一次性自动种子 ==');
store.sync = {};
store.local = { history: big.slice(0, 5) };
const auto1 = await S.seedHistoryOnce();
ok(auto1.enabled && auto1.count === 5, '首次自动种子推送历史');
ok(Object.keys(store.sync).some(k => k.startsWith('sync_out_')), 'outbox 已写入');
store.sync = {};
const auto2 = await S.seedHistoryOnce();
ok(auto2.skipped === true, '第二次自动种子跳过（不会重推刷屏）');
ok(Object.keys(store.sync).length === 0, '跳过后 sync 保持干净');

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
