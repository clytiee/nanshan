/**
 * 跨设备同步的精简层。
 *
 * 设计：
 * - 完整数据（正文/集子/注释）存 chrome.storage.local，历史页直接渲染，不卡。
 *   local 有 unlimitedStorage 权限，历史不再设上限。
 * - sync 只当「增量管道」：每台设备把新增的 ID+ts 推到自己的 outbox，
 *   对方上线时拉取、从本地诗库补全、再把消费掉的 ID 从 outbox 删掉。
 *   这样 100KB 是流转的管道，不是固定仓库——本地历史可以无限攒。
 * - outbox 上限 5000 条（base64 后 58KB）。对方离线太久时，更早的增量会被
 *   滚动覆盖，属于「尽力同步最近一段」的取舍。
 * - 未登录浏览器账号时自动退回 local，行为与改造前一致。
 */

const KEY_FAV = 'sync_fav_ids';
const KEY_SETTINGS = 'settings';
const KEY_DEVICE = '__device_id__';
const OUTBOX_PREFIX = 'sync_out_';
const OUTBOX_LIMIT = 5000;
const SYNC_DELAY = 3000;

/* ---------- 存储区域探测与通用读写 ---------- */

let syncOK = null;

const getLocal = keys => new Promise(r => chrome.storage.local.get(keys, r));
const setLocal = obj => new Promise(r => chrome.storage.local.set(obj, r));
const getSync = keys => new Promise(r => chrome.storage.sync.get(keys, r));
const setSync = obj => new Promise(r => chrome.storage.sync.set(obj, r));
const removeSync = keys => new Promise(r => chrome.storage.sync.remove(keys, r));

export function isSyncAvailable() {
  return syncOK === true;
}

async function probeSync() {
  if (syncOK !== null) return syncOK;
  try {
    const probeKey = '__sync_probe__';
    await setSync({ [probeKey]: Date.now() });
    await getSync([probeKey]);
    await removeSync([probeKey]);
    syncOK = true;
  } catch (e) {
    syncOK = false;
  }
  return syncOK;
}

/* ---------- 设备标识 ---------- */

/** 每台设备一个稳定 ID，存 local。用来区分「我的 outbox」和「对方的 outbox」。 */
async function getDeviceId() {
  const d = await getLocal([KEY_DEVICE]);
  if (d[KEY_DEVICE]) return d[KEY_DEVICE];
  const id = Math.random().toString(16).slice(2, 10) || '00000001';
  await setLocal({ [KEY_DEVICE]: id });
  return id;
}

const outboxKey = (device, kind) => `${OUTBOX_PREFIX}${device}_${kind}`;

/* ---------- ID + ts 编解码（浏览器环境，不用 Buffer） ---------- */

const bytesToB64 = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
const b64ToBytes = b64 => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

/** [{id, ts}] → Uint8Array。id 10 位 hex → 5 字节，ts 秒级 unix → 4 字节小端。 */
export function packIds(list) {
  const out = new Uint8Array(list.length * 9);
  const dv = new DataView(out.buffer);
  list.forEach((it, i) => {
    const id = String(it.id || '').replace(/[^0-9a-f]/gi, '').slice(0, 10).padEnd(10, '0');
    for (let j = 0; j < 5; j++) out[i * 9 + j] = parseInt(id.slice(j * 2, j * 2 + 2), 16) || 0;
    dv.setUint32(i * 9 + 5, Math.floor((Number(it.ts) || 0) / 1000), true);
  });
  return out;
}

/** Uint8Array → [{id, ts(ms)}]。坏数据跳过，不抛错。 */
export function unpackIds(bytes) {
  if (!bytes || bytes.length < 9 || bytes.length % 9 !== 0) return [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let i = 0; i < bytes.length; i += 9) {
    try {
      let id = '';
      for (let j = 0; j < 5; j++) id += bytes[i + j].toString(16).padStart(2, '0');
      const ts = dv.getUint32(i + 5, true) * 1000;
      if (/^[0-9a-f]{10}$/.test(id) && ts > 0) out.push({ id, ts });
    } catch (e) { /* 跳过坏块 */ }
  }
  return out;
}

/* ---------- 合并 ---------- */

/** 按 id 合并两组 {id, ts}，同 id 取较新的 ts。返回按 ts 降序的数组。 */
export function mergeByIds(localList, syncList) {
  const map = new Map();
  for (const it of [...(localList || []), ...(syncList || [])]) {
    if (!it || !it.id) continue;
    const ts = Number(it.ts) || 0;
    const prev = map.get(it.id);
    if (!prev || ts > prev.ts) map.set(it.id, { id: it.id, ts });
  }
  return [...map.values()].sort((a, b) => b.ts - a.ts);
}

export function slimIds(items) {
  return (items || []).map(it => ({ id: it.id, ts: it.ts || 0 })).filter(x => x.id);
}

/* ---------- outbox ---------- */

/** 把新增 ID 追加到自己的 outbox（保留最近 OUTBOX_LIMIT 条）。 */
async function appendOutbox(kind, newIds) {
  const device = await getDeviceId();
  const key = outboxKey(device, kind);
  const data = await getSync([key]);
  const existing = data[key] ? unpackIds(b64ToBytes(data[key])) : [];
  const merged = mergeByIds(existing, slimIds(newIds)).slice(0, OUTBOX_LIMIT);
  await setSync({ [key]: bytesToB64(packIds(merged)) });
}

/** 从对方所有 outbox 拉取精简 ID 列表，与本地完整列表合并。 */
export async function pullIds(kind) {
  if (!(await probeSync())) return { ids: [], missing: [], outboxes: [], enabled: false };
  try {
    const me = await getDeviceId();
    const all = await getSync(null);
    const suffix = `_${kind}`;
    const outboxes = Object.entries(all)
      .filter(([k, v]) => k.startsWith(OUTBOX_PREFIX) && k.endsWith(suffix) &&
        k !== outboxKey(me, kind) && typeof v === 'string')
      .map(([k, b64]) => ({ key: k, b64 }));

    let syn = [];
    for (const ob of outboxes) {
      try { syn.push(...unpackIds(b64ToBytes(ob.b64))); } catch (e) { /* 坏块跳过 */ }
    }
    const full = await readFull(kind);
    const have = new Set((full || []).map(x => x.id));
    const ids = mergeByIds(slimIds(full), syn);
    const missing = ids.filter(x => !have.has(x.id)).map(x => x.id);
    return { ids, missing, outboxes, enabled: true };
  } catch (e) {
    return { ids: [], missing: [], outboxes: [], enabled: false };
  }
}

/** 把已消费的 ID 从对方 outbox 里删掉；剩下的留着给下次。 */
export async function consumeIds(outboxes, consumedIds) {
  if (!outboxes || !outboxes.length) return;
  const consumed = new Set((consumedIds || []).map(x => typeof x === 'string' ? x : x && x.id));
  for (const ob of outboxes) {
    try {
      const rest = unpackIds(b64ToBytes(ob.b64)).filter(x => !consumed.has(x.id));
      if (rest.length) await setSync({ [ob.key]: bytesToB64(packIds(rest)) });
      else await removeSync([ob.key]);
    } catch (e) {
      await removeSync([ob.key]).catch(() => {});
    }
  }
}

/* ---------- 写入防抖 ---------- */

// 历史写入频繁，sync 写入延迟 3 秒合并，避免撞 Chrome 的每分钟限流。
const pendingOutbox = new Map();
const outboxTimers = new Map();
const pendingFav = { list: null, timer: null };

function scheduleOutbox(kind, newIds) {
  if (!pendingOutbox.has(kind)) pendingOutbox.set(kind, new Map());
  const m = pendingOutbox.get(kind);
  for (const it of slimIds(newIds)) m.set(it.id, it);
  if (outboxTimers.has(kind)) clearTimeout(outboxTimers.get(kind));
  outboxTimers.set(kind, setTimeout(async () => {
    outboxTimers.delete(kind);
    const items = [...(pendingOutbox.get(kind)?.values() || [])];
    pendingOutbox.delete(kind);
    if (!items.length || !(await probeSync())) return;
    try { await appendOutbox(kind, items); } catch (e) { /* 限流时下次再试 */ }
  }, SYNC_DELAY));
}

function scheduleFav(list) {
  pendingFav.list = list;
  if (pendingFav.timer) clearTimeout(pendingFav.timer);
  pendingFav.timer = setTimeout(async () => {
    pendingFav.timer = null;
    const value = pendingFav.list;
    pendingFav.list = null;
    if (!value || !(await probeSync())) return;
    try { await setSync({ [KEY_FAV]: bytesToB64(packIds(slimIds(value))) }); } catch (e) { /* 降级 */ }
  }, SYNC_DELAY);
}

/** 立即把待写的 sync 数据刷出去（页面隐藏时保底，也供测试用）。 */
export async function flushSync() {
  for (const [kind, timer] of outboxTimers) clearTimeout(timer);
  outboxTimers.clear();
  if (pendingFav.timer) clearTimeout(pendingFav.timer);
  pendingFav.timer = null;
  if (!(await probeSync())) return;
  for (const [kind, m] of pendingOutbox) {
    const items = [...m.values()];
    pendingOutbox.delete(kind);
    if (!items.length) continue;
    try { await appendOutbox(kind, items); } catch (e) { /* 降级 */ }
  }
  if (pendingFav.list) {
    const list = pendingFav.list;
    pendingFav.list = null;
    try { await setSync({ [KEY_FAV]: bytesToB64(packIds(slimIds(list))) }); } catch (e) { /* 降级 */ }
  }
}

/* ---------- 对外接口 ---------- */

/** 写本地完整数据；history 把新增 ID 推 outbox，favorites 写全量精简快照。 */
export async function saveFull(kind, fullList, newIds) {
  await setLocal({ [kind]: fullList });
  if (kind === 'history') {
    if (newIds && newIds.length) scheduleOutbox('history', newIds);
  } else if (kind === 'favorites') {
    scheduleFav(fullList);
  }
}

export async function readFull(kind) {
  const d = await getLocal([kind]);
  return d[kind] || [];
}

/** 设置写两处：sync 优先（跨设备），local 也留一份给降级用。 */
export async function saveSettingsBoth(settings) {
  await setLocal({ [KEY_SETTINGS]: settings });
  if (!(await probeSync())) return;
  try { await setSync({ [KEY_SETTINGS]: settings }); } catch (e) { /* 降级 */ }
}

export async function readSettingsBoth() {
  const [loc, syn] = await Promise.all([
    getLocal([KEY_SETTINGS]).then(d => d[KEY_SETTINGS] || null),
    probeSync().then(ok => ok ? getSync([KEY_SETTINGS]).then(d => d[KEY_SETTINGS] || null) : null).catch(() => null),
  ]);
  return syn || loc;
}

/** 用反查到的完整条目补齐本地数据。 */
export async function fillMissing(kind, ids, findOne) {
  if (!ids || !ids.length) return readFull(kind);
  const full = await readFull(kind);
  const have = new Set(full.map(x => x.id));
  const adds = [];
  for (const id of ids) {
    if (have.has(id)) continue;
    try {
      const item = await findOne(id);
      if (item) {
        adds.push({ ...item, ts: item.ts || Date.now() });
        have.add(id);
      }
    } catch (e) { /* 单条失败不影响其它 */ }
  }
  if (!adds.length) return full;
  const next = [...adds, ...full].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  await setLocal({ [kind]: next });
  return next;
}

/** 清空某项同步数据（设置页「清除历史」时用）。 */
export async function clearSyncIds(kind) {
  if (!(await probeSync())) return;
  try {
    const device = await getDeviceId();
    await removeSync([outboxKey(device, kind)]);
  } catch (e) { /* 降级 */ }
}

/** 供 onChanged 监听：判断这次变化是否是我们关心的 sync key。 */
export function isSyncKeyChange(area, changes) {
  if (area !== 'sync' || !changes) return false;
  return !!(changes[KEY_SETTINGS] || changes[KEY_FAV] ||
    Object.keys(changes).some(k => k.startsWith(OUTBOX_PREFIX)));
}
