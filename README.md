# 英语学习工作室

在同一个本地网站完成阅读、听读、回译、听写和笔记，通过英语学习人工智能、经济学、博弈心理学等知识。项目包含现有网站、文章与课程计划、练习材料，以及供不同 AI 助手接手的操作说明。

## 功能

- **阅读**：逐段开启中英解析、语法讲解、点词查词与发音、文字标记和个人笔记。
- **听读**：多发音人、调速、逐词跟踪、点词定位、选段循环，以及原文内可填写的挖空。
- **听写**：逐词输入，中文意群提示、随机给词和逐字幽灵提示；空格从头重播，查看答案后在各词格下显示单词和参考音标。
- **回译**：先英译中，再根据自己修改后的中文回译；使用本地拼写和参考句对照，不需要 AI 批改服务。
- **课程**：固定目录与计划、学习反馈、按需知识图解和视频资源链接。
- **手写**：鼠标或 Apple Pencil 自由涂鸦，同一服务上的设备同步笔迹。
- **Anki**：通过本机 AnkiConnect 添加词汇、维护词卡与词汇组块。

## 本地启动

建议使用 Python 3.11 或更新版本。在项目目录运行：

```sh
python3 -m venv .venv-listening
.venv-listening/bin/python -m pip install -r requirements-listening.txt
python3 scripts/setup_local.py --download-dictionary
```

初始化只创建缺失的本地学习文件，不覆盖已有作答、档案或笔记。可省略 `--download-dictionary` 先体验阅读；本地查词需要下载词典。词典来自 ECDICT，下载后生成本地 SQLite 数据库，不需要额外数据库服务。

分别在两个终端运行：

```sh
python3 reading_tracker.py
```

```sh
python3 reading_studio_local.py
```

打开 **http://127.0.0.1:18766/**。网站监听 `0.0.0.0:18766`，iPad 等设备可使用电脑的局域网 IP 加 `:18766`，需要处于同一局域网。`18765` 是本机答题统计服务。

文章配音首次生成需要联网，生成后缓存在本机。Anki 功能需要打开 Anki，并安装和启用 AnkiConnect；阅读和本地拼写检查不依赖 Anki 或模型密钥。

## 材料与个人数据

仓库保留网站代码、`readings/` 中的待练文章、`translation_sets/` 练习、`knowledge_courses/` 课程计划和 AI 操作规范。文章、题目及解析的来源信息保存在各自数据文件中。

按项目所有者要求，仓库同时保存个人学习档案、作答流水、划线与笔记、手写笔迹、文章已读与分类、评分反馈、听读和回译／听写进度、Anki 整理状态与词汇组块，以及带个人作答的历史文章快照。当前仓库为公开仓库，这些记录随提交公开；初始化会保留已有记录，不会重置进度。

Git 中保存的是各次提交时的快照。后续在网站产生的新记录仍写入本机，需再次提交和推送才会同步到 GitHub；仓库不包含 Anki 应用自身的完整牌组数据库或复习排程备份。

本地原卷 PDF、书籍、录音、虚拟环境、词典大文件及生成缓存不随 Git 上传。原卷可放在项目根目录 `四级真题/`、`六级真题/`、`雅思资料/`；书籍按课程计划中的相对路径放置。已准备好的文章可直接阅读，后续从原卷选材需要另外准备相应资料。

## AI 助手接手

先读 [AGENTS.md](AGENTS.md) 和 [阅读网站使用说明](.agents/skills/english-reading-studio/SKILL.md)。已有网站应直接复用，日常教学只准备和导入数据，不重复开发 HTML。

- [文章查找、核对与导入](.agents/skills/english-reading-studio/references/import-reading.md)
- [知识课程计划、评估与续写](knowledge_courses/CONTINUING.md)
- [按需准备回译和听写](.agents/skills/english-reading-studio/references/backtranslation.md)
- [Anki 操作、词卡维护与组块](.agents/skills/anki-vocab-review/SKILL.md)

项目中的部分交接文档记录了原工作区 `/Users/lijiahao/英语学习`。在其他电脑上使用时，将其视为当前克隆目录，实际程序使用项目相对路径定位数据。

## 校验

```sh
python3 -m unittest discover -s tests -p 'test_*.py'
python3 reading_catalog.py --check 待导入文章.json
python3 backtranslation_catalog.py --check 待导入练习.json
```

`tests/` 中另有 Playwright 界面回归脚本，需安装 Node.js、Playwright 和 Chrome；部分脚本使用 macOS 的 Chrome 路径，在其他系统运行前需要调整。

## 数据来源说明

本地词典使用 [ECDICT](https://github.com/skywind3000/ECDICT)，许可见 [ECDICT-LICENSE.txt](data/ECDICT-LICENSE.txt)。部分听写词形音标参照 [CMUdict](https://github.com/cmusphinx/cmudict) 核对并转写，具体依据记在相应练习的 `dictationPhonetics.source` 中。词典音标用于单词发音参考，不等同于整句配音的连读转写。
