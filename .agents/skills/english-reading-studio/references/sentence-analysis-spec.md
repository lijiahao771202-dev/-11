# 深度中英与语法解析硬规范（所有 AI 通用）

> 适用范围：Codex（GPT）、Antigravity（Gemini / Claude）、Claude Code、Gemini CLI 生成的所有知识课与精读文章。  
> 核心原则：**严禁偷懒留空、严禁只给译文不讲透、严禁漏掉明显短语与句法结构。** `reading_catalog.py --check` 会按本规范执行程序硬校验，不达标一律无法入库。

---

## 一、每句 `sentenceAnalysis[sid]` 的 6 项内容与硬底线

```json
"p2s2": {
  "translation": "自然流畅的整句中文译文（必写）",
  "plainExplain": "大白话点拨：用 2–3 句最接地气的人话重讲核心意思，并点明它和上一句的逻辑关系（知识课全篇 ≥ 60% 句子必写，所有 ≥ 20 词的长句一律必写）",
  "readingSteps": [
    {
      "role": "精准中文语法角色（每块必写，禁止写“片段 1”或留空）",
      "en": "按英文顺序切分、逐字匹配原句的片段",
      "zh": "顺读译意"
    }
  ],
  "vocab": [
    {
      "word": "难词、学术词、熟词僻义或易错词",
      "pos": "n. / v. / adj. / adv.",
      "zh": "本句语境义",
      "note": "防误译提醒、词根/对比或语境用法"
    }
  ],
  "phrases": [
    {
      "en": "句中短语/固定搭配/介词组合/学科术语短语",
      "zh": "地道中文",
      "note": "结构边界、介词搭配或防看串说明"
    }
  ],
  "grammar": [
    {
      "label": "具体语法点名称（每句至少 1 条，绝不允许 []）",
      "tag": "可选：重点复现 / 限定词避坑 / 省略陷阱 / 指代 / Anki 复现",
      "focus": "原句精确子串",
      "body": "详细拆解（≥ 30 字）：讲清谁修饰谁、省略或指代了什么、为什么这样译、容易怎么理解错"
    }
  ]
}
```

---

## 二、最容易偷懒的 4 个雷区与硬标准

### 1. 短语（`phrases`）——禁止漏抓！
不要以为只有生僻成语才叫短语。以下 4 类只要在句中出现，**必须**提取进 `phrases`：
1. **动词短语与介词搭配**：如 `give up`、`bring in`、`ask for`、`depend on`、`respond to`、`carry out`、`end up`、`settle into`、`cancel out`、`pay off`。
2. **高频功能/逻辑短语**：如 `in terms of`、`in spite of`、`instead of`、`as well as`、`up to`、`on the spot`、`at best`、`even though`、`rather than`、`willing and able to`。
3. **易看串的多词结构**：如 `the number of`（vs `a number of`）、`the difference between A and B`、`for every ...`、`during a given period`。
4. **学科核心多词术语**：如 `opportunity cost`、`consumer surplus`、`willingness to pay`、`marginal benefit`、`sunk cost`、`Nash equilibrium`。

- **硬门槛**：每句 `vocab` + `phrases` 合计 **≥ 1 条**（建议 2–4 条）；全篇包含 `phrases` 的句子占比 **≥ 50%**（建议 ≥ 75%）。

### 2. 大白话点拨（`plainExplain`）——真正讲“人话”，不要吝啬！
学习者正在用英文读全新的学科知识（经济学、博弈、谈判、AI），很多句子哪怕译成中文也偏书面或抽象。
- **触发条件（宁多勿漏）**：
  - 凡 **≥ 20 个英文词**的句子：**一律必写** `plainExplain`；
  - 凡涉及**新概念定义、因果推理、假设条件、数字计算、转折反差、反直觉结论**的句子：**一律必写**；
  - 整篇知识课中，带 `plainExplain` 的句子占比必须 **≥ 60%**（建议 70%–85%），只有极简过渡句（如 “Consider a simple example.”）才可省略。
- **写法要求（≥ 30 字）**：
  - **禁止把 `translation` 换两个近义词抄一遍**！
  - 必须做到：① **说白了就是……**（用日常买菜、上班、点咖啡式的直白中文重讲核心意思）；② **点透上下文逻辑**（说明这句是在举例、给前一句打补丁、限定适用边界，还是引出核心结论）。

### 3. 语法与易错点（`grammar`）——禁止 `[]` 和一句话敷衍！
- **无论是否有题目，每一句都必须至少有 1 条 `grammar`（绝不允许 `grammar: []`）**。
- **严禁混排塞字段**：禁止把 `词语：`、`短语：`、`通俗理解：`、`理解提示：` 拼进 `grammar[].body` 里挤成一坨！词语和短语必须放入 `vocab[]` / `phrases[]`，大白话必须放入 `plainExplain`，`grammar[].body` 只写纯语法与易错点讲解（`reading_catalog.py --check` 已加硬拦截）。
- 每条 `grammar.body` **必须 ≥ 30 字**（硬校验底线 25 字），必须讲透具体机制：
  - 指出真实主语/谓语/宾语或从句嵌套层级；
  - 点明省略成分（如并列省略主谓、定语从句省 `that/which`）或代词回指对象（`it / that / this / one / ones` 到底指谁）；
  - 点明限定词/情态词边界（`may / must / only / rarely / unless / up to / given`）；
  - 明确说出学习者最容易误读或看串的地方。

### 4. 句子骨架（`readingSteps`）——每块必填精准 `role`
- 按英文原句顺序切成 2–5 块，`en` 必须逐字按顺序匹配原句；
- 每块必须填精准的语法角色 `role`（如 `主句主干`、`条件状语从句`、`介词短语作后置定语`、`动名词作主语`、`现在分词伴随状语`、`同位语说明`），**绝不允许留空或填 `片段 1`**。

---

## 三、正反案例对照

### ❌ 不合格（偷懒典型，会被校验拦截）
```json
{
  "translation": "如果你花50元买下它，你就获得30元的消费者剩余：你的支付意愿和你实际支付价格之间的差额。",
  "readingSteps": [{"en": "If you buy it for 50 yuan,", "zh": "如果你50元买下它"}, ...],
  "vocab": [],
  "phrases": [],
  "grammar": []
}
```
问题：缺 `role`、漏了 `buy ... for` / `consumer surplus` / `willingness to pay` / `the difference between A and B`、`grammar` 为空、缺大白话点拨。

### ✅ 合格示范
```json
{
  "translation": "如果你花 50 元买下它，你就获得了 30 元的消费者剩余——也就是你的最高支付意愿与实际支付价格之间的差额。",
  "plainExplain": "说白了：这 30 元不是卖家退给你的现金，而是你心里觉得“我本来愿意出到 80 块，结果只花了 50 块，相当于赚到了 30 块的心理实惠”。这句正式给上句的旧书例子起了个专业名字，叫“消费者剩余”。",
  "readingSteps": [
    {"role": "条件状语从句", "en": "If you buy it for 50 yuan,", "zh": "如果你花 50 元买下它，"},
    {"role": "主句主干", "en": "you gain 30 yuan of consumer surplus:", "zh": "你就获得了 30 元的消费者剩余："},
    {"role": "冒号同位语解释", "en": "the difference between your willingness to pay and the price you actually pay.", "zh": "即你的支付意愿与你实际支付的价格之间的差额。"}
  ],
  "vocab": [
    {"word": "surplus", "pos": "n.", "zh": "剩余；盈余", "note": "在经济学里指“多出来的那部分好处或余量”，此处特指心理估值高于实付价的差额"}
  ],
  "phrases": [
    {"en": "consumer surplus", "zh": "消费者剩余", "note": "微观经济学核心术语，衡量买家从交易中获得的净好处"},
    {"en": "willingness to pay", "zh": "最高支付意愿", "note": "名词短语结构：willingness + to do，表示心理能接受的最高出价"},
    {"en": "the difference between A and B", "zh": "A 与 B 之间的差额", "note": "注意 between ... and ... 跨度较长，先找 and 就能切清两边"}
  ],
  "grammar": [
    {
      "label": "冒号同位语 + 省关系代词定语从句",
      "tag": "省略陷阱",
      "focus": "the price you actually pay",
      "body": "冒号后的长名词短语作 consumer surplus 的同位语解释；结尾 the price 后省略了作 pay 宾语的关系代词 that/which，完整为 the price (that) you actually pay，用来与前面的 willingness to pay 形成对照。"
    }
  ]
}
```
