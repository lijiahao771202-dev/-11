# 视频资源：原站跳转链接

## 视频精读课学习路线（2026-12-10）

用户要求的中文讲解外刊视频课有独立入口 `http://127.0.0.1:18766/#video-course`。学习顺序保存在 `video_resources.json` 根字段 `course` 的 `stages[].lessons`；旧的视频列表仍使用同文件的 `videos`，两者各自维护。按用户兴趣与资料实际难度证据排顺序，可跨心理、经济、AI 等主题；先核对具体视频来源、公开视频状态与时长，不凭中文标题断定口头讲解语言，未知的字幕和资料收费情况如实标注。视频回原站看，不因点击记录已学完，不自动出题或下载媒体。续排时保留已有课程 ID 和顺序，先查实际资料与用户反馈。

## 学习者决定的默认方式（2026-12-06）

视频在已有网站独立「视频」入口 `http://127.0.0.1:18766/#videos` 列出，点击原站或 YouTube 链接在新标签页学习。也可以在聊天直接提供视频 URL。不要把一般视频强行包装成阅读题：默认无需全文、翻译、语法、题目、答案或媒体下载。只有学习者明确要求站内练习时才按 `original-listening.md` 完整导入。

这是已经实现的产品功能。后续助手只修改根目录 `video_resources.json` 的 `videos` 数组，保留旧条目和已有 ID。网站通过 `GET /api/video-resources` 读取，刷新即可，无需改 HTML、JS、CSS，无需重启服务，也不调用 `reading_catalog.py`。不要改当前阅读会话、阅读历史或回译进度。

## 怎么找和核对

1. 先看 `profile.md` 的实际水平和 `video_resources.json` 防重。无其他要求时先选较短、贴近日常的 TED；难度是 AI 学习建议，不是 TED 官方 CEFR 评级。保留不同难度供选择。
2. 搜官方 TED 演讲页、TED/TEDx 官方 YouTube 视频或 British Council 实际课程页。链接必须定位到具体视频，不用搜索页或泛频道页冒充。
3. 打开来源核对英文标题、讲者、主题、时长与字幕。优先发布方页面及官方播放器元数据，不能仅凭搜索摘要或记忆填字段。TED 官网和 YouTube 版本可能有片头、片尾等差异，分别记录各自时长。
4. TED 当前页可从 HTML 的 `script#__NEXT_DATA__` 读取 `props.pageProps.videoData`：`title`、`presenterDisplayName`、`videoContext`、`canonicalUrl`、`duration`。`videoPlayerData.languages[].languageCode` 能核对 `en`、`zh-cn`、`zh-tw` 字幕；`videoPlayerData.external` 的 `service=YouTube`、`code`、`duration` 能核对发布方关联的 YouTube 链接与时长。结构可能变化，以实际页面为准。只读取公开网页元数据，不下载视频或绕过访问限制。
5. 保存可追溯的页面或核对摘要到 `output/video-sources/`；写真实的 `verifiedAt`。页面元数据核对不等于已实际播放，无法播放或未实播时如实说明。未知字幕不能写「中英字幕」。

## 数据字段

直接参照 `video_resources.json` 已有完整条目，按以下规则追加：

| 字段 | 填法 |
| --- | --- |
| `id` | 唯一、稳定的小写字母数字短横线，不复用其他视频 ID |
| `title` / `titleZh` | 原英文标题 / 自然的中文标题 |
| `speaker` / `publisher` | 实际讲者 / 实际发布方或活动，如 TED2011、TEDxToronto 2010 |
| `platform` | 主链接平台，如 `TED`、`YouTube`、`British Council`；TEDx 在 TED 官网的页面可用 TED，publisher 标明 TEDx |
| `url` | 经核对的 HTTPS 具体视频页面，不填直接媒体文件，不含账户凭据 |
| `youtubeUrl` | 可选，官网关联或已核对官方发布的 YouTube 页面；不猜 video ID |
| `durationSeconds` | 正整数，主链接页面已核对的秒数；当前卡片按此显示 |
| `youtubeDurationSeconds` | 可选，YouTube 版本核对时长；和主链接不同须保留区别 |
| `difficulty` | 建议难度，如 B1、B1–B2，界面会标「建议」 |
| `subtitleLabel` | 实际核对情况，如「中英字幕 · TED」或「英文原文」；不同平台情况不能互相代替 |
| `description` | 一两句中文简介与适合练什么；不要提前泄露练习答案 |
| `recommended` | 可选布尔值，少量标「建议先看」 |
| `verifiedAt` / `verification` | 实际核对日期、证据路径与元数据字段；不写虚假的播放验收 |

当前初始列表：4篇 TED/TEDx（另有官方关联 YouTube 链接）和 Starting Out 01。字幕和时长在 2026-12-06 核对，来源网页快照在 `output/video-sources/`。视频在原站观看，本站不把点击链接记成已学会，也不伪造看完日期或观看进度。

## 验收与交付

- `python3 -m json.tool video_resources.json` 确认 JSON 可读；检查 ID 唯一、URL 是 HTTPS、时长为正整数、来源和字幕与证据相符。
- `GET /api/video-resources` 应包含新增条目。打开同站 `/#videos`，确认卡片、来源筛选、主链接与可选 YouTube 链接正确，链接有 `target="_blank"`。手机/iPad 不应横向溢出。
- 点击链接去原站；视频不经过本站媒体代理或下载。旧阅读、答题、笔迹、回译记录保持原有数据。不要为了测试替学习者作答。
- 最终简短交付视频名称、优先推荐及同站「视频」位置；需要时直接附原站链接。后续添加资源不再开发页面。
