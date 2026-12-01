# 项目长期约定

## 离线库机制（2026-11-30 建立，取代旧的补丁方案）

超大池只保留在本机、不进仓库。核心是「双索引」：常规库索引进仓库，离线库索引和分片只在本机；构建与运行时自动合并，离线文件不存在时自动跳过，clone 端完全无感。

本地文件（均在 `.gitignore`）：
- `profiles.offline.json`：离线池定义，格式同 `profiles.json` 的 `pools` 数组，池会被打上 `offline: true`。
- `extension/data/index.offline.json`：离线池索引，分片路径指向 `offline/<池名>/`。
- `extension/data/search-index.offline.json`：离线搜索索引。
- `extension/data/offline/<池名>/`：离线池分片。
- `sources/quansongshi/`（被 `sources/` 覆盖）、`scripts/fetch-quansongshi.mjs`、`scripts/parse-quansongshi.mjs`。

关键代码：
- `scripts/build.mjs`：读两份 profiles，离线池分片写到 `data/offline/`，分别写 `index.json` / `index.offline.json`。
- `scripts/build-search-index.mjs`：分别输出两份搜索索引。
- `extension/shared/pick.js` 的 `loadIndex()`、`extension/shared/search.js` 的 `loadSearchIndex()`：加载时合并两份索引，404 即跳过。
- `extension/settings.js` 的 `BASIC_POOLS` 保留 `quansongshi` 字符串（本地有池就显示，别处没有则自动跳过，无害）。

新增超大池：只需在 `profiles.offline.json` 加池定义，重新构建即可，不用改代码。

当前本地状态：常规库 37 池 / 144189 首；离线库 1 池 / 253844 首 / 1270 片。旧的 `.workbuddy/patches/` 补丁机制已删除。

## 随机算法（2026-11-30）

`shared/pick.js`：`CORE_PICK_PROB=0.75`；非 core 池权重由 `count` 改为 `Math.sqrt(count)`，避免全宋诗这类超大池线性加权时独占（占比约 16% → 7.6%）。200 次实测：core 158、全宋诗 16。

## 工作记忆机制（2026-12-01）

用户两台电脑交替工作，`.workbuddy/memory/` 已入库（`.gitignore` 用 `.workbuddy/*` + `!.workbuddy/memory/` 放行），靠 git pull/push 在两台机器间同步。仓库是 public，日志无敏感信息。

每次会话：
- 开始干活前先 `git pull`，避免 memory 分叉。
- 完成实质工作后**当场**追加日志到 `.workbuddy/memory/YYYY-MM-DD.md`（append-only），有跨会话价值的决策提炼到本文件。
- 收工时把 memory 连同代码一起提交、push。

写记忆要记"为什么"，不只是结论——只记结论下次可能自己推翻自己。日志里禁止放密钥、账号等敏感信息（仓库公开）。
