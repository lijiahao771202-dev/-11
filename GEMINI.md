# 英语学习项目

先读 [AGENTS.md](./AGENTS.md) 和 [.agents/skills/english-reading-studio/SKILL.md](./.agents/skills/english-reading-studio/SKILL.md)。收到找真题、出阅读或导入请求，直接读并执行[真题查找与导入流程](./.agents/skills/english-reading-studio/references/import-reading.md)。用现有网站 <http://127.0.0.1:18766/> 交付；核实历史文章后再报告导入成功，无需重写 HTML 或调用旧 MCP 切篇。

**知识课与考试分开**：「用AIX英语学知识」新文章以真实学科知识为核心，实际核对书籍、教材、文献或可靠资料，讲清事实、机制、证据和边界，不出题，不套四六级写作。按 [知识课程规范](./knowledge_courses/CONTINUING.md) 接手；英语能力、已知词汇和个人卡点只用于表达与按需解释，不能主导正文。四六级和雅思真题走独立考试流程；保留已有知识课题目、作答及记录。写任何文章的 `sentenceAnalysis` 前必须先读 [深度中英与语法解析硬规范](./.agents/skills/english-reading-studio/references/sentence-analysis-spec.md)，严禁漏短语、严禁 `grammar: []` 或偷懒少写大白话点拨。新知识文章建议按 [知识可视化设计与接入规范](./.agents/skills/english-reading-studio/references/knowledge-visuals.md) 在顶层 `"visuals"` 中创造性地配 1–2 个自适应主题的 `svg` 或 `interactive` 交互图解。

写新知识文章前查询 `GET /api/knowledge/<学科 ID>` 的已读、近期划线、Anki 和顺畅度，并结合学习者的明确反馈；有新证据时增量更新 `profile.md` 第 1–3 节与评估时间，保留第 5 节。已读、未划线、查词和打开解析只作为线索，不能单独判断知识掌握或卡点毕业。

操作 Anki、检查阅读生词卡、补词根词缀和记忆提示、配图、优化卡面或桌面主题、查询或按要求优化 FSRS 时，使用 [Anki 操作、复查与样式维护](./.agents/skills/anki-vocab-review/SKILL.md)。

收到回译／听写请求时，使用文章悬浮工具栏的对应模式，先按[文章练习选句、改写与导入流程](./.agents/skills/english-reading-studio/references/backtranslation.md)询问用户要回译、听写、两者还是暂不准备；只生成已授权的范围，普通新文章不自动附送。根据本文与最新学习证据选句适度改写，记录来源与改写原因，标明 AI 改写，不冒充考试原句。回译使用用户自己修改的中文；听写默认不显示中英文，可手动开中文，音频与练习句一致。复用现有产品、导入器和本地检查，保留旧练习、草稿和历史；知识正文仍 questions: []。
