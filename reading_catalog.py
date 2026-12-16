#!/usr/bin/env python3
"""Check or add new reading data to the shared study site."""

import argparse
import json
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

import reading_studio_local as studio
from reading_source import SOURCE_CONFIG, hydrate_session
from knowledge_feedback import validate_authorship


SITE = "http://127.0.0.1:18766"
SITE_OPENER = build_opener(ProxyHandler({}))
EXAMS = {"CET-4", "CET-6", "IELTS", "other"}
SOURCE_KINDS = {"past-paper", "official-sample", "published-practice", "original", "user-material"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(document):
    require(isinstance(document, dict), "文章数据应为一个 JSON 对象")
    session_id = document.get("id", "")
    require(isinstance(session_id, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,119}", session_id),
            "id 请使用小写字母、数字和短横线")
    require(not any(document.get(key) for key in ("answers", "notes", "completedAt", "finishedLogged", "sourceSnapshot")),
            "导入只接受新练习，请保留已有练习记录")
    for field in ("title", "level", "subtitle"):
        require(isinstance(document.get(field), str) and document[field].strip(), f"缺少 {field}")
    exam, source = document.get("exam"), document.get("source")
    require(isinstance(exam, dict) and exam.get("type") in EXAMS, "exam.type 必须明确写为 CET-4、CET-6、IELTS 或 other")
    for field, lo, hi in (("year", 1900, 2199), ("month", 1, 12), ("set", 1, 999), ("passage", 1, 999)):
        if field in exam:
            require(type(exam[field]) is int and lo <= exam[field] <= hi, f"exam.{field} 无效；未知时请省略")
    require("month" not in exam or "year" in exam, "exam.month 需要配合年份")
    require(isinstance(source, dict) and source.get("kind") in SOURCE_KINDS, "source.kind 必须注明资料类型")
    for field in ("url", "liveUrl", "pdfUrl", "crossCheckPaper", "answerUrl"):
        if field in source:
            require(isinstance(source[field], str), f"source.{field} 需要有效的来源网址")
            parsed = urlsplit(source[field])
            require(parsed.scheme in ("http", "https") and bool(parsed.hostname), f"source.{field} 需要有效的来源网址")
    if source["kind"] in {"past-paper", "official-sample", "published-practice"}:
        require(any(source.get(field) for field in ("url", "liveUrl", "pdfUrl", "materialLabel")), "请保留可核对的原卷、出版物或来源页信息")
    questions = document.get("questions")
    course = document.get("knowledgeCourse")
    knowledge_reading = (isinstance(course, str) and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", course)
                         and exam["type"] == "other"
                         and source["kind"] not in {"past-paper", "official-sample", "published-practice"})
    if knowledge_reading:
        validate_authorship(document.get("authorship"))
    require(isinstance(questions, list) and (bool(questions) or knowledge_reading), "至少需要一道题；知识课非考试文章可无题")
    if source.get("liveUrl"):
        index = source.get("passageIndex", 0)
        config = SOURCE_CONFIG.get(source["liveUrl"])
        require(config and type(index) is int and index in config["answer_indexes"], "此来源还没有适配；普通来源链接请填 source.url")
        require(len(document["questions"]) == len(config["answer_indexes"][index]), "练习题数与来源不一致")
        require(not document.get("paragraphs"), "线上适配来源的 paragraphs 应为空数组")
    require(isinstance(document.get("paragraphs"), list), "paragraphs 应为数组")
    require(isinstance(document.get("sentenceAnalysis"), dict), "需要逐句 sentenceAnalysis")

    loaded = hydrate_session(document)
    if document.get("originalAudio") is not None:
        require(len(loaded["paragraphs"]) == 1, "完整原站录音请将对话放进一个段落，不要给各段重复配整段音频")
        studio.original_audio_manifest(loaded, loaded["paragraphs"][0])
    sentences, labels = {}, set()
    for p in loaded["paragraphs"]:
        label = p.get("label", "")
        require(isinstance(label, str) and label.strip() and label not in labels, "段落标签不能为空或重复")
        labels.add(label)
        require(p.get("sentences"), f"{label} 没有正文")
        for s in p["sentences"]:
            sid, text = s.get("sid", ""), s.get("html", "")
            require(isinstance(sid, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", sid) and sid not in sentences,
                    f"句子 ID 无效或重复：{sid}")
            require(isinstance(text, str) and text.strip(), f"{sid} 没有英文原句")
            sentences[sid] = text
    require(sentences, "没有可导入的段落；请提供正文数据或使用已适配来源")
    require(set(sentences) == set(loaded["sentenceAnalysis"]), "正文句子和 sentenceAnalysis 必须能一一对应")
    strict_course = bool(knowledge_reading)
    phrase_hits = 0
    plain_hits = 0
    for sid, text in sentences.items():
        a = loaded["sentenceAnalysis"][sid]
        grammar = a.get("grammar")
        require(a.get("translation") and a.get("readingSteps") and isinstance(grammar, list) and bool(grammar),
                f"{sid} 需要译文、分块和至少一条语法讲解（不允许 grammar: []）")
        plain = a.get("plainExplain")
        if plain is not None:
            require(isinstance(plain, str) and len(plain) <= 600, f"{sid} 的 plainExplain 应为 600 字以内的字符串")
        plain_clean = plain.strip() if isinstance(plain, str) else ""
        word_count = len(re.findall(r"[A-Za-z]+(?:['’][A-Za-z]+)*", text))
        if strict_course:
            if len(plain_clean) >= 25:
                plain_hits += 1
            if word_count >= 20:
                require(len(plain_clean) >= 25,
                        f"{sid} 英文超过 20 词（{word_count} 词），必须提供至少 25 字的大白话点拨 plainExplain")
            vocab = a.get("vocab") if isinstance(a.get("vocab"), list) else []
            phrases = a.get("phrases") if isinstance(a.get("phrases"), list) else []
            valid_vocab = [v for v in vocab if isinstance(v, dict) and str(v.get("word") or "").strip() and str(v.get("zh") or "").strip()]
            valid_phrases = [p for p in phrases if isinstance(p, dict) and str(p.get("en") or "").strip() and str(p.get("zh") or "").strip()]
            require(len(valid_vocab) + len(valid_phrases) >= 1,
                    f"{sid} 至少需要 1 条有效的难词（vocab）或短语（phrases）解析，不得留空")
            if valid_phrases:
                phrase_hits += 1
        cursor = 0
        for step in a["readingSteps"]:
            en, zh = step.get("en"), step.get("zh")
            start = text.find(en, cursor) if isinstance(en, str) and en else -1
            require(start >= 0 and zh, f"{sid} 的英文分块需按原句顺序匹配，并有中文释义")
            if strict_course:
                role = str(step.get("role") or "").strip()
                require(bool(role) and not re.fullmatch(r"片段\s*\d+", role),
                        f"{sid} 的每个 readingSteps 分块都必须填精准中文语法角色 role（禁止留空或写“片段 1”）")
            cursor = start + len(en)
        for point in a["grammar"]:
            focus = point.get("focus")
            body = str(point.get("body") or "").strip()
            require(point.get("label") and body and (not focus or focus in text), f"{sid} 的语法说明或定位无效")
            if strict_course:
                require(len(body) >= 25, f"{sid} 的语法讲解过短（{len(body)} 字），须至少 25 字讲清结构与易错点")
                require(not re.search(r"(?:词语|短语|通俗理解|理解提示)[：:]", body),
                        f"{sid} 禁止把「词语/短语/通俗理解」塞进 grammar.body 混排，请分别放入 vocab/phrases 与 plainExplain 字段")
    if strict_course and sentences:
        total_s = len(sentences)
        require(phrase_hits / total_s >= 0.5,
                f"全篇短语（phrases）覆盖率过低（{phrase_hits}/{total_s}），知识课须至少 50% 句子提取短语/固定搭配")
        require(plain_hits / total_s >= 0.6,
                f"全篇大白话点拨（plainExplain）覆盖率过低（{plain_hits}/{total_s}），知识课须至少 60% 句子提供大白话点拨")

    numbers = set()
    for authored, q in zip(document["questions"], loaded["questions"]):
        number, options, answer = q.get("number"), q.get("options"), q.get("answerIndex")
        require(type(number) is int and number > 0 and number not in numbers, "题号需要为不重复的正整数")
        numbers.add(number)
        require(q.get("type", "choice") == "choice", f"第 {number} 题不是阅读网站当前支持的单选题型")
        require(isinstance(options, list) and len(options) >= 2 and all(isinstance(o, str) and o.strip() for o in options)
                and type(answer) is int and 0 <= answer < len(options), f"第 {number} 题的选项或答案索引无效")
        require(all(q.get(field) for field in ("prompt", "cat", "pill", "explain")) and isinstance(q.get("hints"), list),
                f"第 {number} 题缺少题干、考点、提示列表或解析")
        if "promptZh" in q or "optionsZh" in q:
            require(authored.get("number") == number, f"第 {number} 题的译文需按原题号及顺序对应")
        if "promptZh" in q:
            require(isinstance(q["promptZh"], str) and q["promptZh"].strip(), f"第 {number} 题的 promptZh 应为非空的中文题干译文")
        if "optionsZh" in q:
            require(studio.valid_option_translations(options, q["optionsZh"]),
                    f"第 {number} 题的 optionsZh 必须依照原选项顺序提供一一对应的非空译文")
        require(all(isinstance(h, dict) and all(isinstance(h.get(field), str) and h[field].strip() for field in ("title", "body"))
                    for h in q["hints"]), f"第 {number} 题的提示需要标题和内容")
        require(q.get("evidenceSid") in sentences, f"第 {number} 题的原文定位无效")
    if document.get("visuals") is not None:
        visuals = document["visuals"]
        require(isinstance(visuals, list) and len(visuals) <= 8, "visuals 应为最多 8 项的数组")
        v_ids = set()
        for idx, vis in enumerate(visuals, start=1):
            require(isinstance(vis, dict), f"visuals[{idx}] 应为对象")
            vid = vis.get("id", "")
            require(isinstance(vid, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,40}", vid) and vid not in v_ids,
                    f"visuals[{idx}].id 无效或重复")
            v_ids.add(vid)
            require(isinstance(vis.get("title"), str) and vis["title"].strip(), f"visuals[{idx}] 缺少 title")
            kind = vis.get("kind")
            require(kind in ("svg", "interactive"), f"visuals[{idx}].kind 必须为 svg 或 interactive")
            if vis.get("anchorPara") is not None:
                require(vis["anchorPara"] in labels, f"visuals[{idx}].anchorPara 不在段落标签中：{vis['anchorPara']}")
            if kind == "svg":
                svg = vis.get("svg", "")
                require(isinstance(svg, str) and "<svg" in svg and len(svg) <= 60000,
                        f"visuals[{idx}] 需要有效的 svg 字符串（≤ 60KB）")
            else:
                html = vis.get("html", "")
                require(isinstance(html, str) and html.strip() and len(html) <= 40000,
                        f"visuals[{idx}] 需要有效的 html 字符串（≤ 40KB）")
                if vis.get("css") is not None:
                    require(isinstance(vis["css"], str) and len(vis["css"]) <= 20000, f"visuals[{idx}].css 过长")
                if vis.get("js") is not None:
                    require(isinstance(vis["js"], str) and len(vis["js"]) <= 30000, f"visuals[{idx}].js 过长")

    return len(sentences), len(numbers)


def site_request(path, data=None):
    req = Request(SITE + path, data=None if data is None else json.dumps(data).encode(),
                  headers={"Content-Type": "application/json"})
    with SITE_OPENER.open(req, timeout=30) as response:
        return json.load(response)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--check", action="store_true", help="only validate, without adding to the list")
    action.add_argument("--open", action="store_true", help="after adding, open the first article in the shared site")
    parser.add_argument("paths", nargs="+", type=Path)
    args = parser.parse_args()
    try:
        staged = {}
        current_id = None
        if not args.check and studio.SESSION_FILE.exists():
            current_id = json.loads(studio.SESSION_FILE.read_text(encoding="utf-8")).get("id")
        for path in args.paths:
            try:
                document = json.loads(path.read_text(encoding="utf-8"))
                sentence_count, question_count = check(document)
                sid = document["id"]
                require(sid not in staged, f"本次导入中 id 重复：{sid}")
                document.update(queued=True, answers={}, notes=[])
                target = studio.READINGS_DIR / f"{sid}.json"
                identical = False
                if not args.check:
                    if target.exists():
                        existing = json.loads(target.read_text(encoding="utf-8"))
                        if existing.get("addedAt") and "addedAt" not in document:
                            document["addedAt"] = existing["addedAt"]
                        identical = existing == document
                        require(identical, f"资料库已有同名数据：{sid}")
                    require(identical or (current_id != sid and not studio.history_path(sid).exists()), f"该 ID 已有学习记录：{sid}")
                    if not identical:
                        document["addedAt"] = datetime.now(studio.STUDY_TIMEZONE).isoformat(timespec="microseconds")
                staged[sid] = target, document, identical
                print(f"核验通过：{document['title']} · {sentence_count} 句 · {question_count} 题")
            except (ValueError, OSError, TypeError, KeyError, AttributeError) as exc:
                raise ValueError(f"{path}: {exc}") from exc
        if args.check:
            return
        for target, document, identical in staged.values():
            if not identical:
                studio.atomic_json(target, document)
        print(f"已备好 {len(staged)} 篇。打开阅读页 → 历史文章。")
        if args.open:
            try:
                articles = site_request("/api/history")["articles"]
                current = next(a["id"] for a in articles if a["current"])
                first = next(iter(staged))
                if first != current:
                    site_request("/api/history/open", {"sessionId": first, "currentSessionId": current})
                print(f"已切到 {first}，刷新 {SITE}/")
            except (OSError, ValueError, KeyError, StopIteration) as exc:
                parser.exit(1, f"已入库；暂未切篇：{exc}。请在历史列表中打开。\n")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"导入未完成：{exc}\n")


if __name__ == "__main__":
    main()
