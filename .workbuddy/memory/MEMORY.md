# 项目长期约定

## 池级重写分片禁止「先删后写」（2026-12-05 血泪）

本机 Node 的 safe-delete shim 把 `fs.unlinkSync`/`rmSync` 劫持成「进回收站」且**队列回收有延迟**。`lib/shards.mjs` 的 `writePoolPack`（applyPool 内部）是先 unlink 全部旧片再写新片，在几百片的规模下（如 shiji 304 片），延迟回收会把刚写好的同名新片一起吞掉——实测一次丢 49 片 / 9800 首，且不报错。**补丁式脚本重写池必须先写新片、后清孤儿**（孤儿名与新片名不相交，见 `scripts/patch-yuefu.mjs`）；或改完立刻用 readPool 回读对账。同理：`git checkout -- extension/data` 会连带抹掉治理控台未提交的手工编辑，动手前先查 `.workbuddy/governance/edit-log.ndjson`（append-only，带 before/after/lineNo，可重放）。**Python 侧同样被劫持**（`sitecustomize.py` 的 `_safe_path_unlink`）：`pathlib.unlink` 进回收站且可能 **fail-closed 直接抛 OSError**（与 Node 的延迟回收不同）。`governance/server.py` 的 `build_index()` 已加兜底：unlink 失败就 `rename` 成 `.trash-bak` 绕开；以后写任何 Python 删文件逻辑一律用改名挪开，别指望 unlink。

## 治理控台索引目录（2026-12-05 补）

`.workbuddy/governance/catalog.sqlite3` 是派生索引（约 286MB / 43 万条），可随时从 `extension/data` 全量重建（约 88 秒），丢了不用慌。`catalog.building.sqlite3` 残留会被判定 abnormal → 一直挂「索引中」，且旧索引换不上会导致列表与编辑正文/注释对不上；清理残留 + 重建后确认 `indexing=false / stale=false / abnormal=false`。多 agent 并行时别同时重建/删彼此的索引文件。

**需要重建索引时优先停服务直接跑**：停掉 8091 进程后 `python -c "import governance.server as s; s.build_index(s.DB_BUILD)"`（约 68 秒），os.replace 不会再被占用挡住，再重启服务即可。别在服务运行时 POST `/api/reindex`：服务自己持有 `catalog.sqlite3` 句柄，末尾 `os.replace(building, DB)` 在 Windows 上会被「文件被占用」挡掉；表现是 `_indexing` 已回 false、`api/health.indexing=false`，但 `api/meta` 仍 `stale=true / abnormal=true`，且 `catalog.building.sqlite3` 留着（里面数据其实是完整的，先查 `PRAGMA integrity_check` 和行数别白重建）。若已碰上，停服务 → PowerShell `Move-Item` 把旧 catalog 挪成 `.old`、building 提升为 `catalog.sqlite3` → 重启 → 确认四个标志，再删 `.old`。

**表单里别用 `id="reset"` / `id="submit"` 的按钮**（2026-12-06 实测）：HTMLFormElement 的命名元素访问会把 `form.reset` 变成那个按钮对象（typeof 为 object），遮蔽原生方法，调 `form.reset()` 抛 TypeError 且处理函数后续全不执行。治理控台重置按钮已改名 `f-reset`，并改用 `HTMLFormElement.prototype.reset.call(form)` 兜底。

## 只改一个集子时不要整池重建

`build.mjs --pool=X` 会从源 ndjson 整体重建该池，冲掉所有后置并入的集子（明诗别裁集 / 子夜星作者 / 古诗文网作者 / ciji-add / 明词综等），其中子夜星 9 家 raw 不在本机、无法重造。改单本集子的正解是补丁脚本：readPool → 剔旧集子 → 并新集子 → 先写后删分片 → 手工同步 index 元数据（与 applyPool 同口径），参考 `scripts/patch-yuefu.mjs`。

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
- 全宋诗现已在设置页「综合」组里展示（`COMPOSITE_POOLS`），`BASIC_POOLS` 已清空。「基础池」那种单行排列不再使用。

新增超大池：只需在 `profiles.offline.json` 加池定义，重新构建即可，不用改代码。

当前本地状态：常规库 37 池 / 144189 首；离线库 1 池 / 253844 首 / 1270 片。旧的 `.workbuddy/patches/` 补丁机制已删除。

## 随机算法（2026-11-30）

`shared/pick.js`：`CORE_PICK_PROB=0.25`（2026-12-03 核实，早期记的 0.75 已过时）；非 core 池权重由 `count` 改为 `Math.sqrt(count)`，避免全宋诗这类超大池线性加权时独占。

## 诗库展示约定（2026-12-03 用户明确）

用户把设置页诗库的一级目录叫「**组**」，池子/集子是内部概念，不再对使用者解释。分组顺序：精选集（默认展开）→ 综合 → 词集 → 诗集 → 按作者。

- 「综合」组是**显示上的分组**，成员仍是独立池（`tang`/`songci`/`zdic`/`quansongshi`/`yuanqu300`/`guwendao`），开关落 `settings.pools[key]`；只改 `settings.js`，不动构建和数据。分组现在由 `index.json` 的 `groups` 给出（不再是硬编码常量）；**离线池只在 `index.offline.json`、没有 groups**，所以 `groupsOf()` 运行时把 `p.offline` 的池注入「综合」，clone 端无离线索引时零影响；老索引无 groups 的兜底分支同样把 offline 池从 books 挪到 composite。池行 `p.offline` 时显示「离线」标签（`.offline-tag`，2026-12-05 用户要求）。
- 精选集是**真集子**（一个 `core` 池拆 7 本），开关落 `poolItems.core[书名]`。组外观相同，结构相反，别混为一谈。
- 各组标题显示总首数，`fmtCount()` 按汉字万分位（不足万照写，过万四位一组，如 343944 → 34万3944）。池行、书名行同样用它。
- **老开关迁移**：精选集原在基础池行用 `pools.core=false` 整池关，改版后该开关不再出现在界面。`store.js` 的 `migrateCoreSettings()` 在 `getSettings()` / `applyRemoteSettings()` 两个出口检测「老开关关且新开关未初始化」，把 7 本写成 false、`pools.core` 置回 true。幂等靠 `poolItems.core` 是否存在。测试 `scripts/test-core-migration.mjs`。

## 明代作者并入 shiji/ciji（2026-12-02）

古诗文网按作者抓取的十五家（`sources/gushiwen/*.json`）由 `scripts/build-gushiwen-ming.mjs` 并进 shiji/ciji，按集子名 `<作者>诗集`/`<作者>词集` 剔除旧版再写，幂等。

**顺序陷阱**：`build.mjs` 从 profiles.json 里 shiji/ciji 的 zdic 源整体重建，会冲掉这些集子。重跑 `build.mjs` 之后必须再跑一次 `build-gushiwen-ming.mjs`，最后 `build-search-index.mjs`。判词是「标题命中词牌 + 句长吻合体式」双条件，防《竹枝词》七绝误判。

## README 写作口径（2026-12-02 用户明确）

README 面向使用者，只写数据来源、口径、入库结果、局限与必要的构建入口。**抓取流程不写**——命令、翻页数、DOM 选择器、脚本链这些都进 `.workbuddy/memory/YYYY-MM-DD.md`，需要时再查日志。

## 分发方式（2026-12-02 定）

不发 Chrome 商店（判断发也没人看），等版本稳定后直接发 GitHub Release。届时给 **zip 解压包**而不是 .crx（Chrome 稳定版会拦截非商店来源的 crx，用户只能开发者模式加载解压目录）。计划出一大一小两个包：默认启用池的精简版、含 tang/songci 的全量版；打包脚本 `scripts/pack.mjs` 待版本稳定后再写，现在不做。

## 数据分片继续入库（2026-12-02 评估）

有人提议把 `extension/data` 压缩入 git，已否决：git 本身 zlib + delta，实测入库 112MB 文本的 `.git` 在全历史（72 提交）下只有 53MB；打成单个归档每重建一次全量重存，还会失去未变分片的 blob 复用，收益为负。`search-index.json`（12.9MB）虽是派生数据，也一并在库内保留，不单独剥离。

## 数据缺失的热插拔（2026-12-02）

池和集子的数据文件缺失时，设置里对应项置灰、不可勾，`title` 给具体路径，随机时直接跳过——诗库可整块增删。

- 校验在 `pick.js` 的 `validateIndex()`：池抽首/中/末 3 片，通过后再按 `index.json` 的 `collectionShards` 逐本抽首/末片；并发 16。
- `collectionShards` 是构建产出的元数据（`mapCollectionShards`），**只记首、末片**；尾片只给「完全没有自己整片」的小集子记，否则删一个 `_tail` 会误伤一片小集子。
- **只写内存，不回写 `settings.pools` / `poolItems`**。数据补回来刷新即恢复，不会留下「永久关掉」的残留。
- 索引缺失（index.json 不在）单独提示，不能笼统说「诗库为空」。

## 两台机器的 git 同步（2026-12-03）

- 本机（Chinasoft）`origin` 已改为 SSH：`git@github.com:clytiee/random_poem.git`。https 在公司网络下连不通（443 超时），SSH 22 正常。
- 两机交替提交会分叉。合并策略是 **`git rebase origin/main`**，不产生 merge commit。前提是工作区先干净：直接 commit 再 rebase，比 stash→rebase→pop 好收场（冲突走标准 `--continue` 流程）。
- rebase 仍会做三方合并，所以同一函数/同一 CSS 块被两边改到一样会冲突；改的是不同区域则自动过。

## 工作记忆机制（2026-12-01）

用户两台电脑交替工作，`.workbuddy/memory/` 已入库（`.gitignore` 用 `.workbuddy/*` + `!.workbuddy/memory/` 放行），靠 git 在两台机器间同步。仓库是 public，日志无敏感信息。

**提交和推送都交给用户（2026-12-02 二次明确）**：命令行 `git push` 稳定失败（`schannel: server closed abruptly` / `Empty reply from server`，实际有时已推成功但报错，判断不可信），用户用 GitHub Desktop 手动推。更关键的是 **commit 也不要自动做**——用户要先自己验证效果，确认没问题之后才会让我提交。

所以流程是：**改完 → 停在工作区 → 告诉用户改了什么、怎么看 → 等用户说「提交」再 commit**，push 永远不做。用户没说提交，就不要 commit，也不要「顺手」提交。

`git pull` 同样可能失败，失败就跳过、别卡住；需要最新代码由用户先行同步。

**提交时禁止 `git add -A` / `git add .`**：工作区常有用户自己改的、或上一轮遗留的未提交文件（`poem.css`/`poem.html`/`poem.js` 等）。2026-12-02 就因为 `-A` 把三个无关文件卷进了连史纸的提交里。只 `git add` 本次明确改过的具体路径。

每次会话：
- 完成实质工作后**当场**追加日志到 `.workbuddy/memory/YYYY-MM-DD.md`（append-only），有跨会话价值的决策提炼到本文件。
- **日志先写、再提交**：用户说「提交」后，先把本轮日志追加完，再一次性 commit 代码 + 日志，**同一个 commit**。不要先提交代码再补一个「记录日志」的提交（2026-12-04 用户明确纠正）。推送留给用户。

写记忆要记"为什么"，不只是结论——只记结论下次可能自己推翻自己。日志里禁止放密钥、账号等敏感信息（仓库公开）。

## 图标（2026-12-02）

`extension/icons/icon.svg` 是唯一源头，`node scripts/make-icons.mjs` 出 16/32/48/128/512 全套 PNG（用本机 Chrome 的 canvas 渲染 + zlib 重压，512 从 242KB 压到 93KB）。依赖方正金陵 `FZJinLing` 字体（**该家族只有 Bold 和 Light，没有 Regular**，必须显式写 `font-weight`）；缺字体时脚本会告警并回退宋体。

SVG 根节点的 `data-small-font-size/x/y` 是 ≤32px 专用字号：汉字笔画细的字体在低分辨率下会断笔，小图放到 88%、大图 78% 才兼顾清晰与留白。这套参数别删，换字体时同样要用。

写记忆要记"为什么"，不只是结论——只记结论下次可能自己推翻自己。日志里禁止放密钥、账号等敏感信息（仓库公开）。

## 分片重建的坑（2026-12-02，2026-12-06 补）

- **尾片必须最后读**：`readPool` 若按普通字节序，`_tail-*`（`_`0x5F）排在各集子分片（小写字母 0x71）之前，重建时每本书的余数会被挪回集子开头，整池 5 万多行无意义重排。已改成尾片最后读；以后新增读取池子的脚本也照此。
- **抓来的语料要滤散文**：古诗文网作者页混着赋、行状、墓志、序。只能按「标题以这些文体收尾**且**超过 40 行」剔（实测 7 篇 / 2516 首）；单纯匹配标题关键词会误杀《赋得…》《醉赋》这类 136 首正常诗，因为它们带同样的字。
- **新口径：tail 也按集子来（2026-12-06 用户明确要求，记住）**：`packPool(..., { perCollection: true })` 时每本集子自己的末片就是短片，不再把余数汇总成池级 `_tail-*`——**不再合并一个池下不同集子**。老池里历史遗留的混合尾片仍在（shiji 28 片、ciji 10 片），但后续补丁不得再往里加新集子的余数。改单本集子的正确做法：① 重写目标集子全部片，含短末片；② 只从旧尾片里摘掉该集子的记录，其余行逐字节原样保留、不重排不换片号（HEAD 的 shiji 28 片尾片里只有 `_tail-07/08` 含陆游，所以 diff 只该有这 2 片）；③ 多出来的旧片用 `rename` 挪到 `.workbuddy/tmp/`（safe-delete shim 的 unlink 不可靠）。首版按老口径全局重排，白改了 22 片尾片，被用户指出后返工。分片 JSON 是 **compact 无空格**（`JSON.stringify` / Python `json.dumps(separators=(',',':'))`），别用 Python 默认空格重排，否则全部行都算改动。参考 `scripts/fix-luyou-split-heads.mjs` 的写盘段。

## 治理控台的原始资料定位（2026-12-05）

`governance/server.py` 以 `governance/sources-map.json` 为池→源目录的依据（按 mtime 重载），不要退回手写目录表：`sources` 下既有 `*/raw` 布局，也有 `gushiwen` / `mingcizong` / `ziyexing` / `mingshi-biecai` 这种直接放 HTML/JSON 的布局，只扫 `raw` 会漏掉大批诗。映射取自 `index.json`，**不含离线池 quansongshi**，所以手写兜底要留着。用户明确：`songmingjiaci` 是刚抓取、待人工审核的池，离线池先不管。

## 全唐诗源数据自带废条目 + li_jing 池已移除（2026-12-05）

- **chinese-poetry 仓库 `全唐诗/poet.tang.*.json` 本身有 180 条 `paragraphs=["。"]` 的坏条目**（敦煌残卷/补编数据转换丢文），别再怀疑管线；外部库不在本机时可从 GitHub raw 整套下载对照（已存 `sources/chinese-poetry-tang/`，gitignore）。同类的还有 qianjiashi.json 的组诗未展开结构（paragraphs 元素是 `{subchapter, paragraphs}`，适配器已修）。御定全唐詩不含补编诗，回填无门。清理脚本 `scripts/fix-empty-body.mjs` / `fix-qianjiashi.mjs`（判据「正文零汉字」，先写后删）。
- **li_jing 池已整体移除**（唯一记录就是废数据）：index.json 无此池，`store.js` 默认开关残留无害，校验自动跳过。ciji 2 条正文全 `□` 是词牌缺字的文献原貌，**不要当 bug 清**。

## 典藏网词集序/正文切分靠格律签名，不靠文本启发式（2026-12-05）

典藏网把词和散文序统一按固定宽度硬换行折成 `<p>`，段落是否以句读收尾只是折行运气——**纯文本启发式（序尾带不带句读）天然不可靠**。`build-ciji-additions.mjs` 重写后的可靠解法：用池内 `stanzas` 字段的「每片每句汉字数」序列作词牌格律签名贪心拼装，候选再按**同作者全宋词基准**（zdic/songci 原词 6-gram Jaccard，含 union 分母）打分取最高。三个口径坑：① STANZA_N 只统计**带 stanzas 字段的记录**取众数（无字段双调词算 1 片会全盘劣化）；② SIGS 构建要滤掉单片 <14 字或 <2 句的碎片签名（御街行混过 `7`、`4-4-5`）；③ 评估用 Jaccard 而非单向包含（「半首词⊆全文」会漏报）。典藏网 HTML 的 `&ldquo;` 等实体入库前要解码。无签名词牌只能走兜底启发式，剩余误切（台城路 ×4 等）需人工。

## 实体与合体字标记（2026-12-05）

HTML 实体（`&ldquo;` / `&#x3000;` / `&#34;`）和尖括号合体字标记（`&lt;黑宛&gt;` = 黦 这类）统一走 `scripts/lib/entities.mjs`（decodeEntities + resolveComposites），四个 build 脚本都已接入；数据侧修复脚本是 `scripts/fix-entities.mjs`（幂等，可复跑）。**id 重算口径**：title/lines[0] 变了才重算，公式要先在旧字段上试 `collection|title|author|lines[0]` 与 `collection|title|lines[0]` 两种（gushiwen-ming 系构建不含作者），能复现旧 id 的才算数。`build-gushiwen-ming` 的 clean 把 `\u3000` 折叠成半角空格，所以组诗标题分隔符落库要用半角空格。`{部件}` 花括号记法（`{鱼且}`/`{艹/尔}` 等，全库数百处）是另一套合体字/缺字记法，**尚未治理**，别和尖括号混为一谈。

## 按-语与尾注簇的口径（2026-12-05 两轮）

tang 池校注移 note 的两条铁律：① **诗不需要写 stanza 字段**——修复脚本只在记录原有 stanzas 时重建，没有就不新增（tang 的 stanzas 是多段诗构建自带，5576 条）；② 尾注簇用**反向匹配**（末尾剥句读→「）」回溯找「（」→向左聚合相邻「）」组），从后往前接力跑：移走尾簇会暴露前面悬空的「（」残段，幂等脚本再跑一遍即可。范围仅 tang（ciji 的（年少）（女儿）是采莲子/竹枝和声词，属正文）。`splitClauses` 按 `。，；：？！` 后切**包括逗号**，重切会把「X，Y。」拆成两行，属预期（render 对无 stanzas 记录会两句一行重排）。

**纯标点行合并的判据坑**：`hasCJK` 只认 CJK 区间——「□」（U+25A1 缺字占位）不算汉字，□ 行会被误当纯标点行合并进前一行（上一轮就因此把缺字首联两行并成一行）；「空」是汉字没事。若再做行合并，□ 要当内容处理。合并改了 lines[0] 必须**重算 id**（当时漏了 9 条，已补修）。整条正文就是说明文字的存目记录（「（案《全唐诗》无崔致远诗…）」这类）不能移 note（正文会变空），保留原样。
