# 原站录音听力的导入与复用

沿用 `http://127.0.0.1:18766/`。原音课程与普通阅读共用题目、历史、查词、涂鸦和解析，**只准备文章 JSON，不另做网页或播放器**。原音资料不会调用 Edge TTS，也不会让学习者选择原录音的发音人。

## 已有示例

- 已入库：`readings/bc-a2-changing-a-meeting-time.json`，ID `bc-a2-changing-a-meeting-time`。
- British Council LearnEnglish A2《Changing a meeting time》是官方学习课程，**非四级真题**；不要把 Worksheet 的 2019 年版权日期当考试年份。
- 官网：`https://learnenglish.britishcouncil.org/free-resources/listening/a2/changing-meeting-time`。
- 已核对官方 Worksheet：`output/LearnEnglish-Listening-A2-Changing-meeting-time.pdf`，第1–2页 Task 1，第3页对话，第4页答案；官方 HTML 核对记录在 `output/bc-changing-meeting-time.html`。
- 本站导入 Task 1 的6道选择题，保留原题顺序、选项和答案。Preparation 的配对与 Task 2 的填空仍在原站，不声称已全部导入，也不擅自把填空改编成选择题。

## 选材与核对

1. 先读 `profile.md`，用 `/api/history` 防重。用户已指定来源时使用指定课程；未指定的真题听力仍优先本地同考期原卷、答案和原音。
2. 打开真实课程页，核实级别、原音、完整对话稿、题干、选项与参考答案。优先对照原站 Worksheet；从实际页面的 audio 链接取得音频地址，不根据标题猜文件名。
3. 普通下载遇到403时，在可正常访问的浏览器核对并保存官方 Worksheet/网页；不要因普通抓取失败就宣布没有资料。保留出处，不绕过登录、付费或访问限制。
4. 只接入网站当前支持的原题类型。其他原题保留官方入口，并在 `source.setNumberNote` 如实说明。提示、中文和语法属于 AI 教学补充，与官方内容分开标明。

## 数据格式

完整录音暂按**一个段落**存储；对话的每一轮可用独立 `sid`，用 `speaker` 标出说话人。整个录音只配一个播放器，不把全长录音反复分配给不同段落。

```json
{
  "exam": {"type": "other"},
  "source": {
    "kind": "published-practice",
    "publisher": "实际发布方",
    "materialLabel": "官方学习素材 · 实际级别",
    "url": "https://实际官方课程地址",
    "pdfUrl": "https://实际官方练习单地址",
    "answerUrl": "https://实际答案出处",
    "setNumberNote": "本站实际接入哪些原题；其余练习在哪里完成。"
  },
  "originalAudio": {
    "url": "https://实际页面确认的原音地址",
    "paragraph": "P1",
    "publisher": "实际发布方"
  },
  "paragraphs": [{
    "label": "P1",
    "sentences": [{"sid": "唯一句子ID", "speaker": "说话人", "html": "原文，不含说话人标签"}]
  }]
}
```

这是字段说明，不能直接导入；其他必填项沿用主导入流程。每轮对话准备 `sentenceAnalysis` 的译文、英文顺序分块和具体语法。每题准备原题号、题干、原顺序选项、答案、证据、隐藏的题干选项翻译和分级提示。字段细节直接参照已入库实例，不覆盖实例或学习进度。

## 播放能力与限制

- 课程打开后默认听力模式、原文隐藏；学习者自行查看对话或切回阅读看逐段解析。切换模式会暂停录音，不自动播放。
- 现支持原站完整录音、播放/暂停、调速、进度定位、A–B 循环和按篇保存播放位置。原文显示后可使用已有挖空功能；当前句由学习者手动选择。
- 当前原音是在线播放，需要设备能连接原站。**正文保存在本地不代表录音已离线缓存**。不要绕过原站的媒体下载限制。
- 没有经过核验的逐词时间轴：隐藏 KTV、点词跳播、句子/标点停、方向键切句与选中文字循环；不要用均分时长或 AI 朗读顶替原音。可用 A–B 按实际录音位置重复听。
- 阅读模式点词仍使用已有词典和单词发音；AI 单词发音与原站录音是不同来源。

## 入库和验收

### 视频课程：使用已有原站入口

**后续普通 TED／YouTube 视频推荐默认走独立「视频」链接库**，见 [视频链接选材与维护](video-resources.md)，只维护 `video_resources.json`，不需要下述全文和题目导入。以下保留给学习者明确要求站内练习的课程及历史示例。

已入库示例：`readings/bc-starting-out-episode-01-they-meet.json`，British Council Starting Out Episode 01《They meet》，A1–A2，2分44秒，官方短剧，非四六级真题。本站收录官方32轮对话及 Support pack Task 1 的1道三选一原题。核对资料：`output/bc-starting-out-episode-01.html`、`output/LearnEnglish-Starting-Out-episode-01-support-pack_1.pdf`（第1页原题、第3页答案）；不要把版权年当考期。

在既有 `originalAudio` 中增加 `"mediaType": "video"` 与实际页面核对的 HTTPS `poster`。`url` 保留官方媒体实际地址，`source.url` 为可正常观看的官方课程页。其余字段及导入命令与原音课程相同。整段对话仍放一个 P1，每轮有 speaker 和独立 sid，逐句准备解析和隐藏的译文。

**当前网站对视频显示封面与「在原站看视频」入口，不提供站内视频播放器。** 2026-12-06 在真实 Chrome 中确认本集原站可播放，但本地网站直接播放 HLS 失败，HLS.js 请求明确返回 `MissingAllowOriginHeader`。不能通过改请求来源、代理媒体、关闭浏览器安全机制或下载视频来绕过；无需继续重做播放器。看完原站视频回本站答题、查词、做笔记或看解析。封面并非可离线观看的视频，原站的调速、字幕与播放进度以实际播放器为准；本站不保存原站视频播放位置，不显示无效的调速、进度、循环或 KTV 控件。原文、题目翻译及解析仍默认隐藏，记录保存在原历史系统。

后续助手直接参照该 JSON 导入新课；先核实实际官方视频、Transcript、原题及答案。官网仅有其他题型时保留官方练习入口，不自行编题冒充。需要真正站内播放时，应先找到发布方明确支持的嵌入方式并实际验收，再按学习者明确的功能请求扩展现有产品。

在项目根执行（替换为实际草稿路径）：

```sh
python3 reading_catalog.py --check output/reading-drafts/实际课程.json
python3 reading_catalog.py output/reading-drafts/实际课程.json
```

用户要马上开始时第二步加 `--open`；它通过现有切篇流程保存旧篇，不能手动覆盖 `current_session.json`。导入后检查 `/api/history` 是否出现，打开后检查 `/api/session` 的 ID、原题数和零作答状态。

在真实浏览器点播放，确认录音加载、进度增长和实际时长；不能用“地址存在”或合成测试音频代替原音验收。随后暂停，保留用户原有进度；新练习验收后可定位开头。核对原文默认隐藏、翻译不提前显示、旧阅读和回译记录保留。不代替学习者提交答案。

只有明确要求修复产品时才改代码。相关实现为 `reading_listening.py:original_audio_manifest`、`/api/listening`、`reading_listening.js` 和现有样式；回归检查可用 `tests/test_original_audio.py`、`tests/test_original_audio_ui.cjs` 及旧 `test_reading_shortcuts.cjs`。隔离测试使用测试服务和测试音频，不能写入真实答案；桌面浏览器播放与真实 iPad 播放分别报告。
