export const DEFAULT_SETTINGS = {
  // 池内子项开关（如「诗集」里每本书是否参与随机）：{ [池key]: { [书名]: false } }
  poolItems: {},
  pools: {
    core: true,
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
  align: 'right',      // 'left' | 'center' | 'right'
  cleanBrackets: false, // 版式：清理正文里的括号（连同括号内文字）
  fallEffect: 'none',   // 展开页飘落特效：'none' | 'snow' 雪花 | 'plum' 梅花 | 'ginkgo' 银杏叶 | 'maple' 枫叶
  snowEffect: false,    // 已废弃，仅用于把旧的「雪花特效」勾选迁移成 fallEffect
  enterEffect: 'lines', // 展开页换首入场：'lines' 逐句浮现 | 'scroll' 卷轴展开 | 'off' 关闭
  shortcuts: true,      // 展开页键盘快捷键（翻页、复制、打印、收藏、历史）
  vAlign: 'start',      // 竖排整块的垂直对齐：'start' 靠上 | 'center' 垂直居中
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
  showNote: true,
  showGloss: true,      // 生僻字注音（《说文》反切），正文后单独一块
  glossClick: true,     // 点正文单字把反切追加到注音区；注音关闭时无从生效
  showMeta: true,
};

// 历史不再设上限：local 有 unlimitedStorage，sync 只传增量 ID，不受本地条数影响。
export const HISTORY_LIMIT = Infinity;

import {
  saveFull, readFull, saveSettingsBoth, readSettingsBoth, clearSyncIds, flushSync,
} from './sync-store.js';

const KEYS = { settings: 'settings', history: 'history', favorites: 'favorites' };

export { pullIds, fillMissing, consumeIds, isSyncAvailable, clearSyncIds, isSyncKeyChange, packIds, unpackIds, mergeByIds, flushSync, seedOutbox, seedHistoryOnce } from './sync-store.js';

export async function getSettings() {
  const data = await readSettingsBoth();
  return { ...DEFAULT_SETTINGS, ...(data || {}), pools: { ...DEFAULT_SETTINGS.pools, ...((data || {}).pools || {}) } };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch, pools: { ...current.pools, ...(patch.pools || {}) } };
  await saveSettingsBoth(next);
  return next;
}

export async function getHistory() {
  return readFull(KEYS.history);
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
  return { list: next, added: !exists };
}

export async function isFavorite(id) {
  const list = await getFavorites();
  return list.some(x => x.id === id);
}

export async function clearHistory() {
  await saveFull(KEYS.history, []);
  await clearSyncIds(KEYS.history);
}
