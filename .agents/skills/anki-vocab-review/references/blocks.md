# Anki 原卡组块操作与持续更新

学习者已要求现有和以后加入的阅读生词都建立组块，保留原来的独立复习方式。学习入口在 Anki，按主题查看用「浏览 → 标签 → 词汇组块」。翻面后点「关系图」，高亮的是本词，点各节点可查看同组词的关系、英文、已有中译与出处，勾选「遮住英文」后点词可逐项揭晓。关联组在主图末尾折叠。节点是原卡内容的本地快照，组内联想不评分。整个展示不访问任何网站、远程脚本或额外插件。

## 接手和查证

1. 在项目根目录运行 `python3 scripts/anki_organize_scan.py`。Anki 未连接时按 [operations.md](operations.md) 排查。`pending / items` 是原有卡片内容队列，`blockPending / blockItems` 是组块队列。两项都为零才结束日常扫描。完整清单在 `output/anki-organize/pending.json`。`check_group` 表示未编排，`sync_map_or_tag` 表示卡面或标签有差异，`check_index` 要先排查索引。不要把正文的待补配图等同于未分组，也不要因为组块有变化而重做未变的正文或媒体。
2. 用 `python3 reading_anki_review.py show 笔记ID` 查 `Word / Meaning / Example / ExampleMeaning / NaturalExample / Source`。词形相同亦要核对语境。按 `noteId` 在 `anki_blocks.json` 定位，不能按序号或相似拼写盲配。新入卡后重新扫描。文章或课程更新后，仅复核有实际语境联系的现有卡，不因出文章自动建卡。
3. 先完成已授权的正文整理，再同步关系图。如改动原句、译文、补充例句或出处，检查所有引用该原卡的图。词义变化要主动判断是否需改组，不能只看拼写或静态指纹。对照旧卡人工编辑，保护用户内容。

## 编排

`anki_blocks.json` 为版本 1 的编排源，`groups` 中每组有稳定的 `id`、`topic`、`title`、`anchor`、北京时间 `updated` 日期、按分支连续排列的 `nodes`。参考 `habits`、`look`、`prices` 的实际记录。调整组块前保留上版索引，更新受影响组的日期。脚本把标题中的空白去掉后用作末级标签，组名要易懂且唯一。

- 节点填真实 `noteId`、去掉 HTML 并还原实体的准确 `term`、表达关系的 `branch`、本语境的 `gloss` 与简短具体的 `relation`。第一优先级是说清它与相邻词怎么联系、为什么容易混。用人物、语境、动作先后、近反义、真实构词、语法或概念区别分支。写清某个例子是对照还是因果。例句和来源由原卡读取，不能编造原文。
- 每个笔记在所有组中恰有一次 `"primary": true`，其余关联位置省略此属性。一张对比卡如 `stick / stick to` 仍然是一个节点。一个组通常 5–12 个节点，密切相关的 2–4 个词可先成小组。超过 12 个按真实关系拆分。不要把同批新词假定为已掌握。使用熟悉场景或有记录的文章作为 `anchor`。
- 没有可靠联系时保留在待编排队列，如实报告。新增某个语境后要复查能否纳入。发现已删、移出牌组或更名的原卡，先确认真实状态，再修正引用、各组主归属和相关说明。不得为了通过校验新建重复笔记或把原有归属整个抹掉。

## 写入与验证

1. 运行 `python3 scripts/anki_blocks.py` 生成 `output/anki-blocks/时间戳/preview.json`。核对 `pending`、`edits` 中目标、预期字段、要增删的标签和分支。不可仅凭预览计数宣称已写入。没有差异时无需写入。
2. 运行 `python3 scripts/anki_blocks.py --apply 这次的preview.json实际路径`。脚本会校验预览、备份模板和目标笔记、核对牌组与字段、在原卡更新差异并读回。只写 `PrimaryBlock`（主组名）、`RelatedBlocks`（其他组名）、`KnownAnchor`（场景）、`RelationNote`（一句联系）、`MapId`（内部主组 ID）、`MapPreview`（本地关系图）和 `词汇组块::` 前缀下的标签。不要手写转义后的 HTML。遇到旧版项目模板时只迁移可识别版本，用户定制模板按 [design.md](design.md) 核对。保留原标签、图片、原句、笔记和卡片号、复习历史、FSRS 及到期日。不要移动牌组、另建整组复习卡或调用评分。
3. 核对输出的 `report.json`、剩余 `pending`、各标签检索结果与 `verified-ids.txt`。脚本会逐张核查 Anki 返回的正反面和复习字段。可用 `python3 scripts/anki_blocks.py --verify` 全量只读复核。再运行 `python3 scripts/anki_organize_scan.py` 看 `blockPending` 是否归零。`--apply` 仅为原内容完整且未变的旧记录更新指纹，未完成的配图或构词仍需分别处理。遇到中断或并发修改，读回实际状态后重新预览并仅续写差异。不要重复加卡。
4. 如改卡面，使用真正的卡片 HTML 核对折叠、当前词高亮、关联组、遮词与展开，检查窄屏及夜间模式。说明实际核对方式，不声称在未测试的设备上已验收。只改组块的请求不应顺带改写原释义或调整排程。
