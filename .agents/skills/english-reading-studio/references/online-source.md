# 在线真题接入：沿用现有读取器

这是[真题查找与导入流程](import-reading.md)第 3 节的分支。只有需要用在线原文原题时才读。普通附件或明确可导入的文本直接做完整文章 JSON，无需碰 `reading_source.py`。

## 先看网址和篇号是否已登记

`reading_source.py` 的 `SOURCE_CONFIG` 登记的是网站已经能读取的**准确网址与篇号**。`source.url` 供核对出处，`source.liveUrl` 才用于加载。`liveUrl` 要与 `SOURCE_CONFIG` 的键完全一致（通常不带 `#careful`），且要有对应 `answer_indexes`。`source.passageIndex` 从 0 开始：`0` 是第一篇（通常 46—50），`1` 是第二篇（通常 51—55）。与之对应的 `exam.passage` 从 1 开始。

例如下面这条命令列出当前进程可用的来源和篇号，不启动服务，也不写入文章：

```sh
python3 - <<'PY'
from reading_source import SOURCE_CONFIG
for url, entry in SOURCE_CONFIG.items():
    print(url, 'passageIndex:', sorted(entry['answer_indexes']))
PY
```

如果找到了登记的同一篇，从项目根把下列命令换成实际网址和篇号，读取供备讲的句子 ID、原句分段和题号。示例是既有篇目，只用于示范读取：

```sh
python3 - 'https://eol.nju.edu.cn/cet4/papers/202412-1.html' 0 <<'PY'
import sys
from reading_source import load_original

original = load_original(int(sys.argv[2]), sys.argv[1])
for paragraph in original['paragraphs']:
    for sentence in paragraph['sentences']:
        print(paragraph['label'], sentence['sid'], sentence['html'])
for question in original['questions']:
    print('Q', question['number'], question['prompt'])
PY
```

将读取结果与独立来源核对以后写教学数据：

- `source.kind` 为 `past-paper`；保留 `url`、`liveUrl`、`passageIndex`、发布方、参考答案来源 `answerUrl`，有高校原卷可加 `pdfUrl` 或 `crossCheckPaper`。若套号冲突写入 `setNumberNote`。
- `paragraphs` 填 `[]`，`questions` 按源页顺序写**完整一组**题；每题写原 `number`、题干译文 `promptZh`、按原选项顺序逐项填写的 `optionsZh`、`cat`、`pill`、`evidenceSid`、`hints`、`explain`。网站会补 `prompt`、`options` 和 `answerIndex`。题干和选项译文在当前题的「看题目翻译」下同时展开，不修改源页英文或提供解题线索。
- `sentenceAnalysis` 用 `load_original` 给的所有 `sid`，例如 `real-s1`。`words: [0, 3]` 对应该句的第 0、1、2 个词；如果不用词号，可在 `readingSteps` 写精准的 `en`，在 `grammar` 写对应的 `focus`。不要凭手抄重新分句，再拼到在线数据上。

## 同结构的南京大学新试卷

当目标篇没有登记、同时找不到该篇已登记的另一可用来源时，查看试卷能否沿用现有南京大学格式。这个分支只为**确需接入的已核对来源**增加 `SOURCE_CONFIG` 的登记项，沿用现有读取器；不新增网页、前端模板或 API。用户如果明确限定不改项目代码，则只走可用数据方式，或说明需要的实际条件。

1. 打开实际南京大学试卷，核对 `#careful` 下有目标 `.careful-passage`、`.passage`、带题号及答案的 `.q`；官网样式改变或缺题时，回找替代来源。再用独立题页/PDF 对照段落、正文、原题、顺序和参考答案。尤其先按独立材料确定段落的边界：有些南京大学页把整篇正文显示在同一文本块里。
2. 用**原项目的清理与分句函数**计算校验值、题号和答案索引。在下方命令替换成实际网址、实际篇号；命令中既有来源仅示范参数。用输出的句子顺序和独立材料确定每段有几句，不能按人数或大意硬切。

   ```sh
   python3 - 'https://eol.nju.edu.cn/cet4/papers/202412-1.html' 0 <<'PY'
   import re
   import sys
   from hashlib import sha256
   from urllib.request import urlopen
   from reading_source import SourceParser, clean, split_quoted_sentences

   url, index = sys.argv[1], int(sys.argv[2])
   if not re.fullmatch(r'https://eol\.nju\.edu\.cn/cet4/papers/[0-9]{6}-[0-9]+\.html', url) or index not in (0, 1):
       raise SystemExit('请填实际南京大学四级试卷链接（不带锚点）和 0/1 篇号')
   with urlopen(url, timeout=15) as response:
       raw = response.read().decode('utf-8')
   parser = SourceParser()
   parser.feed(raw)
   section = parser.root.find_all(element_id='careful')[0]
   passage = section.find_all(cls='careful-passage')[index]
   text = clean(passage.find_all(cls='passage')[0].text())
   questions = passage.find_all(cls='q')
   numbers = [int(q.attrs['data-no']) for q in questions]
   expected = list(range(46 + index * 5, 51 + index * 5))
   if not text or numbers != expected or any(
       [o.attrs.get('data-key') for o in q.find_all(cls='opt')] != list('ABCD')
       or q.attrs.get('data-ans') not in list('ABCD') for q in questions
   ):
       raise SystemExit('试卷结构、题号或答案不符，回到来源核对')
   print('passageIndex:', index)
   print('passage_hashes:', sha256(text.encode('utf-8')).hexdigest())
   print('question_numbers:', numbers)
   print('answer_indexes:', tuple('ABCD'.index(q.attrs['data-ans']) for q in questions))
   for sid, sentence in enumerate(split_quoted_sentences(text), 1):
       print(f'real-s{sid}:', sentence)
   PY
   ```

3. 向 `SOURCE_CONFIG` 加一条实际网址，用 `passageIndex` 作以下三个字典的键。`paragraph_sentence_counts` 写核对出的每段句数元组；`passage_hashes` 写上述 SHA-256；`answer_indexes` 写站内答案索引元组（A=0、B=1、C=2、D=3），再通过独立来源核对答案。格式参照当前 `SOURCE_URL_202412_SET1` 条目。如果网址已经登记，只补缺失的篇号，保留已有篇号；旧条目用了不同分段方式时，优先沿用它，避免旧篇句子 ID 发生变化。答案有争议时按主流程标注，不能为让校验通过随意改答案。登记后用上一节 `load_original` 实际核实分段、句子 ID、原题及参考答案，再写 JSON。
4. 文章草稿通过 `reading_catalog.py --check` 后，回主流程导入。**若改过来源登记，在新进程校验通过并不等于运行中的网站已更新。** 沿用网站的原启动方式重新加载服务后，再验证打开。若已确认有正在作答的设备，先准备数据并保留当前页，等合适时机重载。不要打开第二份站，也不要改端口。需要识别本机服务时，可用 `lsof -nP -iTCP:18766 -sTCP:LISTEN`，确认是本项目的阅读进程后再处理。

如果来源需要登录、结构不同或无法确认可在现有站使用，优先找同篇其他可信渠道，或者用可导入的本地正文。只有资料确实不能满足条件时，才报告具体卡点。填入 `source.url` 只保留出处，不能让网站自行抽取未知网页。
