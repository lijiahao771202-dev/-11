# 用AIX英语学知识 · 学科课程维护

**自选语言练习（2026-12-16）**：回译和听写已放在文章悬浮工具栏，均不要求每篇生成。先询问用户要哪一种或暂不准备，已明确授权的范围不重复问；用户只要文章时不要附送练习。获授权后按[文章练习流程](../.agents/skills/english-reading-studio/references/backtranslation.md)依据本文与最新学习证据选句改写，作为独立 articleId 题组入库，保留限定与来源。知识正文继续 `questions: []`，不把语言练习或逐词一致当作知识掌握、已读条件。

## 用户入口与文件

- 总入口是 `http://127.0.0.1:18766/#knowledge`。人工智能的目录、学习计划和「我的评估」在 `/#knowledge/ai`。从目录打开文章会进入同一阅读器，顶部「返回课程」可回目录。
- `knowledge_courses/<学科 ID>/PLAN.md` 保存学习方向、阶段目标、难度调整、续写次序与阶段复盘。网站展示其中的标题、二级标题、普通段落和短横线列表。
- 同目录的 `catalog.json` 记录顺序与身份。根字段有 `name`、`description` 和 `stages`。每个阶段有 `title`、`description` 和 `lessons`。每篇含 `number`、`title`、`articleId`。维持已定的篇号、篇名和 ID，按该学科当前目录和学习计划续写。人工智能的 10 个阶段用英文案例串联前面的知识。
- `readings/` 保存文章数据，`reading_history/` 保存作答和文章快照。新知识课无题，通过课程目录手动标记已读或撤销；带旧题的文章继续保留题目、作答与原有完成规则。课程与「历史文章」共用 `reading_library.json` 的已读状态。已删除的文章在「历史文章 → 已删除」里恢复，可接续原 ID 和作答。
- 学习者单独指定的主题可放在主线后的「专题阅读」阶段，新专题使用唯一文章 ID 和独立篇号，仍不出题。续写主线时优先按学科计划推进。

## 核心原则：通过英语学习知识

「用AIX英语学知识」全部现有和未来学科均以学到知识为目标，英语是理解知识的媒介，不是四六级或雅思考试训练。新文章不设计选择题、理解题或其他测试题，`questions` 写空数组；旧知识文章原有题目、答案和学习记录保留并照常显示。四六级、六级、雅思的真题和练习独立按考试流程执行。

正文首先要解决一个具体而有价值的真实问题：说明事实与背景、知识机制、推理过程、证据和适用条件，必要时呈现对照、数据及争议，让读者获得明确的新知识。避免空泛建议、换皮假设、四级套路和为凑字数重复结论。实际阅读并核对可信书籍、教材、文献、官方资料或严肃报道中的相关章节、数据与结论，来源可追溯；注明版本、章节、页码或链接。清楚区分事实、作者或研究者的解释、AI 自拟假设和不确定之处，不能把假设包装成实测结果或声称核对未读过的资料。若资料无法核实，换可靠来源或如实报告，不编造引用。

阅读用户的学习档案与近期课程证据，利用已知概念、阅读难点、划线和词汇安排清晰表达与按需解释，但不得为了复现语法、塞入生词或出题改写知识论证。使用自然、准确的英语，篇幅由知识内容与论证需要决定，不设四六级等级或固定词数；复杂概念可分篇或在原句旁按需解释，保持知识深度。辅助解析默认收起，但**每一句的解析质量必须饱满详尽**，严格遵守 [深度中英与语法解析硬规范](../.agents/skills/english-reading-studio/references/sentence-analysis-spec.md)，严禁以“简单句”为由留空语法、漏抓短语或省略大白话点拨。

## 收到「继续学人工智能」或「下一篇」时

1. **强制前置维护（无论哪个 AI 接手都必须先做）**：读该学科的计划和目录，并调用 `GET /api/knowledge/<学科 ID>` 核对最新实时数据：
   - **⓪ 先看文章反馈**：目录可点「评价／已评价」打开弹窗，正文入口共用记录；现支持十维反馈，新增五项默认收在「更多维度」。知识收获、证据来源、逻辑衔接、篇幅与密度也要读取，缺失维度不补分，篇幅／密度和英文难度以中间值合适为目标。必读[评分反馈与作者记录完整流程](../.agents/skills/english-reading-studio/references/article-feedback.md)，实际读取顶层 `articleFeedback` 的 `recentChanges`（修改／撤回）、`recent`（最新有效的多维评分与建议）和 `activePreferences`（本学科长期文字偏好）。优先采用最新明确意见，旧反馈约 30 天权重减半；长期建议不自动过期，冲突按最新适用指示处理。不算总分，英文难度不是越高越好。写前在本学科计划记具体落实方案，写后补实际位置；不可把文章体验评价当知识测评。
   - **① 已读进度（以标记完成为主）**：看 `completedArticles`（优先 `reading_library.json` 的 `isRead: true` + `readAt`，同时兼顾交齐题目的篇目）；
   - **② 带时间戳的近期划线**：看 `recentMarks`（重点处理 `isNewSinceReview: true` 的新划线，旧划线按滑动窗口衰减）；
   - **③ Anki 活跃词与顺畅度**：看已自动过滤 `interval >= 14` 天熟词后的 `ankiVocab`，以及基于 `reading_signals.json` 的 `fluency`（`easy / balanced / challenging`）；
   - **④ 增量维护 `profile.md`**：若 `reviewMeta.needsProfileUpdate` 为真，结合具体新证据更新第 1–3 节和北京时间评估时间，不动第 5 节自动块。查词、打开解析、未划线、未作答和 `fluency` 只是阅读行为线索；不能单凭它们或已读标记判断知识掌握、英语毕业或应降低知识深度。用户明确反馈优先于间接指标。
2. 找第一个 `status: "planned"` 的条目，核对固定 ID 和标题。已删除的篇目仍占用原位置，可用现有历史恢复。优先依据该学科的已读文章、用户提问、笔记及明确反馈了解已知知识和未解问题；证据不足就标明未知，不凭未提问推断掌握。
3. 以本页核心原则查阅资料并写英文正文。写完前检查：读者能具体解释什么以前不知道的现象或机制？证据是否直接支撑关键结论？是否把事实、解释、假设和边界区分清楚？每段是否推进理解？不合格则重写。自写内容用 `source.kind: "original"`，在 `source.library` 放经核对的 `{ "label": "...", "url": "https://..." }` 参考链接；本地书籍记录版本和具体页码。
4. 按[阅读导入字段说明](../.agents/skills/english-reading-studio/references/import-reading.md)、[深度中英与语法解析硬规范](../.agents/skills/english-reading-studio/references/sentence-analysis-spec.md)与[知识可视化设计与接入规范](../.agents/skills/english-reading-studio/references/knowledge-visuals.md)准备文章 JSON。建议在顶层 `"visuals": [...]` 中围绕核心机制创造性地配备 1–2 个主题自适应的 `svg` 或 `interactive` 交互图解（不局限于固定模板，默认收起、按需展开）。`id` 使用目录的 `articleId`，`knowledgeCourse` 写学科 ID，`exam.type` 写 `other`，`questions` 写 `[]`；不为通过校验编造题目。但 `sentenceAnalysis` 必须完整达标并能通过 `reading_catalog.py --check` 硬校验：每句必填 `role`、每句 `grammar` ≥ 1 条且 `body` ≥ 30 字（绝不允许 `[]`）、每句 `vocab + phrases` ≥ 1 条且全篇含短语句 ≥ 50%、全篇 `plainExplain`（大白话点拨）覆盖 ≥ 60% 且所有 ≥ 20 词长句一律必填。既有知识文章及其题目、作答与个人记录不改写。
5. 从项目根目录校验并导入。以下以第 06 篇为例。普通导入后从课程目录核对标题、正文、来源、无题状态、解析和「返回课程」。学习者要求马上开始时，从该目录打开指定篇目。

```bash
python3 reading_catalog.py --check /tmp/knowledge-ai-006.json
python3 reading_catalog.py /tmp/knowledge-ai-006.json
```

## 如何看评估并调整教学

- 新文章 JSON 必填 `authorship: {"assistant": "实际写作 AI", "model": "可核实的实际模型"}`；模型未知可省略 `model`。阅读器、历史、目录自动显示作者后缀，不要把后缀直接写入标题。旧文章无证据不补造作者。详见[评分反馈与作者记录](../.agents/skills/english-reading-studio/references/article-feedback.md)。
- `assessment.reviewMeta.newFeedbackSinceReview` 包括新增、修改及撤回反馈。有新反馈时核对日期、文章和版本，增量更新档案的偏好／体验，不能把它记为知识测评。若撤回或新意见推翻旧偏好，要同步纠正旧观察，不机械累加矛盾结论。

- 「我的评估」的「AI 教学复盘」显示 `profile.md` 第 1 节。每次续写前查看最新证据；有新已读、划线或 Anki 生词时，结合具体记录更新观察和北京时间戳。阅读行为不等于知识测评，不能据此自动断定已掌握或毕业。修改限第 1–4 节并保留第 5 节自动块。
- 先综合 `completedArticles`（标记已读为主）、`recentMarks`（带时间戳）、`ankiVocab`（已过滤熟词）、`fluency`（解析展开与查词顺畅度）以及可选的 `events.jsonl` 核对上次评估之后的增量记录。写进档案的观察要有具体文章、划线、词汇或作答作证据，并据此更新活跃卡点池与下一次训练重点。
- 每完成三篇，可依据已读、用户提问、笔记及明确反馈，在课程「阶段复盘」记下确有依据的知识收获、未解问题和阅读困难，证据不足明确保留未知；不为了复盘出题。
- 若写到算法、模型实验或研究结果，由正文带读过程、数据、比较、结论和限制；复现概念是为理解后续知识，不安排考试式测验。日常续写沿用现有阅读器，保留旧作答、旧记录和档案第 5 节。

## 人工智能各阶段的英文参考资料

- 搜索、约束、不确定性决策和强化学习。优先从小规模图搜索、频数表和策略对照的例子切入。[ACM/IEEE-CS/AAAI CS2023 AI Core](https://csed.acm.org/ai-cs-core/)、[UC Berkeley CS188 教材](https://inst.eecs.berkeley.edu/~cs188/textbook/)
- 机器学习、模型评估、网络及其数学。用公开教材的图表和例子解释指标、基线和数据适用范围。[Google Machine Learning Crash Course](https://developers.google.com/machine-learning/crash-course)、[Dive into Deep Learning](https://d2l.ai/)、[Datasheets for Datasets](https://arxiv.org/abs/1803.09010)
- 语言模型、生成和检索。核对来源版本，按篇目选章节或实验，读清原文报告的任务、指标和适用范围。[Stanford CS336](https://cs336.stanford.edu/)、[Speech and Language Processing](https://web.stanford.edu/~jurafsky/slp3/)、[RAG 原始论文](https://arxiv.org/abs/2005.11401)
- 系统风险和阶段教学。用以人为本的视角选案例，让核心概念在间隔一段时间后的新文章中再次出现。[NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework)、[UNESCO 学生 AI 能力框架](https://www.unesco.org/en/articles/ai-competency-framework-students)、[美国教育部 WWC 学习指南](https://ies.ed.gov/ncee/wwc/PracticeGuide/1)
- 第 97–99 篇可以从研究原文选段。比较天气预报的变量和时效、语音识别研究的样本及分组结果、AI 家教试验的对照组及测试时点。[GraphCast 论文](https://doi.org/10.1126/science.adi2336)、[语音识别研究](https://doi.org/10.1073/pnas.1915768117)、[大学物理 AI 家教研究](https://doi.org/10.1038/s41598-025-97652-6)、[高中数学 AI 家教研究](https://doi.org/10.1073/pnas.2422633122)

## 《谈判力》连续伴读

「继续谈判心理学」或「继续《谈判力》」进入 `/#knowledge/negotiation`。先读 [本书学习计划](negotiation/PLAN.md) 的篇号与原书页码对应，再打开 [2011 年第三修订版原书](negotiation/sources/getting-to-yes-2011-third-edition.pdf) 阅读相应小节。按原书小节和段落顺序续写，正文保留案例事实、论证中的因果关系、术语和适用条件。长度由原书论证和案例决定，密集小节可分开读。调整句式及难词时逐项回查原书。逐篇标明原书章号、PDF 页码和对应小节，准备默认收起的中英解析，不出题。每次只准备学习者要读的下一篇。

## 《博弈心理学》精读课程

「继续博弈心理学」进入 `/#knowledge/game-psychology`。先读 [学习计划](game-psychology/PLAN.md) 与 [固定目录](game-psychology/catalog.json)，核对最新学习证据。按真实案例、策略机制、研究证据和适用条件续写；长度由内容决定，按需中英解析，不出题。

## 《经济学》精读课程

「继续经济学」进入 `/#knowledge/economics`。先读 [学习计划](economics/PLAN.md) 与 [固定目录](economics/catalog.json)，核对最新学习证据。选择具体经济现象，查阅教材、研究或可靠报道，讲透机制、事实、证据和边界；长度由内容决定，按需中英解析，不出题。

## 《CBT 与 MBCT》系统精读课程

「继续学 CBT」「继续 CBT 与 MBCT」进入 `/#knowledge/cbt-mbct`。先读 [学习计划](cbt-mbct/PLAN.md) 与 [固定目录](cbt-mbct/catalog.json)，核对最新学习证据与站内反馈。严格依据权威临床心理学教材、循证指南与经典研究推进 8 阶段 48 课路线，讲清认知与行为机制、实验/临床证据、操作逻辑及安全边界（不将科普替代专业诊疗）；长度由内容决定，全句按需中英解析，不出题。

## 新增经济学、心理学等学科

创建 `knowledge_courses/<学科 ID>/PLAN.md` 和 `catalog.json`。学科 ID 使用小写字母、数字或短横线。先规划知识顺序、阶段目标和选材，再准备首批文章。篇号从 1 连续排列，文章 ID 在网站唯一，例如 `knowledge-economics-001`。复用同一评估字段。首页读取课程配置来显示学科卡片和目录。
