# 阅读生词卡、Anki 桌面与网页按钮样式

按用户截图和描述找准修改位置。三处样式独立；答题间隔、评分规则和 FSRS 是复习设置。

| 用户看到的位置 | 已有实现与入口 |
| --- | --- |
| 单词、音标、释义、例句排版 | `reading_anki_card.py` 的 `FRONT`、`BACK`、`CSS`。Anki 内可在「浏览 → 选中阅读生词卡 → 卡片」预览笔记类型「英语学习 · 阅读生词」的模板「阅读生词」。 |
| 桌面的外框、牌组列表、评分按钮、右侧边栏 | 先查看 Anki 外观偏好、已启用的插件和当前配置；不要尝试用卡片 CSS 修改桌面。 |
| 网页上查词和选区的 Anki 按钮 | 现有页面的 `reading_listening.js`、`reading_listening.css`，入卡服务在 `reading_studio_local.py` 和 `reading_anki.py`。只按请求调整界面，无需另建页面。 |

## 卡片的排版基线

- 正面只放大号英文词条和一行回忆提示。释义、音标、例句、出处和回放仅在翻面后出现。
- 背面按「词条 → 音标和播放键 → 释义 → 组块与折叠关系图 → 语境图 → 文章原句与译文 → 出处 → 补充例句」阅读。发音提示放在音标下；保留 Anki 原生的音频字段和播放控件。按字段内容显示区块，无值就不留空标题、边框或隔层。
- 卡片在窗口中居中，正文左对齐。保留单列和约 `43rem` 的最大宽度。大号衬线英文词头，英文例句用疏朗的衬线字，中文说明和界面标签用系统无衬线字并提供中英字体回退。用字重、字号和留白分层；用淡背景突出释义和原句里的目标词。
- 跟随 Anki 明暗模式：浅色用暖白，深色用低饱和墨绿灰。在 `reading_anki_card.py` 内复用颜色变量；不依赖远程字体或运行脚本。桌面和约 320px 宽度均须能阅读，长短语自然换行，无横向滚动，回放按钮在触屏上易点。
- 网页词典的 Anki 操作保持为标题栏小图标，有可访问名称；选区浮窗用紧凑的「加入 Anki」操作。保存中、已加入、已存在或失败要有反馈，按钮不撑宽词典或遮挡释义。

## 修改模板并让现有卡生效

1. 先读现有源码和 Anki 中实际保存的模板和 CSS。用 `reading_anki.invoke("modelTemplates", modelName=MODEL)`、`invoke("modelStyling", modelName=MODEL)` 只读检查；应用前将实际正反面、CSS 及字段名备份到 `output/backups/` 下独立目录。
2. 修改项目共用模板，保持原字段、音频、原句、出处、笔记与卡片 ID。创建新笔记类型或迁移已识别的旧版项目样式时，复用 `reading_anki.ensure_model()`。它只自动迁移代码中已识别的旧版；当前线上样式如果已经是较新的项目版本，先确认它与改动前的项目版本一致，再在用户要求应用时原地更新。遇到手工自定义样式，先保留备份并核对改动范围，不能当作旧版强制覆盖。
3. 原地更新只写该笔记类型的 `updateModelStyling` 和 `updateModelTemplates`（指定模板「阅读生词」）；模板更新失败就恢复刚改的 CSS，读回确认。不要为改排版重建笔记、移动牌组、写学习记录或代用户评分。测试代码使用模拟 Anki 服务：

   ~~~sh
   python3 -m unittest discover -s tests -p 'test_reading_anki*.py'
   ~~~

4. 对照备份和验收对象读回模板、字段、笔记及卡片 ID、牌组和复习状态。用卡片预览或实际卡片 HTML 验证明暗、正面无答案、完整长句和长短语、旧卡空字段、窄屏换行以及播放控件。浏览器预览和实机是不同验证；仅确认按钮渲染时，不宣称已试听。

## 调整桌面主题与侧栏

- 先用 Anki 自带外观偏好或插件提供的设置入口。当前工作区曾使用 **UI Themes & Custom Colors**（`120261643`）；安静的深色方案用 Nord（`active_theme: "nord"`），关闭答题按钮的自定义染色（`style_answer_buttons: false`），不改按钮的评分含义。
- 复习右侧空链接栏曾由 **Anki Note Linker**（`1077002392`）触发。只关闭 `showLinksPageInReviewerAutomatically`，保留插件和浏览器内的链接功能。
- 先查插件是否存在、是否启用，以及该版本支持的设置。此 Mac 的设置位于 `~/Library/Application Support/Anki2/addons21/`，上述插件曾分别使用各自的 `config.json` 和 `meta.json` 的 `config` 对象。若没有可用设置入口且必须改文件，先备份，只动目标键并读回。需要重开时先避开正在复习或编辑的会话；重开后验证 Anki 能用、设置仍在。只写文件或浏览器预览不能证明真实 Anki 界面已经刷新。

卡片模板细节可查 [Anki 官方样式手册](https://docs.ankiweb.net/manual/templates/styling)。

## 为原卡补充词义图片

1. 按学习者指定的词条或批次定位原笔记，读取 `Word`、`Meaning`、`Example` 和 `Source`。先备份实际模板、字段、目标笔记和卡片复习状态，再准备图片。不要添加同词新卡来代替修订。
2. 可查询 LanGeek 等图解词典，缺少准确配图时查有来源的场景图片。必须逐张查看图片，并匹配本文义项：`a racing heart` 对应心跳，`cocoa beans` 对应可可豆，`life jacket` 对应救生衣。与目标词不同的联想图要明确说明，例如用 `funnel` 联想 `channel` 的「导入、输送」，不能说图中的漏斗就叫 channel。找不到有帮助的图片时保留该卡空图，不硬配无关图片。
3. 现有笔记类型已经有 `Image`、`ImageCaption`、`ImageSource` 三个字段。`Image` 存引用本地 Anki 媒体文件的 `<img>`，`ImageCaption` 存简短的场景与词义联系，`ImageSource` 存可点击来源和必要的作者、授权信息。不把图片混入原文或纯文本释义。新字段只在卡片背面有图片时显示；正面仍只显示词条。
4. 图片使用原样文件，保留水印；通过 AnkiConnect `storeMediaFile` 保存，以词条和内容摘要命名，再用 `retrieveMediaFile` 读回核对文件。不要只填远程图片链接。写入前预览目标笔记 ID 和三个字段的变化，重新确认原卡未被同时编辑，随后用 `updateNoteFields` 更新原卡。
5. 读回笔记、媒体与 `cardsInfo` 的实际正反面，确认正面未露图、背面引用正确、原句和音频保留、卡片 ID 及复习状态没有变化。图片在卡片中自适应宽度、保持原比例，高度最多 240px；不要挤压原句和发音区。

### 查找图片的具体方法

- 先按卡片中的词义查 LanGeek 图解词典；复数、过去式和现在分词可查原形，短语查完整词组。例如 `seedlings → seedling`、`lined up → line up`。先确认词条及具体义项，再取对应图片，不拿搜索列表的第一张图直接入卡。
- 2026-12-06 已实际验证的公开搜索接口是 `https://api.langeek.co/v1/cs/en/word/?term=查询词&filter=,withExamples`，查询词要进行 URL 编码。响应是词条数组；按 `entry` 选对词条，再遍历 `translations` 各词性下的义项。选中的义项里，`wordPhoto.photo` 是图片地址，`id` 是义项 ID；外层 `id` 是词条 ID。`wordPhoto` 为空表示该义项没有配图，不能编造图片地址。
- 词条来源可保存为 `https://dictionary.langeek.co/en/word/词条ID?entry=编码后的词条`。接口变化或不可用时，回到公开词典页面核查，或换其他可核实的图片来源；不要把访问失败说成已找到图片。只下载实际找到并能查看的图片。
- 没有直接配图时，先按原句场景查图，明确标注「场景配图／联想配图」。抽象词尤其要在 `ImageCaption` 解释联系，不能用一张图暗示它涵盖所有意思。Wikimedia Commons 可作为场景照片来源；保存文件页、作者和授权信息，署名放入 `ImageSource`。
- 在 `output/anki-images/本次日期或批次/` 保存图片及清单，逐项记录实际笔记 ID、词条、所选义项、图片文件、词条或文件页、图像说明与文件摘要。对照原卡后预览本次修改，再写入。目录和清单属于本批素材，不能用旧批次的 ID 代替重新定位目标卡片。

### 写入字段和核对

`Image` 只引用 Anki 媒体库实际保存的文件，例如 `<img src="reading-image-word-内容摘要.jpg" alt="词义或语境联想图">`；`ImageCaption` 是经过 HTML 转义的简短说明；`ImageSource` 可包含指向核实过的来源页的链接。先用 `reading_anki.invoke("modelFieldNames", modelName=MODEL)` 核对这三个现有字段；当前模板已支持，不必每次更新模板或 CSS。

通过 `storeMediaFile` 存入图片后，检查返回的实际文件名，再用 `retrieveMediaFile` 读回，核对文件内容或摘要。写入前重新读取原笔记，确认目标词、原句、字段和卡片 ID 没有被同时修改；随后只用 `updateNoteFields` 写本次预览过的字段。结束时读回图片字段和实际卡片 HTML，确认引用正确、可本地读取，且原卡及复习状态保留。只验证文件和 HTML 时，不宣称已在真实 Anki 或 iPad 上看过效果。

2026-12-06 的首批 16 张配图记录保存在 `output/anki-images/20261206/manifest.json`，备份在 `output/backups/anki-images-20261206-142712/`。该批次的 `apply_images.py` 默认只预览，`--apply` 才写入；**其中的笔记 ID 只属于这一批，后续配图不得直接复用旧清单或覆盖已有图片**。`reading_anki_review.py revise` 仍只接受其明确列出的纯文本字段，不能用它传入图片 HTML。
