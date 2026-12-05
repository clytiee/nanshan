export const DEFAULT_SETTINGS = {
  // 池内子项开关（如「诗集」里每本书是否参与随机）：{ [池key]: { [书名]: false } }
  poolItems: {},
  pools: {
    selected: true,        // 精选集
    core: false,           // 旧 chinese-poetry 底本，默认不参与随机
    tang: false,
    songci: false,
    su_shi: true,
    ouyang_xiu: true,
    xin_qiji: true,
    yan_jidao: true,
    wu_wenying: true,
    // 23 位单独成池的名家（每人一池，可在设置里逐个关掉）
    li_qing_zhao: true,
    liu_yong: true,
    fan_zhong_yan: true,
    yan_shu: true,
    jiang_kui: true,
    zhou_bang_yan: true,
    yue_fei: true,
    wen_tian_xiang: true,
    jiang_jie: true,
    li_yu: true,
    wang_wei: true,
    wen_ting_yun: true,
    cen_shen: true,
    gao_shi: true,
    wei_zhuang: true,
    xue_tao: true,
    feng_yan_si: true,
    li_jing: true,
    tao_yuan_ming: true,
    cao_cao: true,
    cao_pi: true,
    cao_zhi: true,
    xie_dao_yun: true,
    zhang_ke_jiu: true,
  },
  orient: 'v',          // 'h' 横排 | 'v' 竖排
  style: 'paper',       // 'paper' 宣纸 | 'minimal' 极简
  texture: 'grain',     // 纸面纹理：'grain' 颗粒 | 'fiber' 纤维 | 'gold' 洒金笺 | 'lianshi' 连史纸
  vignette: true,       // 纸面四周暗角（仅宣纸风格）
  darkMode: 'auto',     // 'auto' 跟随系统 | 'light' | 'dark'
  bg: 'none',           // 背景图 key，'none' 为无
  bgImage: '',          // 自定义背景图（dataURL），空为无
  fontBody: '',         // 空 = 使用默认字体栈
  fontTitle: '',
  fontSizeBody: 0,      // 0 = 按卡片档位自动
  fontSizeTitle: 0,
  lineHeight: 0,         // 正文行高，0 = 按版式默认（竖排 2.2 / 横排 2.05）
  excludeDays: 14,      // 最近 N 天出现过的诗不再随机到，0 = 不限
  hideLong: true,       // 不随机超长诗文（正文过长时竖排会横跨很多列）
  skipMissing: true,    // 跳过正文含缺字占位（□、\、私用区、U+FFFD）的作品
  junkFilter: true,     // 跳过白名单外字符过多的作品（白名单＝汉字＋常用标点）
  junkLimit: 6,         // 白名单外字符阈值：超过这么多个就不随机，0 = 关闭
  align: 'center',     // 'left' | 'center' | 'right'
  cleanBrackets: false, // 版式：清理正文里的括号（连同括号内文字）
  fallEffect: 'none',   // 展开页飘落特效：'none' | 'snow' 雪花 | 'plum' 梅花 | 'ginkgo' 银杏叶 | 'maple' 枫叶
  snowPlum: false,      // 雪花特效下混落整朵红梅
  snowEffect: false,    // 已废弃，仅用于把旧的「雪花特效」勾选迁移成 fallEffect
  enterEffect: 'lines', // 展开页换首入场：'lines' 逐句浮现 | 'scroll' 卷轴展开 | 'off' 关闭
  shortcuts: true,      // 展开页键盘快捷键（翻页、复制、打印、收藏、历史）
  vAlign: 'center',     // 竖排整块的垂直对齐：'start' 靠上 | 'center' 垂直居中
  // 整页（展开模式）独立的版式：留空 = 跟随上面这组全局默认
  fullFontBody: '',
  fullFontTitle: '',
  fullFontSizeBody: 0,
  fullFontSizeTitle: 0,
  fullLineHeight: 0,
  fullVAlign: '',
  shotDownload: true,    // 截图时保存 PNG 到下载目录
  shotClipboard: false,  // 截图时同时复制到剪贴板
  shotBg: false,         // 截图时是否把纸面背景（渐变/自定义背景图）画进去
  shotArea: 'card',      // 截图范围：'card' 大图（整张卡片）| 'paper' 小图（只截纸面）
  paperHeight: 68,       // 展开页竖排纸面高度（vh），宽度按 1.38 比例推导
  printViaShijian: true, // 打印时优先交给「时见」排版；关闭则直接用浏览器打印纸面
  shijianExtId: 'abcmjmfokohgnminmnpjndfkmngmkkol', // 「时见」扩展 ID：不同机器加载未打包扩展时 ID 可能不同
  yajiExtId: '', // 「雅集」扩展 ID：留空则摘录功能提示先填写
  showNote: false,      // 赏析默认关闭；窄屏（手机）下始终不显示
  showGloss: true,      // 生僻字注音（《说文》反切），正文后单独一块
  glossClick: true,     // 点正文单字把反切追加到注音区；注音关闭时无从生效
  showMeta: true,
};

// 历史不再设上限：local 有 unlimitedStorage，sync 只传增量 ID，不受本地条数影响。
export const HISTORY_LIMIT = Infinity;

import {
  saveFull, readFull, saveSettingsBoth, readSettingsBoth, clearSyncIds, flushSync,
} from './sync-store.js';
import { queuePush, queueLibrary, pullLibrary, getSyncKey } from './cloud-settings.js';

const KEYS = { settings: 'settings', history: 'history', favorites: 'favorites' };

export { pullIds, fillMissing, consumeIds, isSyncAvailable, clearSyncIds, isSyncKeyChange, packIds, unpackIds, mergeByIds, flushSync, seedOutbox, seedHistoryOnce } from './sync-store.js';

/**
 * 老设置迁移：精选集原来在「基础池」那行，整池开关是 pools.core；
 * 现在移到「按集子」分组，改由 poolItems.core[书名] 逐本控制。
 * 若老开关是关的、且新开关从未初始化过，把 7 本全关掉，并把 pools.core 置回 true。
 * 用 poolItems.core 本身是否存在做幂等标记——一旦迁移过就不再动，用户之后手动改的开关不受影响。
 */
function migrateCoreSettings(settings) {
  if (!settings) return settings;
  const pools = { ...(settings.pools || {}) };
  const poolItems = { ...(settings.poolItems || {}) };
  let changed = false;
  // 池 key 改名：精选集 core → selected；旧 chinese-poetry 组 chinese_poetry → core
  if (!Object.prototype.hasOwnProperty.call(pools, 'selected')) {
    pools.selected = pools.core !== false;
    changed = true;
  }
  if (Object.prototype.hasOwnProperty.call(pools, 'chinese_poetry')) {
    pools.core = pools.chinese_poetry !== false;
    delete pools.chinese_poetry;
    changed = true;
  }
  if (poolItems.core && !poolItems.selected) {
    poolItems.selected = poolItems.core;
    delete poolItems.core;
    changed = true;
  }
  if (!changed) return settings;
  return { ...settings, pools, poolItems };
}

export async function getSettings() {
  const data = await readSettingsBoth();
  const merged = { ...DEFAULT_SETTINGS, ...(data || {}), pools: { ...DEFAULT_SETTINGS.pools, ...((data || {}).pools || {}) } };
  const next = migrateCoreSettings(merged);
  if (next !== merged) await saveSettingsBoth(next); // 只在真正迁移时写回一次
  return next;
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch, pools: { ...current.pools, ...(patch.pools || {}) } };
  await saveSettingsBoth(next);
  // 网站版：改完顺手同步到云端（没设同步码或离线时什么都不做）。
  // 云端的对齐水位由 queuePush 自己在推送成功后维护，这里不碰：
  // 扩展版也走 saveSettings，共用时间戳会污染网页版「云端是否比本地新」的判断。
  queuePush(next);
  return next;
}

/** 用云端设置整体覆盖本地（启动同步用，不走 saveSettings 以避免再推一次） */
export async function applyRemoteSettings(patch) {
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(patch || {}),
    pools: { ...DEFAULT_SETTINGS.pools, ...((patch || {}).pools || {}) },
  };
  const next = migrateCoreSettings(merged);
  await saveSettingsBoth(next);
  return next;
}

export async function getHistory() {
  return readFull(KEYS.history);
}

/* ---------- 最近访问过的池 ---------- */
/*
 * 只记池名、不记内容，最多 6 个。作用很窄但很实在：
 * 拿 ?id= 深链回看自己读过的诗时，优先扫这几个池，命中通常在头一两片里。
 * 存在 local（不参与 sync），换设备后重新积累即可，没必要跨设备同步这点缓存。
 */
const RECENT_POOLS_KEY = 'recentPools';
const RECENT_POOLS_LIMIT = 6;

export async function getRecentPools() {
  try {
    const got = await chrome.storage.local.get(RECENT_POOLS_KEY);
    const list = got && got[RECENT_POOLS_KEY];
    return Array.isArray(list) ? list.filter(k => typeof k === 'string') : [];
  } catch (e) {
    return [];
  }
}

export async function rememberPool(key) {
  if (!key) return;
  try {
    const list = await getRecentPools();
    if (list[0] === key) return;
    const next = [key, ...list.filter(k => k !== key)].slice(0, RECENT_POOLS_LIMIT);
    await chrome.storage.local.set({ [RECENT_POOLS_KEY]: next });
  } catch (e) { /* 记不上不影响阅读 */ }
}

function slim(item) {
  return {
    id: item.id,
    title: item.title,
    author: item.author,
    dynasty: item.dynasty,
    genre: item.genre,
    collection: item.collection,
    rhythmic: item.rhythmic,
    note: item.note,
    lines: item.lines,
    stanzas: item.stanzas,
    linesPerStanza: item.linesPerStanza,
    charsPerLine: item.charsPerLine,
  };
}

/** 追加历史：同 id 去重并置顶。本地不限条数，sync 只推新增的那一条。 */
export async function pushHistory(item) {
  const list = await getHistory();
  const rest = list.filter(x => x.id !== item.id);
  const entry = { ...slim(item), ts: Date.now() };
  const next = [entry, ...rest];
  await saveFull(KEYS.history, next, [entry]);
  queueLibrary('history', 'add', entry);
  return next;
}

/** 最近 days 天内出现过的诗 id 集合；days <= 0 时返回空集 */
export function recentIds(history, days) {
  const out = new Set();
  const span = Number(days) || 0;
  if (span <= 0) return out;
  const cutoff = Date.now() - span * 24 * 60 * 60 * 1000;
  for (const h of history) {
    if (!h || !h.id) continue;
    if (!h.ts || h.ts >= cutoff) out.add(h.id);
  }
  return out;
}

export async function getFavorites() {
  return readFull(KEYS.favorites);
}

export async function toggleFavorite(item) {
  const list = await getFavorites();
  const exists = list.some(x => x.id === item.id);
  const next = exists ? list.filter(x => x.id !== item.id) : [{ ...slim(item), ts: Date.now() }, ...list];
  await saveFull(KEYS.favorites, next);
  if (exists) queueLibrary('favorites', 'del', item.id);
  else queueLibrary('favorites', 'add', next[0]);
  return { list: next, added: !exists };
}

export async function isFavorite(id) {
  const list = await getFavorites();
  return list.some(x => x.id === id);
}

export async function clearHistory() {
  await saveFull(KEYS.history, []);
  await clearSyncIds(KEYS.history);
  queueLibrary('history', 'clear');
}

/**
 * 把云端的历史 / 收藏并进本地：按 id 取 ts 较新的一条，整体按 ts 倒序。
 * 本地有、云端没有的（本机新读的还没推上去）顺手排进推送队列。
 */
export async function mergeLibrary(remote) {
  const out = { history: 0, favorites: 0 };
  if (!remote) return out;
  const jobs = [
    ['history', KEYS.history, remote.history || []],
    ['favorites', KEYS.favorites, remote.favorites || []],
  ];
  for (const [type, key, remoteList] of jobs) {
    const local = await readFull(key);
    const byId = new Map();
    for (const it of [...remoteList, ...local]) {
      if (!it || !it.id) continue;
      const cur = byId.get(it.id);
      if (!cur || (it.ts || 0) >= (cur.ts || 0)) byId.set(it.id, it);
    }
    const merged = [...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const remoteIds = new Set(remoteList.map(x => x && x.id).filter(Boolean));
    const localOnly = local.filter(x => x && x.id && !remoteIds.has(x.id));
    if (merged.length !== local.length || localOnly.length) out[type] = merged.length;
    await saveFull(key, merged, []);
    for (const it of localOnly) queueLibrary(type, 'add', it);
  }
  return out;
}

/** 启动时同步一次历史 / 收藏；没设同步码或离线直接跳过 */
export async function syncLibraryOnBoot() {
  const key = await getSyncKey();
  if (!key) return null;
  const remote = await pullLibrary(key);
  if (!remote) return null;
  return mergeLibrary(remote);
}
