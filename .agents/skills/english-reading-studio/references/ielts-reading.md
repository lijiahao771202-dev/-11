# 剑桥雅思查找、核对与导入

## 1. 确认范围并查重

先读项目根目录的 `profile.md`、[雅思资料索引](../../../../雅思资料/资料索引.md) 和网站「历史文章 → 雅思」。通过 `GET /api/history` 同查 `articles`、`deletedArticles`，再查 `readings/ielts-*.json`。用 **Academic / General Training + 卷号 + Test + Passage + 篇名**比对。指定篇已经入库时沿用原 ID。收到未指定类别的雅思阅读请求，可以沿用项目已有的 Academic（A 类），交付时写明类别。

用户要真题时，选剑桥正式出版的 authentic examination papers。记录卷号、Test、Passage、原题号和 ISBN（可核对时）。考试日期须有独立依据才能写进 `exam.year`、`exam.month`。书的年份单独写 `source.publicationYear`。IELTS 官网的分题型和大字版样题用 `official-sample`，第三方编写的出版练习用 `published-practice`，仅在用户要相应材料时使用。 [IELTS 官方样题页](https://ielts.org/take-a-test/preparation-resources/sample-test-questions)

## 2. 找到卷面和答案

1. 优先找用户放在 `雅思资料/` 的同版 PDF、答案页或 Cambridge One 材料。用版权页、ISBN 和目录确认卷号、类别。需要在线找时，先用剑桥官方书页确认版次和材料性质，再用卷号、Test 和独特篇名搜出版社、学校或图书馆的卷面。书目可证明试卷来源，正文和题目以实际原卷页面为准。 [剑桥雅思 19 A 类书页](https://shop.cambridge.org/english/product/2700241558)
2. 找不到同版卷面或文本时查 GitHub。搜索示例中的卷号和篇名换成目标内容。仓库若只登记来源网址，从 `data.js`、`content/` 或 README 找到对应 URL。含 PDF、HTML 或 JSON 时直接检查文件类别、Test 和篇名，用卷面校对转录。公开仓库里的代码许可、项目标题和答案数组各有各的用途，试题身份以出版资料为准。已有网站通过文章 JSON 接入。 [GitHub 阅读索引](https://github.com/lincohlesteban-art/ielts-academic-platform)

   ```text
   Cambridge IELTS 19 Academic Test 1 Reading Passage 2 "The pirates of the ancient Mediterranean"
   Cambridge IELTS 19 Academic ISBN 9781009454735 filetype:pdf
   site:github.com "Cambridge IELTS 19" "Academic" "Reading"
   site:github.com "The pirates of the ancient Mediterranean"
   ```

3. 例子是《剑桥雅思 19》A 类。哈尔滨工程大学公开的扫描副本里，Test 1 的三篇从 PDF 第 18、22、27 页开始，Test 2 的 Passage 1、3 从第 42、50 页开始。Test 1 和 Test 2 阅读答案分别在印刷页 121、123，对应这个副本的 PDF 第 123、125 页。其他副本先查页码偏移，题后箭头可帮助找到书后答案。遇到链接失效或工具读不了 PDF 时，用同 ISBN 的其他可用副本或查看本地已有文件。 [卷面 PDF](https://heucice.hrbeu.edu.cn/__local/1/4B/94/5CE35126773B4ACAE92830665BF_32A1B380_2394ACA.pdf#page=18)

## 3. 逐项核对

- 对照 PDF 原页校对正文首尾、段落边界、匹配题段号、脚注、题型指令、题干、选项与顺序。可先用 `pdftotext -layout` 定位。遇到扫描错误、跨栏或字母混淆时渲染对应页核对。
- 用同一卷的书后答案逐题核对，再用正文找证据。如转载的题型指令或答案与出版卷不同，以出版卷为准。例如剑桥 19 A 类 Test 2 第 8–13 题原卷使用 **TRUE / FALSE / NOT GIVEN**。它与 **YES / NO / NOT GIVEN** 的作者观点题各按原题型保留。
- 只找到题干片段、答案表或据称是最近考试的回忆题时，继续用原文短片段、卷号或题号换来源。找不到可核验的原卷、原题或可靠答案，交付时指出该缺项。

## 4. 用现有网站入库

按[通用导入流程](import-reading.md)用一篇一份 JSON。ID 可用 `ielts-19-academic-test-1-passage-2`。设 `exam.type: "IELTS"`、`exam.set` 为 Test 数字、`exam.passage` 为篇号。`source.kind: "past-paper"` 用于核对过的正式出版卷，`source.url` 放官方书页，`pdfUrl` 和 `answerUrl` 放可访问的卷面及答案页。有页定位就加 `#page=N`。用 `source.materialLabel` 标明卷、类别和篇号，用 `source.setNumberNote` 标明原卷题号范围和站内实际提供的题号。逐句译文、英文顺序分块、具体语法和题干选项翻译都按通用流程准备。

现有题卡可以保留普通单选、判断题，以及每小题只选一个段落字母的匹配题。填空、共用摘要和要求选两项的题保留在原卷里，通过「查看原卷」打开。保留原题号及题型，交付时明确每篇站内可做题数和其余题目的入口。

先用 `python3 reading_catalog.py --check 文件` 校验，再用 `python3 reading_catalog.py 文件` 入库。多篇放入待练列表。最后用「历史文章 → 雅思」或 `/api/history` 核对篇数、卷次、题数及未读状态。
