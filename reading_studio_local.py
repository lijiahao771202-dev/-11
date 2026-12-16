#!/usr/bin/env python3
"""Local reading practice page backed by the English Coach session and tracker."""

import json
import hashlib
import math
import re
import threading
import uuid
from datetime import datetime
from difflib import SequenceMatcher
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener
from urllib.parse import urlsplit, parse_qs
from zoneinfo import ZoneInfo
from knowledge_courses import assessment as course_assessment, catalogues as course_catalogues
from knowledge_feedback import (DIMENSIONS, FeedbackConflict, authorship_label, course_feedback,
                                load_feedback, public_feedback, revise_feedback)
from reading_anki import AnkiError, add_word as add_anki_word, normalize_term, word_pattern
from reading_anki_review import recent_reading_vocab
from reading_dictionary import lookup
from reading_source import SourceParser, hydrate_session, materialize_analysis
from reading_listening import CACHE, VOICE, VOICES, PREVIEW_TEXT, ensure_audio, ensure_pronunciation, ensure_utterance, read_state, save_state, validate_voice, original_audio_manifest
from article_practice import PracticeConflict, load_progress as dictation_progress, revise_dictation, permits as practice_permits


ROOT = Path(__file__).resolve().parent
SESSION_FILE = ROOT / "current_session.json"
PAGE_FILE = ROOT / "reading_studio.html"
MARKS_FILE = ROOT / "reading_marks.json"
INK_FILE = ROOT / "reading_ink.json"
HISTORY_DIR = ROOT / "reading_history"
READINGS_DIR = ROOT / "readings"
COURSES_DIR = ROOT / "knowledge_courses"
KNOWLEDGE_FEEDBACK_FILE = ROOT / "knowledge_feedback.json"
EVENTS_FILE = ROOT / "events.jsonl"
ANALYSIS_EXTRA_FILE = ROOT / "reading_analysis_extra.json"
QUESTION_TRANSLATIONS_FILE = ROOT / "reading_question_translations.json"
TRANSLATION_PRACTICE_FILE = ROOT / "translation_practice.json"
TRANSLATION_PROGRESS_FILE = ROOT / "translation_progress.json"
TRANSLATION_SETS_DIR = ROOT / "translation_sets"
TRANSLATION_ARCHIVE_FILE = ROOT / "translation_archive.json"
DICTATION_PROGRESS_FILE = ROOT / "dictation_progress.json"
TRACKER = "http://127.0.0.1:18765"
# The tracker runs on the same machine even when the launcher configures a proxy.
TRACKER_OPENER = build_opener(ProxyHandler({}))
STUDY_TIMEZONE = ZoneInfo("Asia/Shanghai")
LOCK = threading.RLock()
BACKFILL_LOCK = threading.Lock()
MARK_COLORS = {"important", "difficult", "question", "green", "teal", "purple", "orange", "pink"}
EXAM_PATTERNS = (
    ("CET-4", re.compile(r"\bCET[\s_-]*4\b|四级", re.I)),
    ("CET-6", re.compile(r"\bCET[\s_-]*6\b|六级", re.I)),
    ("IELTS", re.compile(r"\bIELTS\b|雅思", re.I)),
)


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def translation_practice():
    practice = json.loads(TRANSLATION_PRACTICE_FILE.read_text(encoding="utf-8"))
    if (not isinstance(practice, dict) or not isinstance(practice.get("id"), str)
            or not isinstance(practice.get("questions"), list) or not practice["questions"]):
        raise ValueError("回译练习数据无效")
    ids = [q.get("id") for q in practice["questions"] if isinstance(q, dict)]
    if len(ids) != len(practice["questions"]) or not all(isinstance(qid, str) and qid for qid in ids) or len(set(ids)) != len(ids):
        raise ValueError("回译题目编号无效")
    return practice


def translation_states(practice_id):
    try:
        data = json.loads(TRANSLATION_PROGRESS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict) or not isinstance(data.get("practices", {}), dict):
        raise ValueError("回译进度数据无效")
    state = data.get("practices", {}).get(practice_id, {})
    if not isinstance(state, dict):
        raise ValueError("回译进度数据无效")
    return state


def translation_archives():
    """Keep deleted sets recoverable without moving or rewriting learning data."""
    try:
        data = json.loads(TRANSLATION_ARCHIVE_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    archives = data.get("practices") if isinstance(data, dict) else None
    if not isinstance(archives, dict) or not all(
            isinstance(key, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,120}", key)
            and isinstance(record, dict) and isinstance(record.get("practice"), dict)
            and record["practice"].get("id") == key and isinstance(record.get("state"), dict)
            and isinstance(record.get("deletedAt"), str)
            for key, record in archives.items()):
        raise ValueError("回译回收站数据无效，请保留文件后检查")
    return archives


def translation_set(practice_id, include_deleted=False):
    if not isinstance(practice_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", practice_id):
        raise ValueError("回译题组编号无效")
    if not include_deleted and practice_id in translation_archives():
        raise ValueError("该练习已移入回收站，请先恢复后再继续。")
    path = TRANSLATION_SETS_DIR / (practice_id + ".json")
    if path.exists():
        practice = json.loads(path.read_text(encoding="utf-8"))
    else:
        practice = translation_practice()
        if practice_id != practice["id"]:
            raise ValueError("找不到该回译题组")
        practice = {**practice, "level": practice.get("level", "其他"),
                    "source": practice.get("source", {"kind": "自拟练习", "materialLabel": "自拟练习"})}
    questions = practice.get("questions") if isinstance(practice, dict) else None
    if (not isinstance(practice, dict) or practice.get("id") != practice_id or not isinstance(questions, list) or not questions
            or not all(isinstance(q, dict) and isinstance(q.get("id"), str) and q["id"]
                       and isinstance(q.get("english"), str) and isinstance(q.get("chinese"), str)
                       for q in questions) or len({q["id"] for q in questions}) != len(questions)):
        raise ValueError("回译题组数据无效")
    return practice


def translation_summary(practice, states):
    def date(value):
        timestamp = completion_time(value)
        return timestamp.isoformat() if timestamp else ""

    histories = [states.get(q["id"], {}).get("gradeHistory", []) for q in practice["questions"]]
    records = [record for history in histories if isinstance(history, list) for record in history if isinstance(record, dict)]
    completed = sum(1 for history in histories if isinstance(history, list)
                    and {1, 2}.issubset({r.get("stage") for r in history if isinstance(r, dict)}))
    # A finish date needs dated evidence for both stages of every question.
    finishes = []
    for history in histories:
        stages = {stage: [date(record.get("gradedAt")) for record in history
                          if isinstance(record, dict) and record.get("stage") == stage
                          and date(record.get("gradedAt"))] for stage in (1, 2)} if isinstance(history, list) else {}
        if not stages or not all(stages.values()):
            finishes = []
            break
        finishes.append(max(min(stages[1]), min(stages[2])))
    updates = [date(state.get("updatedAt")) for state in states.values() if isinstance(state, dict)]
    updates.extend(date(record.get("gradedAt")) for record in records)
    imported = date(practice.get("importedAt"))
    created = imported or date(practice.get("createdAt"))
    return {"id": practice["id"], "title": practice.get("title", "回译练习"),
            "level": practice.get("level", "其他"), "source": practice.get("source", {}),
            "articleId": practice.get("articleId"), "modes": practice.get("modes", ["backtranslation"]),
            "questionCount": len(practice["questions"]), "completedCount": completed,
            "gradedCount": len(records), "createdAt": created,
            "createdAtSource": "imported" if imported else "recorded" if created else "",
            "updatedAt": max(updates, default=""), "completedAt": max(finishes, default="")}


def translation_sets(archives=None):
    archives = translation_archives() if archives is None else archives
    ids = [path.stem for path in TRANSLATION_SETS_DIR.glob("*.json")]
    try:
        old_id = translation_practice()["id"]
        if old_id not in ids:
            ids.append(old_id)
    except FileNotFoundError:
        pass
    sets = []
    for practice_id in ids:
        if practice_id in archives:
            continue
        practice = translation_set(practice_id, include_deleted=True)
        states = translation_states(practice_id)
        sets.append(translation_summary(practice, states))
    sets.sort(key=lambda item: (item["updatedAt"] or item["createdAt"], item["id"]), reverse=True)
    trash = [{**translation_summary(record["practice"], record["state"]), "deletedAt": record["deletedAt"]}
             for record in archives.values()]
    trash.sort(key=lambda item: item["deletedAt"], reverse=True)
    stats = {key: sum(item[key] for item in sets) for key in ("questionCount", "completedCount", "gradedCount")}
    stats["setCount"] = len(sets)
    return {"sets": sets, "trash": trash, "stats": stats}


def archive_translation_set(data, restore=False):
    if not isinstance(data, dict) or set(data) != {"practiceId"}:
        raise ValueError("练习记录请求格式无效")
    practice_id = data["practiceId"]
    if not isinstance(practice_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", practice_id):
        raise ValueError("回译题组编号无效")
    archives = translation_archives()
    if restore:
        record = archives.get(practice_id)
        if record is None:
            raise ValueError("该练习不在回收站中")
        practice = translation_set(practice_id, include_deleted=True)
        if practice != record["practice"] or translation_states(practice_id) != record["state"]:
            raise ValueError("题组或进度文件已发生变化，未恢复或覆盖数据，请先检查。")
        del archives[practice_id]
    elif practice_id not in archives:
        practice = translation_set(practice_id)
        archives[practice_id] = {"practice": practice, "state": translation_states(practice_id),
                                 "deletedAt": datetime.now(STUDY_TIMEZONE).isoformat()}
    result = translation_sets(archives)
    atomic_json(TRANSLATION_ARCHIVE_FILE, {"practices": archives})
    return {"ok": True, "practiceId": practice_id, **result}


def save_translation_progress(data):
    if not isinstance(data, dict):
        raise ValueError("回译进度格式无效")
    practice = translation_set(data.get("practiceId"))
    if not practice_permits(practice, "backtranslation"):
        raise ValueError("这组材料未准备回译，请先按需准备")
    question = next((q for q in practice["questions"] if q["id"] == data.get("questionId")), None)
    if question is None:
        raise ValueError("找不到该回译题")
    keys = set(data) - {"practiceId", "questionId"}
    if not keys or not keys <= {"chineseText", "englishText", "stage", "chineseRevealed", "hintsUsed", "revealed"}:
        raise ValueError("回译进度格式无效")
    for key in ("chineseText", "englishText"):
        if key in data and (not isinstance(data[key], str) or len(data[key]) > 2000 or "\x00" in data[key]):
            raise ValueError("翻译答案须在 2000 字以内")
    if "stage" in data and (type(data["stage"]) is not int or data["stage"] not in (1, 2)):
        raise ValueError("练习阶段无效")
    if "hintsUsed" in data and (type(data["hintsUsed"]) is not int or not 0 <= data["hintsUsed"] <= len(question.get("hints", []))):
        raise ValueError("提示次数无效")
    for key in ("chineseRevealed", "revealed"):
        if key in data and type(data[key]) is not bool:
            raise ValueError("答案显示状态无效")
    try:
        progress = json.loads(TRANSLATION_PROGRESS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        progress = {"practices": {}}
    if not isinstance(progress, dict) or not isinstance(progress.get("practices"), dict):
        raise ValueError("回译进度数据无效")
    states = progress["practices"].setdefault(practice["id"], {})
    if not isinstance(states, dict) or not isinstance(states.get(question["id"], {}), dict):
        raise ValueError("回译进度数据无效")
    state = {"chineseText": "", "englishText": "", "stage": 1, "chineseRevealed": False,
             "hintsUsed": 0, "revealed": False, **states.get(question["id"], {})}
    for text_key, feedback_key in (("chineseText", "chineseFeedback"), ("englishText", "englishFeedback")):
        if text_key in data and data[text_key] != state[text_key]:
            state.pop(feedback_key, None)
            if text_key == "chineseText":
                state.pop("englishFeedback", None)
            state[text_key + "Revision"] = state.get(text_key + "Revision", 0) + 1
    state.update({key: data[key] for key in keys})
    state["updatedAt"] = datetime.now(STUDY_TIMEZONE).isoformat()
    states[question["id"]] = state
    atomic_json(TRANSLATION_PROGRESS_FILE, progress)
    return state


def grade_translation(question, stage, text):
    feedback = {"summary": "", "strengths": [], "issues": [], "corrected": "", "suggestions": []}
    if stage == 1:
        feedback["summary"] = "中文译文已保存。本地检查无法判断中文意思是否正确，请自行查看中文参考并对照。"
        return feedback

    # Compare word sequences, not meaning; differences can also be valid alternatives.
    def words(value):
        return re.findall(r"[A-Za-z]+(?:['’][A-Za-z]+)*|[0-9]+", value.replace("’", "'"))

    expected, actual = words(question["english"]), words(text)
    if not actual:
        feedback["summary"] = "没有找到可比较的英文单词，请检查输入。"
        return feedback
    matcher = SequenceMatcher(None, [word.casefold() for word in expected],
                              [word.casefold() for word in actual], autojunk=False)
    def excerpt(tokens):
        shown = " ".join(tokens[:8])
        if len(shown) > 100:
            return shown[:100] + "…"
        return shown + ("…" if len(tokens) > 8 else "")

    differences = []
    for operation, i, j, k, m in matcher.get_opcodes():
        if operation == "equal":
            continue
        if operation == "replace" and j - i == m - k == 1:
            reference, answer = expected[i], actual[k]
            similarity = SequenceMatcher(None, reference.casefold(), answer.casefold()).ratio()
            prefix = "拼写可能有差异" if similarity >= 0.65 else "用词与原句不同"
            differences.append(f"{prefix}：你写的是 {excerpt([answer])}，原句是 {excerpt([reference])}。")
        elif operation == "delete":
            differences.append(f"原句此处：{excerpt(expected[i:j])}；你的答案对应处没有这些词。")
        elif operation == "insert":
            differences.append(f"你的答案此处：{excerpt(actual[k:m])}；原句对应处没有这些词。")
        else:
            differences.append(f"原句此处：{excerpt(expected[i:j])}；你的答案此处：{excerpt(actual[k:m])}。")
    feedback["summary"] = "已按原句逐词对照；不同表达也可能正确，本检查不判断语义或语法。"
    if differences:
        feedback["issues"] = differences[:12]
        if len(differences) > 12:
            feedback["issues"].append("还有其他差异，可手动查看英文参考。")
    else:
        feedback["strengths"] = ["单词与原句一致（忽略大小写和标点）。"]
    return feedback


def save_translation_feedback(practice_id, question_id, stage, text, revision, feedback,
                              source_chinese=None, chinese_revision=None):
    translation_set(practice_id)
    progress = json.loads(TRANSLATION_PROGRESS_FILE.read_text(encoding="utf-8"))
    state = progress["practices"][practice_id][question_id]
    text_key = "chineseText" if stage == 1 else "englishText"
    if state.get(text_key, "") != text or state.get(text_key + "Revision", 0) != revision:
        raise ValueError("批改期间答案已改变，请重新批改。")
    if stage == 2 and (state.get("chineseText", "") != source_chinese
                       or state.get("chineseTextRevision", 0) != chinese_revision):
        raise ValueError("批改期间中文译文已改变，请重新批改。")
    feedback = {**feedback, "submittedText": text, "stage": stage,
                "gradedAt": datetime.now(STUDY_TIMEZONE).isoformat()}
    if stage == 2:
        feedback["sourceChinese"] = source_chinese
    state["chineseFeedback" if stage == 1 else "englishFeedback"] = feedback
    state.setdefault("gradeHistory", []).append(feedback)
    state["updatedAt"] = feedback["gradedAt"]
    atomic_json(TRANSLATION_PROGRESS_FILE, progress)
    return feedback, state


def history_path(session_id):
    if not isinstance(session_id, str) or not session_id or len(session_id) > 240:
        raise ValueError("文章编号无效")
    return HISTORY_DIR / (hashlib.sha256(session_id.encode("utf-8")).hexdigest() + ".json")


def reading_library():
    """Store personal organization separately from article content and study progress."""
    path = HISTORY_DIR.parent / "reading_library.json"
    try:
        library = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"version": 1, "categories": [], "articles": {}}
    if (not isinstance(library, dict) or not isinstance(library.get("categories"), list)
            or not isinstance(library.get("articles"), dict)
            or any(not isinstance(c, dict) or not isinstance(c.get("id"), str)
                   or not isinstance(c.get("name"), str) for c in library["categories"])
            or any(not isinstance(record, dict) for record in library["articles"].values())):
        raise ValueError("文章分类记录无法读取，请保留原文件后检查")
    return library


def save_reading_library(library):
    atomic_json(HISTORY_DIR.parent / "reading_library.json", library)


def file_added_time(path):
    stat = path.stat()
    return datetime.fromtimestamp(getattr(stat, "st_birthtime", stat.st_mtime), STUDY_TIMEZONE)


def completion_time(value):
    if not isinstance(value, str):
        return None
    try:
        timestamp = datetime.fromisoformat(value)
        # The original tracker's naive timestamps were written in local study time.
        return (timestamp.replace(tzinfo=STUDY_TIMEZONE) if timestamp.tzinfo is None
                else timestamp.astimezone(STUDY_TIMEZONE))
    except (ValueError, OverflowError):
        return None


def recorded_finishes():
    """Find the first tracker finish for each article and question count."""
    first = {}
    try:
        records = EVENTS_FILE.open(encoding="utf-8", errors="replace")
    except OSError:
        return first
    with records:
        for line in records:
            try:
                event = json.loads(line)
                if event.get("path") != "/finish":
                    continue
                data = event["data"]
                session_id, total = data.get("mode"), data.get("total")
                if not isinstance(session_id, str) or type(total) is not int or total <= 0:
                    continue
                when = completion_time(event.get("ts"))
                key = (session_id, total)
                if when is not None and (key not in first or when < first[key]):
                    first[key] = when
            except (ValueError, KeyError, AttributeError):
                continue
    return first


def reading_progress(session):
    total = len(session["questions"])
    answers = session.get("answers", {})
    return sum(str(index) in answers for index in range(total)), total


def exam_metadata(session):
    exam = session.get("exam") or {}
    source = session.get("source") or {}
    exam_type = exam.get("type")
    texts = [str(session.get(field, "")) for field in ("level", "id", "title")]
    if exam_type not in ("CET-4", "CET-6", "IELTS", "other"):
        exam_type = next((code for value in texts for code, pattern in EXAM_PATTERNS if pattern.search(value)), "other")

    year, month = exam.get("year"), exam.get("month")
    if type(year) is not int or not 1900 <= year <= 2199:
        year = month = None
        if source.get("kind") in (None, "past-paper", "live-original-exam"):
            for label in [str(source.get("examLabel", "")), texts[0], texts[2]]:
                match = re.search(r"(?<!\d)((?:19|20|21)\d{2})\s*年\s*(1[0-2]|[1-9])\s*月", label)
                if match:
                    year, month = map(int, match.groups())
                    break
    if type(month) is not int or not 1 <= month <= 12:
        month = None
    period = f"{year:04d}-{month:02d}" if year and month else str(year) if year else None

    set_number = exam.get("set", source.get("sourceSet"))
    if isinstance(set_number, str) and re.fullmatch(r"[0-9]{1,3}", set_number):
        set_number = int(set_number)
    passage_number = exam.get("passage")
    if passage_number is None and type(source.get("passageIndex")) is int:
        passage_number = source["passageIndex"] + 1
    if passage_number is None:
        label = source.get("passageLabel") or session.get("subtitle") or ""
        match = re.search(r"\bPassage\s+(one|two|three|[1-9][0-9]{0,2})\b", label, re.I)
        if match:
            value = match.group(1).lower()
            passage_number = int(value) if value.isdigit() else {"one": 1, "two": 2, "three": 3}[value]
    return {"examType": exam_type, "examPeriod": period,
            "examSet": set_number if type(set_number) is int and set_number > 0 else None,
            "examPassage": passage_number if type(passage_number) is int and passage_number > 0 else None}


def save_history(session):
    if not isinstance(session, dict) or not isinstance(session.get("questions"), list):
        raise ValueError("文章数据无效")
    path = history_path(session.get("id"))
    previous = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    added = (completion_time((previous or {}).get("addedAt")) or completion_time(session.get("addedAt"))
             or (file_added_time(path) if path.exists() else datetime.now(STUDY_TIMEZONE)))
    session = {**session, "addedAt": added.isoformat(timespec="microseconds")}
    if previous is not None:
        if not session.get("paragraphs") and previous.get("sourceSnapshot") and previous.get("paragraphs"):
            session = with_snapshot(session, previous)
        if previous.get("completedAt") and not session.get("completedAt"):
            session = {**session, "completedAt": previous["completedAt"]}
    if session.get("source", {}).get("liveUrl") and session.get("paragraphs"):
        session = {**session, "sourceSnapshot": True}
    if previous != session:
        atomic_json(path, session)


def with_snapshot(session, snapshot):
    questions = []
    for index, question in enumerate(session["questions"]):
        old = snapshot["questions"][index] if index < len(snapshot["questions"]) else {}
        merged = {**old, **question}
        for field in ("prompt", "options", "answerIndex", "evidenceSid"):
            if field in old:
                merged[field] = old[field]
        questions.append(merged)
    return {**session, "paragraphs": snapshot["paragraphs"], "questions": questions, "sourceSnapshot": True}


def loaded_session(stored):
    session = None
    if not stored.get("paragraphs"):
        path = history_path(stored.get("id"))
        if path.exists():
            snapshot = json.loads(path.read_text(encoding="utf-8"))
            if snapshot.get("sourceSnapshot") and snapshot.get("paragraphs"):
                session = with_snapshot(stored, snapshot)
    session = materialize_analysis(session) if session is not None else hydrate_session(stored)
    if session.get("source", {}).get("liveUrl") and session.get("paragraphs"):
        session["sourceSnapshot"] = True
    if ANALYSIS_EXTRA_FILE.exists():
        extra = json.loads(ANALYSIS_EXTRA_FILE.read_text(encoding="utf-8")).get(session.get("id"), {})
        for sid, details in extra.items():
            if sid in session.get("sentenceAnalysis", {}):
                if isinstance(details, list):
                    session["sentenceAnalysis"][sid]["readingSteps"] = details
                elif isinstance(details, dict):
                    for field in ("translation", "readingSteps", "grammar"):
                        if field in details:
                            session["sentenceAnalysis"][sid][field] = details[field]
    sid = session.get("id")
    if isinstance(sid, str) and sid:
        reading_file = READINGS_DIR / f"{sid}.json"
        if reading_file.exists():
            try:
                source_doc = json.loads(reading_file.read_text(encoding="utf-8"))
                if isinstance(source_doc.get("visuals"), list) and source_doc["visuals"]:
                    session["visuals"] = source_doc["visuals"]
            except (OSError, ValueError):
                pass
    return session


def valid_option_translations(options, translations):
    return (isinstance(options, list) and isinstance(translations, list)
            and len(translations) == len(options)
            and all(isinstance(text, str) and text.strip() for text in translations))


def with_question_translations(session):
    """Add translations for existing readings to the response only."""
    try:
        translations = json.loads(QUESTION_TRANSLATIONS_FILE.read_text(encoding="utf-8")).get(session["id"], {})
    except (OSError, ValueError, AttributeError):
        return session
    if not isinstance(translations, dict) or not translations:
        return session
    questions = []
    for question in session["questions"]:
        entry = translations.get(question.get("prompt"))
        if isinstance(entry, str):
            entry = {"promptZh": entry}
        extra = {}
        if isinstance(entry, dict):
            prompt_zh = entry.get("promptZh")
            if not question.get("promptZh") and isinstance(prompt_zh, str) and prompt_zh.strip():
                extra["promptZh"] = prompt_zh
            options, options_zh = question.get("options"), entry.get("optionsZh")
            if (entry.get("options") == options and valid_option_translations(options, options_zh)
                    and not valid_option_translations(options, question.get("optionsZh"))):
                extra["optionsZh"] = options_zh
        questions.append({**question, **extra})
    return {**session, "questions": questions}


def import_history():
    candidates = {}
    for path in READINGS_DIR.glob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if (not data.get("id") or not isinstance(data.get("questions"), list)
                    or (not data.get("answers") and data.get("queued") is not True)):
                continue
            previous = candidates.get(data["id"])
            if previous is None or len(data.get("answers", {})) > len(previous.get("answers", {})):
                candidates[data["id"]] = {**data, "addedAt": data.get("addedAt") or file_added_time(path).isoformat(timespec="microseconds")}
        except (OSError, ValueError, TypeError):
            continue
    for session_id, data in candidates.items():
        if not history_path(session_id).exists():
            save_history(data)


def history_list(current, include_deleted=False):
    import_history()
    save_history(current)
    library = reading_library()
    finishes = recorded_finishes()
    articles = []
    for path in HISTORY_DIR.glob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            answered, total = reading_progress(data)
            complete = total > 0 and answered == total
            personal = library["articles"].get(data["id"], {})
            if personal.get("deletedAt") and not include_deleted:
                continue
            completed = None
            if complete:
                completed = completion_time(data.get("completedAt")) or finishes.get((data["id"], total))
            articles.append({"id": data["id"], "title": data.get("title", "未命名文章"),
                             "authorLabel": authorship_label(data) if data.get("knowledgeCourse") else None,
                             "subtitle": data.get("subtitle", ""), "answered": answered, "total": total,
                             "complete": complete, "completedDate": completed.date().isoformat() if completed else None,
                             "completedAt": completed.isoformat(timespec="seconds") if completed else None,
                             "current": data["id"] == current["id"],
                             **exam_metadata(data),
                             "addedAt": (completion_time(data.get("addedAt")) or file_added_time(path)).isoformat(timespec="microseconds"),
                             "isRead": complete or personal.get("isRead") is True,
                             "readAt": personal.get("readAt") or (completed.isoformat(timespec="seconds") if completed else None),
                             "categoryIds": personal.get("categoryIds", []),
                             "deletedAt": personal.get("deletedAt"),
                             "savedOffline": bool(data.get("paragraphs")), "updatedAt": path.stat().st_mtime})
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return sorted(articles, key=lambda item: (item["addedAt"], item["id"]), reverse=True)


def history_payload(current):
    rows = history_list(current, include_deleted=True)
    return {"articles": [row for row in rows if not row["deletedAt"]],
            "deletedArticles": sorted((row for row in rows if row["deletedAt"]),
                                      key=lambda row: row["deletedAt"], reverse=True),
            "categories": reading_library()["categories"]}


def knowledge_payload(course_id=None):
    courses = dict(course_catalogues(COURSES_DIR))
    if course_id is None:
        return {"subjects": [
            {"id": slug, "name": data["name"], "description": data["description"],
             "total": sum(len(stage["lessons"]) for stage in data["stages"])}
            for slug, data in courses.items()
        ]}

    course = courses[course_id]
    import_history()
    current = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
    library = reading_library()["articles"]

    def with_progress(lesson):
        article_id = lesson["articleId"]
        path = history_path(article_id)
        saved = current if article_id == current["id"] else (
            json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        )
        if saved is None:
            return {**lesson, "status": "planned"}
        answered, total = reading_progress(saved)
        personal = library.get(article_id, {})
        complete = (total > 0 and answered == total) or personal.get("isRead") is True
        state = "completed" if complete else "started" if answered else "ready"
        if personal.get("deletedAt"):
            state = "deleted"
        return {**lesson, "status": state, "answered": answered, "total": total,
                "authorLabel": authorship_label(saved)}

    stages = [
        {**stage, "lessons": [with_progress(lesson) for lesson in stage["lessons"]]}
        for stage in course["stages"]
    ]
    lessons = [lesson for stage in stages for lesson in stage["lessons"]]
    feedback = course_feedback(load_feedback(KNOWLEDGE_FEEDBACK_FILE), course_id,
                               {lesson["articleId"] for lesson in lessons})
    review = course_assessment(
        ROOT / "profile.md", EVENTS_FILE, {lesson["articleId"] for lesson in lessons},
        marks_file=MARKS_FILE, readings_dir=READINGS_DIR, history_dir=HISTORY_DIR,
        library_file=HISTORY_DIR.parent / "reading_library.json",
        signals_file=HISTORY_DIR.parent / "reading_signals.json", anki_fn=recent_reading_vocab,
    )
    reviewed_at = completion_time(review["reviewMeta"].get("lastReviewedAt"))
    new_feedback = sum(not reviewed_at or completion_time(row["updatedAt"]) > reviewed_at
                       for row in feedback["recentChanges"])
    review["reviewMeta"]["newFeedbackSinceReview"] = new_feedback
    review["reviewMeta"]["needsProfileUpdate"] |= bool(new_feedback)
    return {
        **course, "stages": stages, "currentSessionId": current["id"],
        "plan": (COURSES_DIR / course_id / "PLAN.md").read_text(encoding="utf-8"),
        "articleFeedback": feedback,
        "assessment": review,
    }


def knowledge_article(course_id, article_id):
    courses = dict(course_catalogues(COURSES_DIR))
    if (not isinstance(course_id, str) or course_id not in courses or not isinstance(article_id, str)
            or article_id not in {lesson["articleId"] for stage in courses[course_id]["stages"] for lesson in stage["lessons"]}):
        raise ValueError("找不到对应的知识课程文章")
    current = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
    path = history_path(article_id)
    if current["id"] == article_id:
        article = current
    elif path.exists():
        article = json.loads(path.read_text(encoding="utf-8"))
    else:
        article = None
        for path in READINGS_DIR.glob("*.json"):
            candidate = json.loads(path.read_text(encoding="utf-8"))
            if candidate.get("id") == article_id:
                article = candidate
                break
    if not article or article.get("knowledgeCourse") != course_id:
        raise ValueError("该知识文章尚不可用")
    return article


def update_reading_library(data, action, current):
    if not isinstance(data, dict):
        raise ValueError("文章管理请求无效")
    library = reading_library()
    if action == "categories":
        if set(data) != {"name"} or not isinstance(data["name"], str):
            raise ValueError("请填写分类名称")
        name = data["name"].strip()
        if not name or len(name) > 40 or any(ord(char) < 32 for char in name):
            raise ValueError("分类名称请填写 1—40 个字符")
        category = next((c for c in library["categories"] if c["name"].casefold() == name.casefold()), None)
        if category is None:
            if len(library["categories"]) >= 60:
                raise ValueError("最多可建立 60 个分类")
            category = {"id": uuid.uuid4().hex, "name": name}
            library["categories"].append(category)
            save_reading_library(library)
        return {**history_payload(current), "category": category}

    session_id = data.get("sessionId")
    path = history_path(session_id)
    if not path.exists():
        raise ValueError("没有找到这篇文章，请刷新列表")
    record = library["articles"].setdefault(session_id, {})
    switched = False
    if action == "update":
        if set(data) - {"sessionId", "isRead", "categoryIds"} or len(data) < 2:
            raise ValueError("文章管理请求无效")
        if record.get("deletedAt"):
            raise ValueError("请先恢复这篇文章")
        if "isRead" in data:
            if type(data["isRead"]) is not bool:
                raise ValueError("阅读状态无效")
            record["isRead"] = data["isRead"]
            if data["isRead"]:
                record["readAt"] = datetime.now(STUDY_TIMEZONE).isoformat(timespec="seconds")
            else:
                record.pop("readAt", None)
        if "categoryIds" in data:
            ids = data["categoryIds"]
            known = {c["id"] for c in library["categories"]}
            if (not isinstance(ids, list) or len(ids) > len(known)
                    or any(not isinstance(cid, str) or cid not in known for cid in ids)
                    or len(set(ids)) != len(ids)):
                raise ValueError("分类已变化，请刷新后重试")
            record["categoryIds"] = ids
    elif action in ("delete", "restore"):
        if set(data) != {"sessionId", "currentSessionId"} or data["currentSessionId"] != current["id"]:
            raise ValueError("其他设备已切换文章，请刷新后重试")
        if action == "restore":
            record.pop("deletedAt", None)
        else:
            record.setdefault("deletedAt", datetime.now(STUDY_TIMEZONE).isoformat(timespec="microseconds"))
            if session_id == current["id"]:
                # Move to another available article; the final deleted article stays recoverable.
                for row in history_list(current):
                    if row["id"] == session_id:
                        continue
                    try:
                        target = loaded_session(json.loads(history_path(row["id"]).read_text(encoding="utf-8")))
                        if not target.get("paragraphs"):
                            continue
                    except (OSError, ValueError, RuntimeError):
                        continue
                    save_history(current)
                    save_history(target)
                    atomic_json(SESSION_FILE, target)
                    current, switched = target, True
                    break
    else:
        raise ValueError("文章管理操作无效")
    save_reading_library(library)
    return {**history_payload(current), "switched": switched, "currentSessionId": current["id"]}


def backfill_history():
    if not BACKFILL_LOCK.acquire(blocking=False):
        return
    try:
        with LOCK:
            import_history()
            stored = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
            save_history(stored)
            paths = list(HISTORY_DIR.glob("*.json"))
            paths.sort(key=lambda path: path == history_path(stored["id"]), reverse=True)
        for path in paths:
            try:
                with LOCK:
                    old = json.loads(path.read_text(encoding="utf-8"))
                if old.get("paragraphs") or not old.get("source", {}).get("liveUrl"):
                    continue
                snapshot = hydrate_session(old)
                if not snapshot.get("paragraphs"):
                    continue
                with LOCK:
                    latest = json.loads(path.read_text(encoding="utf-8"))
                    if not latest.get("paragraphs"):
                        save_history(with_snapshot(latest, snapshot))
            except Exception:
                continue
    finally:
        BACKFILL_LOCK.release()


def read_marks(session_id):
    if not MARKS_FILE.exists():
        return []
    data = json.loads(MARKS_FILE.read_text(encoding="utf-8"))
    return data.get("sessions", {}).get(session_id, [])


def read_ink(session_id):
    if not INK_FILE.exists():
        return []
    data = json.loads(INK_FILE.read_text(encoding="utf-8"))
    return data.get("sessions", {}).get(session_id, [])


def ink_tag():
    try:
        stat = INK_FILE.stat()
    except FileNotFoundError:
        return '"ink-empty"'
    # Writes replace the file atomically. An unchanged tag avoids rereading and resending the points.
    return f'"ink-{stat.st_ino:x}-{stat.st_mtime_ns:x}-{stat.st_size:x}"'


def validate_stroke(session, stroke):
        if not isinstance(stroke, dict):
            raise ValueError("笔迹格式无效")
        stroke_id, anchor, color = stroke.get("id"), stroke.get("anchor"), stroke.get("color")
        width, points = stroke.get("width"), stroke.get("points")
        mode, part = stroke.get("anchorMode"), stroke.get("anchorPart")
        labels = {paragraph["label"] for paragraph in session["paragraphs"]}
        if not isinstance(stroke_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", stroke_id):
            raise ValueError("笔迹编号无效")
        if not isinstance(anchor, str) or color not in ("ink", "important", "difficult", "question", "green", "purple"):
            raise ValueError("笔迹位置或颜色无效")
        if mode == "question":
            match = re.fullmatch(r"question-(0|[1-9][0-9]{0,5})", anchor)
            if not match or (index := int(match[1])) >= len(session["questions"]):
                raise ValueError("笔迹题号无效")
            parts = {"paper", "prompt", "translation"} | {
                f"{prefix}-{i}" for i in range(len(session["questions"][index]["options"]))
                for prefix in ("option", "option-translation")
            }
            if not isinstance(part, str) or part not in parts:
                raise ValueError("笔迹题目位置无效")
        elif anchor not in labels | {"passage"}:
            raise ValueError("笔迹位置无效")
        if type(width) not in (int, float) or not math.isfinite(width) or not 0.5 <= width <= 12:
            raise ValueError("笔迹宽度无效")
        kind = stroke.get("kind", "pen")
        if kind not in ("pen", "highlighter", "text"):
            raise ValueError("笔迹类型无效")
        min_points = 1 if kind == "text" else 2
        if not isinstance(points, list) or not min_points <= len(points) <= 2000:
            raise ValueError("笔迹点数无效")
        if mode not in (None, "word", "paragraph", "question"):
            raise ValueError("笔迹定位方式无效")
        if mode == "word" and (type(stroke.get("anchorWord")) is not int or not 0 <= stroke["anchorWord"] <= 100000):
            raise ValueError("笔迹文字位置无效")
        fallback = stroke.get("anchorFallback")
        if mode == "word" and (not isinstance(fallback, list) or len(fallback) != 2 or
                               any(type(n) not in (int, float) or not math.isfinite(n) or abs(n) > 20000 for n in fallback)):
            raise ValueError("笔迹备用位置无效")
        text_value = None
        if kind == "text":
            text_value = stroke.get("text")
            if not isinstance(text_value, str) or not 1 <= len(text_value.strip()) <= 500:
                raise ValueError("文本批注内容无效")
            text_value = text_value[:500]
        max_x = 20000 if mode in ("word", "paragraph") else 10
        for point in points:
            if (not isinstance(point, list) or len(point) not in (2, 3) or
                any(type(n) not in (int, float) or not math.isfinite(n) for n in point) or
                not -max_x <= point[0] <= max_x or
                not -20000 <= point[1] <= 20000 or (len(point) == 3 and not 0 <= point[2] <= 1)):
                raise ValueError("笔迹坐标无效")
        clean = {"id": stroke_id, "anchor": anchor, "color": color, "width": width, "points": points}
        if kind == "text":
            clean["kind"] = "text"
            clean["text"] = text_value
        if mode:
            clean.update({"anchorMode": mode, "kind": kind})
            if mode == "word":
                clean["anchorWord"] = stroke["anchorWord"]
                clean["anchorFallback"] = fallback
            if mode == "question":
                clean["anchorPart"] = part
        return clean


def update_ink(session, data):
    store = json.loads(INK_FILE.read_text(encoding="utf-8")) if INK_FILE.exists() else {"version": 1, "sessions": {}}
    strokes = store.setdefault("sessions", {}).setdefault(session["id"], [])
    action = data.get("action")
    if action == "add":
        stroke = validate_stroke(session, data.get("stroke"))
        stroke_id = stroke["id"]
        existing = next((item for item in strokes if item["id"] == stroke_id), None)
        if existing and existing != stroke:
            raise ValueError("笔迹编号重复")
        if not existing:
            if len(strokes) >= 5000:
                raise ValueError("本篇笔迹过多")
            strokes.append(stroke)
    elif action in ("delete", "replace"):
        ids = data.get("ids") if action == "delete" else data.get("remove")
        if not isinstance(ids, list) or not (1 if action == "delete" else 0) <= len(ids) <= 5000 or any(
            not isinstance(item, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", item) for item in ids
        ):
            raise ValueError("笔迹编号无效")
        additions = data.get("strokes", []) if action == "replace" else []
        if not isinstance(additions, list) or len(additions) > 5000:
            raise ValueError("笔迹格式无效")
        additions = [validate_stroke(session, stroke) for stroke in additions]
        ids = set(ids)
        remaining = [stroke for stroke in strokes if stroke["id"] not in ids]
        existing = {stroke["id"]: stroke for stroke in remaining}
        for stroke in additions:
            if stroke["id"] in existing and existing[stroke["id"]] != stroke:
                raise ValueError("笔迹编号重复")
            if stroke["id"] not in existing:
                remaining.append(stroke)
                existing[stroke["id"]] = stroke
        if len(remaining) > 5000:
            raise ValueError("本篇笔迹过多")
        strokes[:] = remaining
    else:
        raise ValueError("笔迹操作无效")
    temp = INK_FILE.with_suffix(".json.tmp")
    temp.write_text(json.dumps(store, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(INK_FILE)
    return strokes


def word_boundaries(paragraph):
    starts, ends, offset = set(), set(), 0
    word_pattern = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*")
    wrapper_pattern = re.compile(r"[A-Za-z]+(?:['’][A-Za-z]+)*")
    for sentence in paragraph["sentences"]:
        text = sentence["html"]
        ranges, cursor = [], 0
        for match in wrapper_pattern.finditer(text):
            ranges.extend(((cursor, match.start()), (match.start(), match.end())))
            cursor = match.end()
        ranges.append((cursor, len(text)))
        for left, right in ranges:
            for match in word_pattern.finditer(text, left, right):
                starts.add(offset + len(text[:match.start()].encode("utf-16-le")) // 2)
                ends.add(offset + len(text[:match.end()].encode("utf-16-le")) // 2)
        parser = SourceParser()
        parser.feed(text)
        offset += len(parser.root.text().encode("utf-16-le")) // 2 + 1
    return starts, ends


def update_marks(session, data):
    store = json.loads(MARKS_FILE.read_text(encoding="utf-8")) if MARKS_FILE.exists() else {"version": 1, "sessions": {}}
    marks = store.setdefault("sessions", {}).setdefault(session["id"], [])
    action = data.get("action")
    if action in ("add", "note"):
        mark = data.get("mark")
        if not isinstance(mark, dict):
            raise ValueError("标记格式无效")
        mark_id = mark.get("id")
        if not isinstance(mark_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", mark_id):
            raise ValueError("标记编号无效")
        existing = next((item for item in marks if item["id"] == mark_id), None)
        note = ""
        if action == "note":
            note = data.get("note")
            if not isinstance(note, str) or len(note) > 2000:
                raise ValueError("笔记最多 2000 字")
            note = note.strip()
        now_iso = datetime.now(STUDY_TIMEZONE).isoformat(timespec="seconds")
        if action == "note" and existing is not None:
            if note:
                existing["note"] = note
                existing["updatedAt"] = now_iso
            elif existing.get("color"):
                existing.pop("note", None)
                existing["updatedAt"] = now_iso
            else:
                marks.remove(existing)
        else:
            if action == "note" and not note:
                raise ValueError("这条笔记已不存在")
            label, start, end, color = (mark.get(key) for key in ("label", "start", "end", "color"))
            paragraph = next((p for p in session["paragraphs"] if p["label"] == label), None)
            if paragraph is None or type(start) is not int or type(end) is not int or start >= end:
                raise ValueError("标记位置无效")
            starts, ends = word_boundaries(paragraph)
            if start not in starts or end not in ends or not isinstance(color, str) or color not in MARK_COLORS:
                raise ValueError("标记位置或颜色无效")
            mark = {"id": mark_id, "label": label, "start": start, "end": end, "color": color}
            if existing is not None:
                if any(existing.get(key) != value for key, value in mark.items()):
                    raise ValueError("标记编号重复")
            else:
                if len(marks) >= 5000:
                    raise ValueError("本篇标记过多")
                if note:
                    mark["note"] = note
                mark["createdAt"] = now_iso
                mark["updatedAt"] = now_iso
                marks.append(mark)
    elif action == "delete":
        ids = data.get("ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 5000 or any(not isinstance(i, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", i) for i in ids):
            raise ValueError("标记编号无效")
        ids = set(ids)
        # Clearing a line must not delete a personal note anchored to that line.
        marks[:] = [({**mark, "color": None} if mark["id"] in ids else mark) for mark in marks
                    if mark["id"] not in ids or mark.get("note")]
    else:
        raise ValueError("标记操作无效")
    atomic_json(MARKS_FILE, store)
    return marks


def record_reading_signal(session, data):
    """Lightweight per-article reading fluency telemetry (analysis opens & dictionary lookups)."""
    signal_type = data.get("type")
    if signal_type not in ("analysis", "lookup"):
        raise ValueError("阅读信号类型无效")
    signals_path = HISTORY_DIR.parent / "reading_signals.json"
    try:
        store = json.loads(signals_path.read_text(encoding="utf-8")) if signals_path.exists() else {"version": 1, "sessions": {}}
    except (OSError, ValueError):
        store = {"version": 1, "sessions": {}}
    if not isinstance(store, dict) or not isinstance(store.get("sessions"), dict):
        store = {"version": 1, "sessions": {}}
    entry = store["sessions"].setdefault(session["id"], {"analysisOpened": [], "lookupWords": []})
    now_iso = datetime.now(STUDY_TIMEZONE).isoformat(timespec="seconds")
    if signal_type == "analysis":
        label = str(data.get("label") or "").strip()[:24]
        valid_labels = {p.get("label") for p in session.get("paragraphs", [])}
        if not label or (valid_labels and label not in valid_labels):
            raise ValueError("段落标签无效")
        opened = entry.setdefault("analysisOpened", [])
        if label not in opened and len(opened) < 50:
            opened.append(label)
    else:
        word = re.sub(r"\s+", " ", str(data.get("word") or "").strip().lower())[:64]
        if not word:
            raise ValueError("查词内容无效")
        words = entry.setdefault("lookupWords", [])
        if word not in words:
            words.append(word)
            if len(words) > 80:
                del words[:-80]
    entry["lastActivityAt"] = now_iso
    atomic_json(signals_path, store)
    return entry


def post_tracker(path, data):
    request = Request(
        TRACKER + path,
        data=json.dumps(data, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with TRACKER_OPENER.open(request, timeout=3) as response:
        return response.status == 200


def local_anki_origin(host, origin):
    # Anki writes are only available to the reading page opened on this Mac or its LAN IP.
    if not host or origin != f"http://{host}":
        return False
    try:
        parsed = urlsplit(f"http://{host}")
        if parsed.username is not None or parsed.path or parsed.query or parsed.fragment or parsed.port == 0:
            return False
        if parsed.hostname == "localhost":
            return True
        address = ip_address(parsed.hostname)
        return address.is_private and not (address.is_unspecified or address.is_multicast)
    except ValueError:
        return False


class ReadingHTTPServer(ThreadingHTTPServer):
    request_queue_size = 32


class Handler(BaseHTTPRequestHandler):
    def send_file(self, path, content_type, ranged=False):
        size = path.stat().st_size
        start, end = 0, size - 1
        partial = ranged and bool(self.headers.get("Range"))
        if partial:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers["Range"])
            if not match or not any(match.groups()):
                start = size
            elif not match[1]:
                start = max(0, size - int(match[2]))
            else:
                start = int(match[1])
                end = min(int(match[2]), end) if match[2] else end
            if start >= size or end < start:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "private, max-age=31536000, immutable" if ranged else "no-store")
        if ranged:
            self.send_header("Accept-Ranges", "bytes")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command != "HEAD":
            with path.open("rb") as source:
                source.seek(start)
                self.wfile.write(source.read(end - start + 1))

    def send_json(self, status, data, *, etag=None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if etag is not None:
            self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(body)

    def send_ink(self, requested_id):
        with LOCK:
            # Polling needs only the article ID; it should not reconstruct article analyses or fetch sources.
            session_id = json.loads(SESSION_FILE.read_text(encoding="utf-8"))["id"]
            if requested_id != session_id:
                self.send_json(409, {"error": "阅读篇章已切换，请刷新页面"})
                return
            tag = ink_tag()
            strokes = None if self.headers.get("If-None-Match") == tag else read_ink(session_id)
        if strokes is None:
            self.send_response(304)
            self.send_header("ETag", tag)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
        else:
            self.send_json(200, {"strokes": strokes}, etag=tag)

    def do_GET(self):
        route = urlsplit(self.path)
        if route.path == "/api/knowledge-feedback":
            try:
                params = parse_qs(route.query)
                with LOCK:
                    article = knowledge_article(params.get("courseId", [None])[0], params.get("articleId", [None])[0])
                    record = load_feedback(KNOWLEDGE_FEEDBACK_FILE)["articles"].get(article["id"], {})
                    result = {"feedback": public_feedback(record), "dimensions": DIMENSIONS,
                              "authorLabel": authorship_label(article)}
                self.send_json(200, result)
            except (ValueError, KeyError) as exc:
                self.send_json(400, {"error": str(exc)})
            except OSError:
                self.send_json(503, {"error": "文章反馈暂不可用，请重试"})
        elif route.path == "/api/knowledge" or re.fullmatch(r"/api/knowledge/[a-z0-9-]+", route.path):
            try:
                course_id = route.path.split("/")[3] if route.path.count("/") == 3 else None
                with LOCK:
                    result = knowledge_payload(course_id)
                self.send_json(200, result)
            except KeyError:
                self.send_json(404, {"error": "没有找到这个学科。"})
            except (OSError, ValueError):
                self.send_json(503, {"error": "学习资料暂不可用，请重试。"})
        elif route.path == "/api/video-resources":
            try:
                self.send_json(200, json.loads((ROOT / "video_resources.json").read_text(encoding="utf-8")))
            except (OSError, ValueError):
                self.send_json(503, {"error": "视频资料暂不可用，请稍后重试。"})
        elif route.path == "/api/backtranslation/sets":
            try:
                with LOCK:
                    result = translation_sets()
                self.send_json(200, result)
            except (OSError, ValueError, TypeError):
                self.send_json(503, {"error": "回译题组暂不可用，请稍后重试。"})
        elif route.path == "/api/dictation/set":
            try:
                practice_id = parse_qs(route.query).get("id", [""])[0]
                with LOCK:
                    practice = translation_set(practice_id)
                    if not practice_permits(practice, "dictation"):
                        raise ValueError("这组材料尚未准备听写")
                    state = dictation_progress(DICTATION_PROGRESS_FILE)["practices"].get(practice_id, {})
                self.send_json(200, {**practice, "state": state})
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except (OSError, TypeError):
                self.send_json(503, {"error": "听写记录暂不可用，请稍后重试。"})
        elif route.path == "/api/article-practice/audio":
            try:
                params = parse_qs(route.query)
                with LOCK:
                    practice = translation_set(params.get("practiceId", [""])[0])
                    question = next((q for q in practice["questions"] if q["id"] == params.get("questionId", [""])[0]), None)
                if not practice_permits(practice, "dictation") or not question:
                    raise ValueError("找不到已准备的听写句")
                audio = ensure_utterance(question["english"], params.get("voice", [VOICE])[0])
                self.send_file(audio, "audio/mpeg", ranged=True)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except Exception:
                self.send_json(503, {"error": "本句配音暂不可用，请检查网络后重试。"})
        elif route.path == "/api/backtranslation/set":
            try:
                practice_id = parse_qs(route.query).get("id", [""])[0]
                with LOCK:
                    practice = translation_set(practice_id)
                    state = translation_states(practice_id)
                self.send_json(200, {**practice, "state": state})
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except (OSError, TypeError):
                self.send_json(503, {"error": "回译题组暂不可用，请稍后重试。"})
        elif route.path == "/api/translation-practice":
            try:
                with LOCK:
                    practice = translation_set(translation_practice()["id"])
                    state = translation_states(practice["id"])
                self.send_json(200, {**practice, "state": state})
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except (OSError, TypeError):
                self.send_json(503, {"error": "回译练习暂不可用，请稍后重试。"})
        elif route.path == "/api/dictionary":
            try:
                params = parse_qs(route.query)
                result = lookup(params.get("word", [""])[0])
                if result is None:
                    self.send_json(404, {"error": "词典中未找到这个单词"})
                else:
                    self.send_json(200, result)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except Exception:
                self.send_json(503, {"error": "本地词典暂不可用，请稍后重试"})
        elif route.path == "/api/voices":
            self.send_json(200, {"voices": [
                {"id": key, "label": value, "multilingual": key.endswith("MultilingualNeural")}
                for key, value in VOICES.items()
            ]})
        elif route.path in ("/api/pronunciation", "/api/voice-preview"):
            try:
                params = parse_qs(route.query)
                voice = params.get("voice", [VOICE])[0]
                if route.path == "/api/pronunciation":
                    audio = ensure_pronunciation(params.get("word", [""])[0], voice)
                else:
                    audio = ensure_utterance(PREVIEW_TEXT, voice)
                self.send_file(audio, "audio/mpeg", ranged=True)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except Exception:
                self.send_json(503, {"error": "发音暂不可用，请检查网络后重试。"})
        elif route.path in ("/reading_listening.js", "/reading_listening.css", "/reading_lookup.js", "/reading_lookup.css",
                            "/backtranslation.js", "/backtranslation_compare.js", "/backtranslation_compare.css", "/video_resources.js",
                            "/knowledge_courses.js", "/knowledge_courses.css", "/knowledge_visuals.js",
                            "/article_practice.js", "/article_practice.css"):
            self.send_file(ROOT / route.path[1:], "text/javascript; charset=utf-8" if route.path.endswith(".js") else "text/css; charset=utf-8")
        elif re.fullmatch(r"/audio/[a-f0-9]{64}\.mp3", route.path):
            audio = CACHE / route.path.rsplit("/", 1)[1]
            if audio.exists():
                self.send_file(audio, "audio/mpeg", ranged=True)
            else:
                self.send_json(404, {"error": "请先生成本段朗读"})
        elif route.path == "/api/reading-ink":
            try:
                self.send_ink(parse_qs(route.query).get("sessionId", [None])[0])
            except (BrokenPipeError, ConnectionResetError):
                pass
            except (OSError, ValueError, KeyError):
                self.send_json(503, {"error": "笔迹暂不可用，请稍后重试。"})
        elif route.path in ("/api/listening", "/api/listening-state", "/api/reading-marks"):
            try:
                params = parse_qs(route.query)
                session = loaded_session(json.loads(SESSION_FILE.read_text(encoding="utf-8")))
                if params.get("sessionId", [None])[0] != session["id"]:
                    self.send_json(409, {"error": "阅读篇章已切换，请刷新页面"})
                    return
                if route.path == "/api/reading-marks":
                    with LOCK:
                        self.send_json(200, {"marks": read_marks(session["id"])})
                elif route.path.endswith("-state"):
                    with LOCK:
                        self.send_json(200, {"state": read_state(session["id"])})
                else:
                    label = params.get("paragraph", [None])[0]
                    paragraph = next((p for p in session["paragraphs"] if p["label"] == label), None)
                    if paragraph is None:
                        raise ValueError("段落不存在")
                    voice = params.get("voice", [VOICE])[0]
                    recording = original_audio_manifest(session, paragraph)
                    self.send_json(200, recording if recording is not None else ensure_audio(paragraph, voice))
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except Exception:
                self.send_json(503, {"error": "音频暂不可用，请检查网络后点击重试。"})
        elif self.path in ("/", "/reading_studio.html"):
            body = PAGE_FILE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        elif route.path == "/api/history":
            try:
                with LOCK:
                    stored = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
                    self.send_json(200, history_payload(loaded_session(stored)))
                threading.Thread(target=backfill_history, daemon=True).start()
            except Exception as exc:
                self.send_json(503, {"error": str(exc)})
        elif self.path == "/api/session":
            try:
                with LOCK:
                    session = loaded_session(json.loads(SESSION_FILE.read_text(encoding="utf-8")))
                    save_history(session)
                self.send_json(200, with_question_translations(session))
            except Exception:
                self.send_json(503, {"error": "真题来源暂时无法载入，请稍后刷新。"})
        elif self.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
        else:
            self.send_json(404, {"error": "页面不存在"})

    def save_anki_word(self):
        if not local_anki_origin(self.headers.get("Host"), self.headers.get("Origin")):
            self.send_json(403, {"error": "请从本机或局域网的阅读网站添加生词。"})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "生词请求格式无效。"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096:
                raise ValueError("生词请求长度无效。")
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or not isinstance(data.get("word"), str) or not isinstance(data.get("sid"), str):
                raise ValueError("请在原文选中一个单词或短语。")
            word = normalize_term(data["word"])
            voice = validate_voice(data.get("voice", VOICE))
            with LOCK:
                stored = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
                if data.get("sessionId") != stored["id"]:
                    self.send_json(409, {"error": "阅读篇章已切换，请刷新页面。"})
                    return
                session = loaded_session(stored)
            match = next(((s["html"], p["label"]) for p in session["paragraphs"] for s in p["sentences"]
                          if s["sid"] == data["sid"]), None)
            if match is None or not word_pattern(word).search(match[0]):
                raise ValueError("所选内容必须来自原文同一句中的单词或短语。")
            try:
                entry = lookup(word, phrases=True) or {}
            except RuntimeError:
                entry = {}
            analysis = session.get("sentenceAnalysis", {}).get(data["sid"], {})
            if " " in word:
                for step in analysis.get("readingSteps", []):
                    gloss = step.get("zh", "")
                    text = " ".join(step.get("en", "").lower().replace("’", "'").split()).strip(" ,.?!;:…")
                    if word == text and gloss:
                        entry = {**entry, "translation": gloss}
                        break
            sentence, paragraph = match
            result = add_anki_word(word, sentence, f"{session['title']} · {paragraph}", entry,
                                   example_meaning=analysis.get("translation") or "", voice=voice)
            self.send_json(200, result)
        except (ValueError, KeyError) as exc:
            self.send_json(400, {"error": str(exc)})
        except AnkiError as exc:
            self.send_json(503, {"error": str(exc)})
        except Exception:
            self.send_json(503, {"error": "暂时无法加入 Anki，请稍后重试。"})

    def do_POST(self):
        if self.path == "/api/knowledge-feedback":
            if not local_anki_origin(self.headers.get("Host"), self.headers.get("Origin")):
                self.send_json(403, {"error": "请从本机或局域网的学习网站保存反馈"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send_json(415, {"error": "文章反馈请求格式无效"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 20000:
                    raise ValueError("请求长度无效")
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict):
                    raise ValueError("文章反馈请求格式无效")
                with LOCK:
                    article = knowledge_article(data.get("courseId"), data.get("articleId"))
                    store = load_feedback(KNOWLEDGE_FEEDBACK_FILE)
                    saved = revise_feedback(store, data, article["knowledgeCourse"], article)
                    atomic_json(KNOWLEDGE_FEEDBACK_FILE, store)
                self.send_json(200, {"feedback": public_feedback(saved)})
            except FeedbackConflict as exc:
                self.send_json(409, {"error": str(exc)})
            except (ValueError, KeyError, TypeError) as exc:
                self.send_json(400, {"error": str(exc)})
            except OSError:
                self.send_json(503, {"error": "反馈未保存，请稍后重试"})
            return
        if self.path == "/api/anki/add":
            self.save_anki_word()
            return
        if self.path in ("/api/history/update", "/api/history/categories", "/api/history/delete", "/api/history/restore"):
            if not local_anki_origin(self.headers.get("Host"), self.headers.get("Origin")):
                self.send_json(403, {"error": "请从本机或局域网的阅读网站管理文章。"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send_json(415, {"error": "文章管理请求格式无效"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 10000:
                    raise ValueError("请求长度无效")
                data = json.loads(self.rfile.read(size))
                with LOCK:
                    current = loaded_session(json.loads(SESSION_FILE.read_text(encoding="utf-8")))
                    history_list(current)
                    result = update_reading_library(data, self.path.rsplit("/", 1)[1], current)
                self.send_json(200, result)
            except (ValueError, TypeError, KeyError) as exc:
                self.send_json(400, {"error": str(exc)})
            except Exception:
                self.send_json(503, {"error": "文章管理记录暂时无法保存，请稍后重试"})
            return
        if self.path in ("/api/dictation/progress", "/api/dictation/check"):
            if not local_anki_origin(self.headers.get("Host"), self.headers.get("Origin")):
                self.send_json(403, {"error": "请从本地阅读页保存练习"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send_json(415, {"error": "听写请求格式无效"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 50000:
                    raise ValueError("请求大小无效")
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError("听写数据格式无效")
                with LOCK:
                    practice = translation_set(payload.get("practiceId"))
                    data = dictation_progress(DICTATION_PROGRESS_FILE)
                    state = revise_dictation(data, practice, payload, self.path.endswith("/check"))
                    atomic_json(DICTATION_PROGRESS_FILE, data)
                self.send_json(200, {"state": state})
            except PracticeConflict as exc:
                self.send_json(409, {"error": str(exc)})
            except (ValueError, TypeError) as exc:
                self.send_json(400, {"error": str(exc)})
            except OSError:
                self.send_json(503, {"error": "听写草稿暂未保存，请重试。"})
            return
        if self.path in ("/api/translation-practice", "/api/backtranslation/progress", "/api/backtranslation/grade",
                         "/api/backtranslation/delete", "/api/backtranslation/restore"):
            if not local_anki_origin(self.headers.get("Host"), self.headers.get("Origin")):
                self.send_json(403, {"error": "请从本机或局域网的学习网站保存回译。"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send_json(415, {"error": "回译请求格式无效。"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 20000:
                    raise ValueError("请求长度无效")
                data = json.loads(self.rfile.read(size))
                if self.path in ("/api/backtranslation/delete", "/api/backtranslation/restore"):
                    with LOCK:
                        result = archive_translation_set(data, restore=self.path.endswith("/restore"))
                    self.send_json(200, result)
                elif self.path == "/api/backtranslation/grade":
                    if not isinstance(data, dict) or set(data) != {"practiceId", "questionId", "stage", "text"}:
                        raise ValueError("批改请求格式无效")
                    stage, text = data["stage"], data["text"]
                    if type(stage) is not int or stage not in (1, 2) or not isinstance(text, str) or not text.strip() or len(text) > 2000 or "\x00" in text:
                        raise ValueError("请先填写不超过 2000 字的答案。")
                    with LOCK:
                        practice = translation_set(data["practiceId"])
                        if not practice_permits(practice, "backtranslation"):
                            raise ValueError("这组材料尚未准备回译")
                        question = next((q for q in practice["questions"] if q["id"] == data["questionId"]), None)
                        if question is None:
                            raise ValueError("找不到该回译题")
                        state = translation_states(practice["id"]).get(question["id"], {})
                        text_key = "chineseText" if stage == 1 else "englishText"
                        if state.get(text_key, "") != text:
                            raise ValueError("答案尚未保存，请重试。")
                        revision = state.get(text_key + "Revision", 0)
                        source_chinese = state.get("chineseText", "") if stage == 2 else None
                        chinese_revision = state.get("chineseTextRevision", 0) if stage == 2 else None
                        if stage == 2 and not source_chinese.strip():
                            raise ValueError("请先写下中文译文，再开始回译。")
                    feedback = grade_translation(question, stage, text)
                    with LOCK:
                        feedback, state = save_translation_feedback(practice["id"], question["id"], stage, text, revision,
                                                                   feedback, source_chinese, chinese_revision)
                    self.send_json(200, {"feedback": feedback, "state": state})
                else:
                    with LOCK:
                        state = save_translation_progress(data)
                    self.send_json(200, {"state": state})
            except (ValueError, TypeError, json.JSONDecodeError) as exc:
                self.send_json(400, {"error": str(exc)})
            except OSError:
                self.send_json(503, {"error": "回译进度暂时无法保存，请稍后重试。"})
            except RuntimeError as exc:
                self.send_json(503, {"error": str(exc)})
            return
        if self.path not in ("/api/answer", "/api/note", "/api/listening-state", "/api/reading-marks", "/api/reading-ink", "/api/reading-signal", "/api/history/open"):
            self.send_json(404, {"error": "接口不存在"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < (2000000 if self.path == "/api/reading-ink" else 100000 if self.path == "/api/listening-state" else 10000):
                raise ValueError("请求长度无效")
            data = json.loads(self.rfile.read(size))
            with LOCK:
                stored_session = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
                session = loaded_session(stored_session)
                if self.path == "/api/history/open":
                    if data.get("currentSessionId") != session["id"]:
                        self.send_json(409, {"error": "其他设备已切换文章，请刷新页面"})
                        return
                    path = history_path(data.get("sessionId"))
                    if not path.exists():
                        self.send_json(404, {"error": "没有找到这篇文章"})
                        return
                    if reading_library()["articles"].get(data.get("sessionId"), {}).get("deletedAt"):
                        self.send_json(410, {"error": "这篇文章已删除，请先在“已删除”中恢复"})
                        return
                    target = json.loads(path.read_text(encoding="utf-8"))
                    if target.get("id") != data.get("sessionId"):
                        raise ValueError("文章编号不匹配")
                    target = loaded_session(target)
                    if not target.get("paragraphs"):
                        raise ValueError("该篇正文暂不可用，请联网后重试")
                    save_history(session)
                    save_history(target)
                    atomic_json(SESSION_FILE, target)
                    self.send_json(200, {"id": target["id"]})
                    return
                if data.get("sessionId") != session["id"]:
                    self.send_json(409, {"error": "阅读篇章已切换，请刷新页面"})
                    return
                if self.path == "/api/reading-marks":
                    self.send_json(200, {"marks": update_marks(session, data)})
                    return
                if self.path == "/api/reading-signal":
                    self.send_json(200, {"signal": record_reading_signal(session, data)})
                    return
                if self.path == "/api/reading-ink":
                    self.send_json(200, {"strokes": update_ink(session, data)})
                    return
                if self.path == "/api/listening-state":
                    saved = save_state(session["id"], data.get("state"), session["paragraphs"])
                    self.send_json(200, {"state": saved})
                    return
                if self.path == "/api/note":
                    quote = str(data.get("quote", "")).strip()[:240]
                    question_text = str(data.get("question", "")).strip()[:240]
                    if not quote or not question_text:
                        raise ValueError("请先选中词句并输入问题")
                    note = {
                        "id": "ask-" + uuid.uuid4().hex[:12],
                        "ts": datetime.now().strftime("%Y-%m-%d %H:%M"),
                        "passage": session["title"],
                        "kind": "question", "color": "疑问",
                        "quote": quote, "question": question_text,
                    }
                    if session.get("knowledgeCourse"):
                        note["sessionId"] = session["id"]
                    if not post_tracker("/note", note):
                        raise RuntimeError("阅读笔记暂不可用")
                    session.setdefault("notes", []).insert(0, note)
                    stored_session["notes"] = session["notes"]
                    temp = SESSION_FILE.with_suffix(".json.tmp")
                    temp.write_text(json.dumps(stored_session, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                    temp.replace(SESSION_FILE)
                    save_history({**session, "notes": session["notes"]})
                    self.send_json(200, {"note": note})
                    return
                index = data.get("questionIndex")
                chosen = data.get("chosenIndex")
                hints = data.get("hintsUsed", 0)
                if type(index) is not int or not 0 <= index < len(session["questions"]):
                    raise ValueError("题号无效")
                question = session["questions"][index]
                if type(chosen) is not int or not 0 <= chosen < len(question["options"]):
                    raise ValueError("选项无效")
                if type(hints) is not int or not 0 <= hints <= len(question.get("hints", [])):
                    raise ValueError("提示次数无效")
                guess = data.get("guess") is True
                ok = chosen == question["answerIndex"]
                answer = {"chosenIdx": chosen, "ok": ok, "guess": guess, "hintsUsed": hints}
                before, total = reading_progress(session)
                session.setdefault("answers", {})[str(index)] = answer
                event = {
                    "cat": question["cat"], "tag": question["pill"],
                    "prompt": question["prompt"],
                    "chosen": question["options"][chosen],
                    "answer": question["options"][question["answerIndex"]],
                    "ok": ok and not guess,
                    "guess": guess,
                    "hintsUsed": hints,
                    "rule": question.get("tip", ""),
                }
                if session.get("knowledgeCourse"):
                    event.update(sessionId=session["id"], questionNumber=question["number"],
                                 correct=ok, assessment=question.get("assessment", "reading"))
                tracked = post_tracker("/event", event)
                if not tracked:
                    raise RuntimeError("答题统计暂不可用")
                complete_now = reading_progress(session)[0] == total
                if complete_now and not completion_time(session.get("completedAt")):
                    previous_finish = recorded_finishes().get((session["id"], total))
                    if previous_finish is not None:
                        session["completedAt"] = previous_finish.isoformat(timespec="seconds")
                        session["finishedLogged"] = True
                    elif before < total and not session.get("finishedLogged"):
                        session["completedAt"] = datetime.now(STUDY_TIMEZONE).isoformat(timespec="seconds")
                        try:
                            if post_tracker("/finish", {
                                "mode": session["id"], "total": total,
                                "solid": sum(a["ok"] and not a["guess"] for a in session["answers"].values()),
                            }):
                                session["finishedLogged"] = True
                        except Exception:
                            pass
                stored_session["answers"] = session["answers"]
                if session.get("completedAt"):
                    stored_session["completedAt"] = session["completedAt"]
                if session.get("finishedLogged"):
                    stored_session["finishedLogged"] = True
                atomic_json(SESSION_FILE, stored_session)
                save_history(session)
            self.send_json(200, {"answer": answer, "complete": complete_now})
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception as exc:
            self.send_json(503, {"error": str(exc)})

    def log_message(self, format, *args):
        pass

    def do_HEAD(self):
        route = urlsplit(self.path)
        if re.fullmatch(r"/audio/[a-f0-9]{64}\.mp3", route.path):
            path = CACHE / route.path.rsplit("/", 1)[1]
            if path.exists():
                self.send_file(path, "audio/mpeg", ranged=True)
                return
        self.send_response(404)
        self.end_headers()


if __name__ == "__main__":
    print("Reading studio: http://127.0.0.1:18766 (LAN access enabled)", flush=True)
    threading.Thread(target=backfill_history, daemon=True).start()
    ReadingHTTPServer(("0.0.0.0", 18766), Handler).serve_forever()
