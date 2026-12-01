# 随机诗词

点一下工具栏图标，随机读一首古诗词。宣纸质感、竖排古籍、本机字体、深色夜读，都是可调的。

## 截图

### 整页模式
<img width="2664" height="1878" alt="image" src="https://github.com/user-attachments/assets/37ebe687-9511-46f3-a4ec-48c2b4207632" />

### 收藏书签
<img width="2698" height="1878" alt="image" src="https://github.com/user-attachments/assets/f2bb13d7-d8e0-4e95-ad36-051dd13de3f6" />

### 反切注音
生僻字自动注音，还可手动点选字注音。
<img width="1920" height="878" alt="image" src="https://github.com/user-attachments/assets/449f1bf9-9964-4c94-ad96-3e798f517605" />

### 本地搜索
<img width="2664" height="1878" alt="image" src="https://github.com/user-attachments/assets/c877df62-e1e1-4719-871f-9d1ccbff2fa3" />

### 截图功能
<img width="1762" height="1281" alt="image" src="https://github.com/user-attachments/assets/b1de9de8-c631-4720-8335-80f815a243ac" />

### 打印-调用时见
<img width="2698" height="1878" alt="image" src="https://github.com/user-attachments/assets/bb923871-0fd5-42cc-9ef3-d3ec2792e4e4" />

### 打印-调用系统
<img width="2696" height="1877" alt="image" src="https://github.com/user-attachments/assets/09db457d-1b09-4705-9ecc-72ff9154874f" />

### 暗黑模式
<img width="2556" height="1888" alt="image" src="https://github.com/user-attachments/assets/28c746bb-385c-402d-891a-f0bdaa9b3ae7" />

### 雪花特效
<img width="1920" height="878" alt="image" src="https://github.com/user-attachments/assets/598a556f-4c08-4b80-a1b7-5d04ed1d60cd" />

### 图标弹窗模式
<img width="880" height="861" alt="image" src="https://github.com/user-attachments/assets/e6f23123-62c4-4944-8b9f-4fdaebda75b9" />

### 设置
<img width="2048" height="1888" alt="image" src="https://github.com/user-attachments/assets/191c1c5d-d49b-4815-b6e6-d895723ffa2d" />
<img width="2048" height="1888" alt="image" src="https://github.com/user-attachments/assets/e65ca995-3500-495c-aa59-bc5ce1f5804b" />
<img width="2048" height="1344" alt="image" src="https://github.com/user-attachments/assets/ce2cbb06-3fce-442c-92b5-9e865a86ee91" />

### 历史记录
<img width="2588" height="1888" alt="image" src="https://github.com/user-attachments/assets/1dd7019e-8114-435e-a8d2-ff710b8a0de0" />

## 目录

```
profiles.json          池子定义：哪些数据集、怎么过滤、多少首一片
scripts/build.mjs      构建流水线：异构 JSON → 统一 NDJSON 分片
extension/             插件本体（直接加载这个目录）
  data/                构建产物：index.json、search-index.json、tune-patterns.json 与各池 <pool>/*.ndjson
  shared/              主题、存储、随机取诗、渲染
    sync-store.js      跨设备同步：ID 编解码、outbox、按需补全
  popup.*              弹窗小卡
  poem.*               整页视图
  settings.*           设置
  history.*            历史 / 收藏
```

## 数据

来源：[chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)（MIT）。默认只用其中被精选过的集子：

| 池 | 内容 | 首数 |
| --- | --- | --- |
| core（默认启用） | 唐诗三百首、宋词三百首、千家诗、诗经、楚辞、水墨唐诗、绝妙好词 | 1577 |
| su_shi 等五人词集（默认启用） | 从全宋词按作者抽出的苏轼、欧阳修、辛弃疾、晏几道、吴文英词集 | 1748 |
| 23 位名家集（默认启用） | 每人一池、全量收录，可在设置里逐个勾选：李清照、柳永、范仲淹、晏殊、姜夔、周邦彦、岳飞、文天祥、蒋捷、李煜、王维、温庭筠、岑参、高适、韦庄、薛涛、冯延巳、李璟、陶渊明、曹操、曹丕、曹植、谢道韫 | 3118 |
| tang（默认关闭） | 全唐诗 | 57410 |
| songci（默认关闭） | 全宋词 | 20889 |
| guwendao（默认启用） | 古文岛（原古诗文网）先秦诗文：诗经、楚辞、诸子散文与古文 | 250 |
| yuanqu300（默认启用） | 古文岛「元曲三百首」：元曲小令与套数，含少量金末明初作者 | 274 |
| shiji / ciji 内的明中后期十五家（随池启用） | 古诗文网按作者抓取，每人一个 `<作者>诗集`、`<作者>词集` 集子：李东阳、李梦阳、何景明、徐渭、王世贞、李攀龙、谢榛、袁宏道、袁宗道、袁中道、钟惺、谭元春、唐寅、陈子龙、夏完淳 | 2565 |
| quansongshi（本地离线库） | chinese-poetry《全宋诗》，仅本机存在，不随仓库分发 | 253844 |

作者池用 `profiles.json` 里的 `authors` 字段从全宋词过滤生成，与全宋词池共用同一批 id；23 位名家池是在已构建分片上抽取的（`scripts/build-author-pools.mjs`），同样与全唐诗/全宋词共用 id。所有作者池都剔除与精选集完全重复的篇目，保证同一首诗只在一个池里出现。

《绝妙好词》没有独立源文件，其收录作品按「作者 + 首句」与全宋词比对后并入 core（collection 记为绝妙好词）：
`node scripts/fetch-juemiao.mjs` 抓取并解析七卷 → `node scripts/match-juemiao.mjs` 对照全宋词 → `node scripts/add-juemiao.mjs` 并入精选集。
目前 371 首解析条目中 314 首在全宋词里对上，去重后并入 278 首（其余与精选集已有篇目重复或全宋词未收）。

23 位名家原先作为「名家名篇」抽样混在 core 里（每人最多 60 首），现已全部拆成独立池、全量收录：
18 位库内作者由 `scripts/build-author-pools.mjs` 从全唐诗/全宋词全量抽取；陶渊明、曹丕、曹植、谢道韫 用 `scripts/fetch-xgushici.mjs` 抓 xgushiciw.com 作者全集（过滤散文与超长文、繁转简）；曹操 26 首来自 chinese-poetry 曹操诗集。

繁体来源统一转简体，同池内按 id（由「标题+首句」决定）去重——同一首诗在不同卷重复收录、作者标注不同时（乐府古题的古辞与拟作、史书互见等），旧逻辑按「标题+作者+首句」会放行成重复 id，现改为按 id 保留最后出现的版本。超过 40 行的长诗不进池。构建时按 200 首一片切分，运行时只随机取一片，不加载全量。

### 《先秦汉魏晋南北朝诗》作者

`shiji` 池中汉典 1218 号书《先秦汉魏晋南北朝诗》，作者由 `scripts/parse-zdic-shi.mjs` 从每首诗前的 `☆作者〈小传〉` 标记逐首解析（`☆` 之后、`〈`/`【`/句号之前即为作者，直到下一个 `☆` 或下一卷的体裁分类标题）。此前该书整本被误记为辑校者「逯钦立」，2026-12 已修正为逐首真实作者：786 位具名作者，另有 1614 首乐府民歌、先秦歌谣等无名氏。同时修正了目录页把奇数卷、偶数卷分成两组列出导致的作者跨页错乱（`fetch-zdic-shi.mjs` 现按页面编号升序还原阅读顺序）。

为不使历史/收藏失效，构建时 id 仍以旧作者名参与哈希：`make-shi-ndjson.mjs` 的 1218 条目带 `idAuthor: '逯钦立'`，`build.mjs` 的 `makeItem` 用 `idAuthor`（缺省回退到 `author`）计算 id，因此分片重建前后 id 保持一致。

### 《先秦汉魏晋南北朝诗》断代

该书是通代总集，早期入库时整本 `dynasty` 一律记为「历代」。现由 `parse-zdic-shi.mjs` 的 `extractVolDynasty()` 从每卷页 `<h1>`（如「梁诗卷一」）提取朝代前缀，逐卷断代：先秦、汉、魏、晋、南朝宋、南朝齐、南朝梁、北魏、北齐、北周、南朝陈、隋，共 12 段。南朝宋齐梁陈加「南朝」前缀，是因为库内「宋」已被赵宋（6.7 万首）占用，不加会混淆。`dynasty` 不参与 id 哈希，故断代修正对历史/收藏无影响。

随机策略（`shared/pick.js`）：精选集 core 固定占 75%，剩余 25% 在其它启用池间按篇数开平方（`sqrt(count)`）加权——避免全宋诗这类超大池线性加权时独占（占比约 16% → 7.6%），大池仍更常出现、小池也有机会。

### 古文岛（先秦）

来源：[古文岛（原古诗文网）先秦分类](https://www.gushiwen.cn/shiwens/default.aspx?cstr=%E5%85%88%E7%A7%A6)，共 30 页 300 篇。列表页已含全文，不必逐篇请求详情页：

```bash
node scripts/fetch-guwendao.mjs      # 抓 30 页原始 HTML → sources/guwendao-xianqin/raw/
node scripts/parse-guwendao.mjs      # 解析 → sources/guwendao-xianqin/poems.ndjson
node scripts/build.mjs --pool=guwendao
node scripts/build-search-index.mjs
```

`sources/` 被 `.gitignore` 忽略，换机器按上面顺序重跑即可。构建沿用通用规则（切句后超过 80 行的长文不进池），《离骚》《劝学》《韩非子·五蠹》等 50 篇被剔除，实际入库 250 首：诗 159、楚辞 23、古文散文 68。古文散文按原文段落保留（`noSplit`），不按标点切句，避免展开页逐句换行；竖排分列时这类整段文字按字数硬切，不在标点处另起一列（诗词仍按句/标点分列）；超长文仍按潜在句数过滤，`id` 也仍取首句，重建不会让历史/收藏失效。只想要诗词的话，在 `profiles.json` 的 `guwendao` 池里加 `"genres": ["诗", "楚辞"]` 再重建即可。

### 元曲三百首

来源：[古文岛「元曲三百首」分类](https://www.gushiwen.cn/shiwens/default.aspx?tstr=%E5%85%83%E6%9B%B2%E4%B8%89%E7%99%BE%E9%A6%96)，实测 28 页 274 篇（未触及站点 30 页上限，可抓全）。列表页已含全文：

```bash
node scripts/fetch-yuanqu300.mjs      # 抓 28 页 → sources/yuanqu300/raw/
node scripts/parse-yuanqu300.mjs      # 解析 → sources/yuanqu300/poems.ndjson
node scripts/build.mjs --pool=yuanqu300
node scripts/build-search-index.mjs
```

曲牌保留在标题里（如「天净沙·秋思」），正文按原分段保留（`noSplit`，不逐句切）。选本含元好问（金）、王磐（明）各 2 首，按站方标注保留原朝代。

### 明中后期十五家（古诗文网）

来源：[古诗文网](https://www.gushiwen.cn) 的作者作品页。列表页翻页收 id 和标题，详情页只取 `div.contson` 正文（不取赏析、注释）：

```bash
node scripts/fetch-gushiwen-author.mjs 李东阳 李梦阳 何景明 徐渭 王世贞 李攀龙 谢榛 袁宏道 袁宗道 袁中道 钟惺 谭元春 唐寅 陈子龙 夏完淳
node scripts/build-gushiwen-ming.mjs      # 并入 shiji / ciji
node scripts/build-search-index.mjs
```

口径：

- 朝代固定「明」，集子按体裁分 `<作者>诗集` / `<作者>词集`。
- 判词要两个条件同时满足：标题（去掉「·」后半）命中词牌表，**且**句长序列吻合该词牌的某一体式。只看标题会把《竹枝词》这类七绝误判成词。
- 一首按自然段分片；去重键「集子 + 标题 + 首句」，重跑幂等（同集子的旧版先剔除再写）。
- 详情页无正文的篇目跳过并记在 `.cache/fetch-ming.log`，目前 5 首：钟惺「前懊曲」、谭元春「刘季龙简讨庭上看舞刀歌」「谭叟诗引」、陈子龙「秋日杂感十首」、夏完淳「军宴二首·其一」。
- **构建顺序不能反**：`build.mjs` 按 `profiles.json` 里的 zdic 源整体重建 shiji / ciji，会把十五家冲掉；重跑 `build.mjs` 之后必须再跑一次 `build-gushiwen-ming.mjs`。`sources/gushiwen/` 在忽略目录下，换机器只能重抓。

现有 2522 首诗、43 首词：shiji 58279 → 60801，ciji 19587 → 19630。

### 离线库（全宋诗）

体积极大的池不进仓库，改用**本地离线库**：索引和分片只在本机存在，构建与运行时会自动合并，别人 clone 后没有离线文件也照常用（相关文件不显示、不参与随机和搜索）。

当前离线库只有全宋诗：来源 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)（MIT），数据在仓库的 `全唐诗/poet.song.*.json`（上游把宋诗也放在这个目录下）。255 个文件约 107MB，合并后 254225 首，按通用规则切句、剔除空正文后入库 **253844 首 / 1270 片**，繁体统一转简体。分片约 141MB，离线搜索索引约 20MB。

本地文件（均在 `.gitignore` 里）：

| 文件 | 内容 |
| --- | --- |
| `profiles.offline.json` | 离线池定义，格式同 `profiles.json` 的 `pools` 数组 |
| `extension/data/index.offline.json` | 离线池索引（分片路径指向 `offline/<池名>/`） |
| `extension/data/search-index.offline.json` | 离线搜索索引 |
| `extension/data/offline/<池名>/` | 离线池分片 |
| `scripts/fetch-quansongshi.mjs`、`scripts/parse-quansongshi.mjs` | 全宋诗抓取/解析脚本 |

构建脚本读两份 profiles、分别写两份索引；`pick.js` 与 `search.js` 加载时把两份索引合并，离线那份不存在就跳过。以后新增超大池，只需在 `profiles.offline.json` 里加池定义，分片和索引会自动落到离线目录。

全宋诗重建命令：

```bash
node scripts/fetch-quansongshi.mjs   # 并发下载 255 个 JSON → sources/quansongshi/raw/
node scripts/parse-quansongshi.mjs   # 合并 → sources/quansongshi/poems.ndjson
node scripts/build.mjs --pool=quansongshi
node scripts/build-search-index.mjs
```

源数据目录不在本机时，可用 `node scripts/migrate-pools.mjs` 直接从未剔除前的分片重组池子。

修改 `profiles.json` 里 `sources.chinesePoetry` 指向本地仓库根目录，然后：

```bash
npm install
npm run build          # 全部池
npm run build:core     # 只重建精选集
```

## 安装

暂无商店版本，等版本稳定后会以 GitHub Release 的 zip 包分发（Chrome 稳定版会拦截非商店来源的 `.crx`，所以给的是解压包，不是 crx）。

现在的方式：clone 仓库后，Chrome / Edge 打开 `chrome://extensions`，开启开发者模式，选“加载已解压的扩展程序”，指向仓库里的 `extension` 目录。数据分片已随仓库提供，不需要先构建。

## 行为

- 每次点图标随机一首，并把这首诗写进历史（同首不重复占位，本地不限条数）。
- 弹窗里的最大化按钮打开整页视图，整页不受 600px 限制，高度完全随内容。
- 赏析按钮只在有注释的条目（水墨唐诗）上出现；也可以双击标题展开。
- 收藏独立于历史保存，清空历史不会清掉收藏。

## 跨设备同步

设置、历史、收藏可以跨设备同步，走浏览器自身的账号（Chrome 挂 Google、Edge 挂 Microsoft），不用注册第三方服务。未登录浏览器账号时自动退回本地存储，行为与单机一致。

原则是「sync 传 ID，收到后补齐信息进本地历史」：

- **本地存全量**：历史不再设上限，正文、集子等冗余信息留在本地，历史页保持秒开。
- **sync 只当管道**：每台设备有自己的 ID，抽到新诗只把新增的 ID+时间戳推到自己的 outbox；另一台上线后拉取 ID，从本地诗库反查补全正文，再把消费掉的 ID 从 outbox 删掉，给下一批腾空间。
- **容量**：`chrome.storage.sync` 总量上限 100KB、**单字段上限 8KB**。ID 打包成二进制（每条 9 字节），outbox 分块存储（每块最多 600 条 = 7.2KB base64），封顶 2000 条约 23KB/台；历史写入做 3 秒防抖合并，避免触发 Chrome 的写入限流。
- **字体缓存**不入 sync——它跟机器相关，各存各的。

代价：另一台设备离线太久、期间新增超过 2000 条时，更早的增量会被滚动窗口覆盖，补不回来；本地历史不受影响。

首次启用同步时，插件会自动把本机已有历史灌进 outbox（只跑一次）；也可以在设置页点「推送到其它设备」强制重推。另一台设备打开插件即自动拉取并补全。

实现在 `shared/sync-store.js`，`scripts/test-sync-store.mjs` 有 26 项测试（mock 模拟了真实配额，防止再写出单字段超限的代码）。

## 已知限制

- 竖排长诗在弹窗里会横向滚动，整页视图里也一样——这是 `vertical-rl` 的固有行为，不是 bug。
- 本机字体读取走 `queryLocalFonts()`，首次需要授权；不支持该 API 的环境可手动输入字体名。
- 体积主要在数据：仓库里的分片与索引约 112MB，加载后扩展目录约 250MB（其中 138MB 是本机独有的全宋诗离线库）。默认启用的池合计约 40MB，全唐诗、全宋词这两个全量池是默认关闭的。
