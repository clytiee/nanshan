// 用 mock chrome.storage 验证 sync-store 的编解码、合并、补全、增量 outbox、降级
// 用法：node scripts/test-sync-store.mjs

const store = { local: {}, sync: {} };
const mkArea = area => ({
  get(keys, cb) {
    const out = {};
    const list = keys == null ? Object.keys(store[area]) : (typeof keys === 'string' ? [keys] : (Array.isArray(keys) ? keys : Object.keys(keys)));
    for (const k of list) if (k in store[area]) out[k] = store[area][k];
    cb(out);
  },
  set(obj, cb) { Object.assign(store[area], obj); if (typeof cb === 'function') cb(); },
  remove(keys, cb) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[area][k]; if (typeof cb === 'function') cb(); },
});
globalThis.chrome = { storage: { local: mkArea('local'), sync: mkArea('sync') } };
globalThis.btoa = s => Buffer.from(s, 'binary').toString('base64');
globalThis.atob = s => Buffer.from(s, 'base64').toString('binary');

const S = await import('../extension/shared/sync-store.js');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}
const outboxKeys = () => Object.keys(store.sync).filter(k => k.startsWith('sync_out_'));

// ---- 编解码往返 ----
console.log('\n[1] 编解码往返');
const src = Array.from({ length: 5000 }, (_, i) => ({
  id: i.toString(16).padStart(10, '0'),
  ts: 1733000000000 - i * 60000,
}));
const packed = S.packIds(src);
ok(packed.length === 5000 * 9, `5000 条打包成 ${packed.length} 字节`);
const unpacked = S.unpackIds(packed);
ok(unpacked.length === 5000, '解出 5000 条');
ok(unpacked[0].id === src[0].id && unpacked[0].ts === src[0].ts, '首条 id/ts 一致');
ok(unpacked[4999].id === src[4999].id, '末条 id 一致');
const b64 = Buffer.from(packed).toString('base64');
ok(b64.length < 60 * 1024, `base64 后 ${(b64.length / 1024).toFixed(1)}KB < 60KB`);

// ---- 容错 ----
console.log('\n[2] 容错');
ok(S.unpackIds(new Uint8Array(5)).length === 0, '长度不足返回空');
ok(S.unpackIds(new Uint8Array(18)).length === 0, 'ts=0 的坏数据被过滤');
ok(S.mergeByIds(null, null).length === 0, 'merge 空输入不抛错');

// ---- 合并 ----
console.log('\n[3] 合并');
const a = [{ id: 'aaaaaaaaaa', ts: 100 }, { id: 'bbbbbbbbbb', ts: 200 }];
const b = [{ id: 'aaaaaaaaaa', ts: 300 }, { id: 'cccccccccc', ts: 150 }];
const merged = S.mergeByIds(a, b);
ok(merged.length === 3, '去重后 3 条');
ok(merged[0].id === 'aaaaaaaaaa' && merged[0].ts === 300, '同 id 取较新 ts');
ok(merged[0].ts >= merged[1].ts && merged[1].ts >= merged[2].ts, '按 ts 降序');

// ---- 增量 outbox 双向链路 ----
console.log('\n[4] 增量 outbox 双向链路');
store.local = { __device_id__: 'deviceAAA' };
store.sync = {};
const poems = {
  'aaaaaaaaaa': { id: 'aaaaaaaaaa', title: '静夜思', lines: ['床前明月光'] },
  'bbbbbbbbbb': { id: 'bbbbbbbbbb', title: '登幽州台歌', lines: ['前不见古人'] },
  'cccccccccc': { id: 'cccccccccc', title: '春晓', lines: ['春眠不觉晓'] },
};
// A 写两条
await S.saveFull('history', [
  { ...poems['aaaaaaaaaa'], ts: 1000 },
  { ...poems['bbbbbbbbbb'], ts: 2000 },
], [{ id: 'aaaaaaaaaa', ts: 1000 }, { id: 'bbbbbbbbbb', ts: 2000 }]);
await S.flushSync();
ok(outboxKeys().length === 1 && outboxKeys()[0].includes('deviceAAA'), 'A 的 outbox 写入 1 个 key');

// 切到 B：清空 local，换设备 ID
store.local = { __device_id__: 'deviceBBB' };
const pulledB = await S.pullIds('history');
ok(pulledB.enabled === true, 'sync 可用');
ok(pulledB.ids.length === 2, 'B 拉到 2 个 id');
ok(pulledB.missing.length === 2, 'B 本地缺失 2 条');
const refilled = await S.fillMissing('history', pulledB.missing, async id => poems[id]);
ok(refilled.length === 2 && refilled[0].title, 'B 补齐后含正文');
await S.consumeIds(pulledB.outboxes, pulledB.missing);
ok(outboxKeys().length === 0, 'B 消费后 A 的 outbox 清空');

// B 再加一首
await S.saveFull('history', [{ ...poems['cccccccccc'], ts: 3000 }, ...refilled], [{ id: 'cccccccccc', ts: 3000 }]);
await S.flushSync();
ok(outboxKeys().length === 1 && outboxKeys()[0].includes('deviceBBB'), 'B 的 outbox 写入 1 个 key');

// 切回 A 再拉（恢复 A 原有的两条历史）
store.local = {
  __device_id__: 'deviceAAA',
  history: [
    { ...poems['aaaaaaaaaa'], ts: 1000 },
    { ...poems['bbbbbbbbbb'], ts: 2000 },
  ],
};
const pulledA = await S.pullIds('history');
ok(pulledA.ids.length === 3, `A 再拉到 ${pulledA.ids.length} 个 id`);
ok(pulledA.missing.includes('cccccccccc'), 'A 缺 B 新增的那首');
const refilledA = await S.fillMissing('history', pulledA.missing, async id => poems[id]);
await S.consumeIds(pulledA.outboxes, pulledA.missing);
ok(refilledA.length === 3, 'A 补齐后 3 条都在');
ok(outboxKeys().length === 0, 'A 消费后 B 的 outbox 清空');

// ---- 容量 ----
console.log('\n[5] 容量');
store.local = { __device_id__: 'deviceCCC' };
store.sync = {};
await S.saveFull('history', src, src);
await S.flushSync();
const box = Object.values(store.sync).find(v => typeof v === 'string' && v.length > 1000);
ok(box && box.length < 60 * 1024, `outbox 5000 条 ${box ? (box.length / 1024).toFixed(1) : '?'}KB < 60KB`);

// ---- 降级 ----
console.log('\n[6] 降级');
globalThis.chrome.storage.sync = {
  set() { throw new Error('sync disabled'); },
  get(k, cb) { cb(k == null ? {} : {}); },
  remove() { throw new Error('sync disabled'); },
};
try {
  await S.saveFull('history', [{ id: 'aaaaaaaaaa', ts: 1 }], [{ id: 'aaaaaaaaaa', ts: 1 }]);
  ok(true, 'sync 不可用时 saveFull 不抛错');
} catch (e) {
  ok(false, 'sync 不可用时 saveFull 抛错: ' + e.message);
}

console.log(`\n=== ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
