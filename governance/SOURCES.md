# 源数据映射（自动生成）

> 由 `scripts/build-sources-map.mjs` 生成于 2026-12-04T16:25:04.298Z，请勿手改。
> 池清单取自 `extension/data/index.json`；源文件优先取 `profiles.json` 的 `collections[].file`，其余由 `scripts/*.mjs` 的路径常量与 KEY 常量反推。
> 状态说明：`declared` 有显式源文件定义；`inferred` 由脚本常量反推可信；`weak` 仅按集子名匹配，需人工复核。

| 池 key | 集子 | 条数 | 源目录/源文件 | 主构建脚本 | 状态 |
|---|---|---|---|---|---|
| selected | 宋词三百首、绝妙好词 | 608 | `sources/guoxue/songcisanbaishou/items.json`<br>`scripts/juemiao-matched.json` | `scripts/add-juemiao.mjs` | declared |
| core | 唐诗三百首、宋词三百首、千家诗、诗经、楚辞、水墨唐诗 | 1299 | `全唐诗/唐诗三百首.json`<br>`宋词/宋词三百首.json`<br>`蒙学/qianjiashi.json`<br>`诗经/shijing.json`<br>`楚辞/chuci.json`<br>`水墨唐诗/shuimotangshi.json`<br>`sources/guwendao-songsan`<br>`sources/guwendao-songsan/items`<br>`sources/guwendao-core`<br>`scripts/xgushici-raw.json`<br>`scripts/zhang-ke-jiu-raw.json` | `scripts/verify-guwendao-core.mjs` | declared |
| su_shi | 全宋词 | 350 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| ouyang_xiu | 全宋词 | 231 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| xin_qiji | 全宋词 | 615 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| yan_jidao | 全宋词 | 243 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| wu_wenying | 全宋词 | 309 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| li_qing_zhao | 全宋词 | 46 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| liu_yong | 全宋词 | 200 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| fan_zhong_yan | 全宋词 | 3 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| yan_shu | 全宋词 | 131 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| jiang_kui | 全宋词 | 67 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| zhou_bang_yan | 全宋词 | 165 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| yue_fei | 全宋词 | 2 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| wen_tian_xiang | 全宋词 | 8 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| jiang_jie | 全宋词 | 96 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| li_yu | 全唐诗 | 16 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| wang_wei | 全唐诗 | 374 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| wen_ting_yun | 全唐诗 | 424 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| cen_shen | 全唐诗 | 401 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| gao_shi | 全唐诗 | 263 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| wei_zhuang | 全宋词、全唐诗 | 376 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| xue_tao | 全唐诗 | 94 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| feng_yan_si | 全唐诗 | 84 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| li_jing | 全唐诗 | 1 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| tao_yuan_ming | 陶渊明集 | 123 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| cao_pi | 曹丕集 | 59 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| cao_zhi | 曹植集 | 156 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| xie_dao_yun | 谢道韫集 | 3 | —<br>`scripts/xgushici-raw.json`<br>`scripts/zhang-ke-jiu-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| zhang_ke_jiu | 张可久曲集 | 825 | —<br>`scripts/zhang-ke-jiu-raw.json` | `scripts/build-zhang-ke-jiu.mjs` | inferred |
| cao_cao | 曹操诗集 | 26 | —<br>`scripts/xgushici-raw.json` | `scripts/build-author-pools.mjs` | inferred |
| tang | 全唐诗 | 57410 | —<br>`scripts/xgushici-raw.json` | `scripts/build-quantangwudaici.mjs` | inferred |
| songci | 全宋词 | 20889 | `sources/ciji-add`<br>`scripts/xgushici-raw.json`<br>`scripts/juemiao-matched.json`<br>`scripts/juemiao-raw.json` | `scripts/fetch-guoxue-songci300.mjs` | inferred |
| zdic | 全宋词（汉典） | 11277 | `sources/zdic-shi`<br>`sources/zdic-shi/raw` | `scripts/fetch-zdic-ciji.mjs` | inferred |
| ciji | 东坡词、东山词、东堂词、后村长短句、花间集、稼轩词、刘基词集、六一词、明词综、樵歌、全金元词、全唐五代词、山中白云词、小山词、惜香乐府、须溪词、杨慎词集、元好问词集、于湖词、尊前集、曹组词集、范成大词集、断肠词、梅溪词、竹斋诗余、竹屋痴语、龙洲词、姜夔词选、蒲江词、白石道人歌曲、漱玉词、知稼翁词、平斋词、无住词、樵隐词、酒边词、片玉词、坦菴词、溪堂词、归愚词、审斋词、筠豀乐府、姑溪词、丹阳词、海野词、逃禅词、石林词、淮海詞、东浦词、山谷词、圣求词、芦川词、和清真词、友古词、柳永词全集、安陆集、乐章集、珠玉词、李煜词全集、龙川词、花外集、草窗词、张翥词全集、高启词集、夏完淳词集、李攀龙词集、李梦阳词集、王世贞词集、陈子龙词集 | 19630 | `sources/ciji-add`<br>`sources/gushiwen`<br>`sources/ziyexing`<br>`sources/mingcizong`<br>`sources/daizhige`<br>`sources/shidianguji`<br>`sources/shidianguji/raw`<br>`sources/zdic-shi`<br>`sources/zdic-shi/raw` | `scripts/build-ciji-additions.mjs` | inferred |
| songmingjiaci | 东坡词 | 338 | `sources/shidianguji`<br>`sources/shidianguji/raw` | `scripts/build-songmingjiaci.mjs` | inferred |
| guwendao | 先秦诗文 | 250 | `sources/guwendao-xianqin` | `scripts/fetch-guwendao-songsan.mjs` | weak |
| shiji | 白居易诗全集、诚斋集、词曲(历代诸家)、杜甫诗全集、高启诗集、古诗源、古谣谚、简斋集、李白诗全集、临川集、李太白全集三十六卷、刘基诗集、刘因诗词集、李义山诗集、陆游诗全集、孟郊集、明诗别裁集、全汉诗、山谷诗集、十八家诗抄、石湖诗集、诗 (历代诸家)、蘇東坡全集、王冕诗文集、王右丞集笺注、婉约词、先秦汉魏晋南北朝诗、杨基诗选集、杨慎诗选集、元好问诗集、乐府诗集、玉台新咏、张羽诗选集、张翥诗全集、阮籍诗全集、谢朓全集、谢灵运诗全集、陶渊明诗全集、岑参集、陶渊明集、徐贲诗选集、何景明诗集、唐寅诗集、夏完淳诗集、徐渭诗集、李东阳诗集、李攀龙诗集、李梦阳诗集、王世贞诗集、袁中道诗集、袁宏道诗集、袁宗道诗集、谢榛诗集、谭元春诗集、钟惺诗集、陈子龙诗集 | 60794 | `sources/gushiwen`<br>`sources/ziyexing`<br>`sources/mingshi-biecai`<br>`sources/quansongshi/poems` | `scripts/build-gushiwen-ming.mjs` | inferred |
| yuanqu300 | 元曲三百首 | 274 | `sources/yuanqu300` | `scripts/fetch-yuanqu300.mjs` | weak |

## sources/ 目录

| 目录 | 体积 | 引用脚本数 | 关联池 | 状态 |
|---|---|---|---|---|
| `sources/ciji-add` | 1.1MB | 2 | ciji、songci | referenced |
| `sources/diancang-catalog` | 0.0MB | 0 | — | orphan |
| `sources/guoxue` | 15.8MB | 1 | selected | referenced |
| `sources/gushiwen` | 0.9MB | 2 | ciji、shiji | referenced |
| `sources/guwendao-xianqin` | 3.2MB | 2 | guwendao | referenced |
| `sources/mingcizong` | 0.5MB | 2 | ciji | referenced |
| `sources/mingshi-biecai` | 0.4MB | 1 | shiji | referenced |
| `sources/quansongshi` | 169.2MB | 3 | shiji | referenced |
| `sources/shidianguji` | 1.5MB | 2 | ciji、songmingjiaci | referenced |
| `sources/yuanqu300` | 2.4MB | 2 | yuanqu300 | referenced |
| `sources/zdic-ciji` | 6.4MB | 2 | — | referenced |
| `sources/zdic-quansongci` | 18.3MB | 2 | — | referenced |
| `sources/zdic-shi` | 78.7MB | 3 | ciji、zdic | referenced |
| `sources/ziyexing` | 1.9MB | 5 | ciji、shiji | referenced |

## 无脚本引用

- `sources/diancang-catalog`（0.0MB）

