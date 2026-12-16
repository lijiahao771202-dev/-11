"""Course catalogues and time-aware learning evidence for the shared reading studio."""

from collections import Counter
from datetime import datetime
import hashlib
import html
import json
import re
from zoneinfo import ZoneInfo


STUDY_TIMEZONE = ZoneInfo("Asia/Shanghai")


def catalogues(root):
    for path in sorted(root.glob("*/catalog.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        yield path.parent.name, data


MARK_LABELS = {
    "important": "重点", "difficult": "难句", "question": "疑问",
    "green": "绿色", "teal": "青色", "purple": "紫色", "orange": "橙色", "pink": "粉色",
}


def _plain_text(value):
    return html.unescape(re.sub(r"<[^>]+>", "", str(value or "")))


def _parse_ts(value):
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
            return datetime.fromisoformat(raw + "T00:00:00").replace(tzinfo=STUDY_TIMEZONE)
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}", raw):
            return datetime.fromisoformat(raw.replace(" ", "T") + ":00").replace(tzinfo=STUDY_TIMEZONE)
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}", raw):
            return datetime.fromisoformat(raw.replace(" ", "T")).replace(tzinfo=STUDY_TIMEZONE)
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            return parsed.replace(tzinfo=STUDY_TIMEZONE)
        return parsed.astimezone(STUDY_TIMEZONE)
    except ValueError:
        return None


def _load_json_dict(path):
    if not path or not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError, TypeError):
        return {}


def _article_loader(readings_dir=None, history_dir=None):
    cache = {}

    def load(session_id):
        if session_id in cache:
            return cache[session_id]
        loaded = None
        hashed = hashlib.sha256(session_id.encode("utf-8")).hexdigest() + ".json"
        candidates = []
        if history_dir:
            candidates.append(history_dir / hashed)
            candidates.append(history_dir / f"{session_id}.json")
        if readings_dir:
            candidates.append(readings_dir / f"{session_id}.json")
        for path in candidates:
            if path.exists():
                try:
                    candidate = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(candidate, dict) and candidate.get("paragraphs"):
                        loaded = candidate
                        break
                    if loaded is None and isinstance(candidate, dict):
                        loaded = candidate
                except (OSError, ValueError):
                    pass
        cache[session_id] = loaded
        return loaded

    return load


def _load_recent_marks(marks_sessions, article_ids, load_article, review_dt=None, limit=10):
    def quote_for(session_id, label, start, end):
        article = load_article(session_id)
        if not isinstance(article, dict):
            return ""
        for para in article.get("paragraphs", []):
            if para.get("label") == label:
                text = " ".join(_plain_text(s.get("html")) for s in para.get("sentences", []))
                return text[start:end].strip()
        return ""

    collected = []
    new_since_review = 0
    order = 0
    for session_id, marks in marks_sessions.items():
        if not isinstance(marks, list):
            continue
        in_course = session_id in article_ids
        for mark in marks:
            order += 1
            if not isinstance(mark, dict):
                continue
            color = mark.get("color", "")
            note = str(mark.get("note") or "").strip()
            if not in_course and not note and color not in {"difficult", "question"}:
                continue
            label = mark.get("label", "")
            start, end = mark.get("start"), mark.get("end")
            if type(start) is not int or type(end) is not int or end <= start:
                continue
            quote = quote_for(session_id, label, start, end)
            if not quote:
                continue
            created_at = mark.get("createdAt") if isinstance(mark.get("createdAt"), str) else None
            updated_at = mark.get("updatedAt") if isinstance(mark.get("updatedAt"), str) else created_at
            ts_dt = _parse_ts(updated_at or created_at)
            is_new = bool(ts_dt and review_dt and ts_dt > review_dt)
            if is_new:
                new_since_review += 1
            ts_key = ts_dt.isoformat() if ts_dt else ""
            priority = (
                1 if is_new else 0,
                1 if in_course else 0,
                1 if note else 0,
                1 if color in {"question", "difficult"} else 0,
                ts_key,
                order,
            )
            collected.append((priority, {
                "articleId": session_id,
                "inCourse": in_course,
                "label": label,
                "color": color,
                "colorLabel": MARK_LABELS.get(color, color or "笔记"),
                "quote": quote[:160],
                "note": note[:200],
                "createdAt": created_at,
                "updatedAt": updated_at,
                "isNewSinceReview": is_new,
            }))
    collected.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in collected[:limit]], new_since_review


def _load_completed_articles(library_articles, history_dir, article_ids, load_article,
                             marks_sessions, signals_sessions, review_dt=None, limit=12):
    """Collect completed articles prioritizing explicit `isRead: true` marks, plus answered-all articles."""
    entries = {}

    def ensure_entry(session_id, article=None):
        if session_id in entries:
            return entries[session_id]
        data = article if isinstance(article, dict) else load_article(session_id)
        title = (data.get("title") if isinstance(data, dict) else None) or session_id
        marks = marks_sessions.get(session_id, [])
        marks = marks if isinstance(marks, list) else []
        difficult_marks = sum(
            1 for m in marks
            if isinstance(m, dict) and (m.get("color") in {"difficult", "question"} or str(m.get("note") or "").strip())
        )
        sig = signals_sessions.get(session_id, {})
        sig = sig if isinstance(sig, dict) else {}
        analysis_opened = sig.get("analysisOpened", []) if isinstance(sig.get("analysisOpened"), list) else []
        lookup_words = sig.get("lookupWords", []) if isinstance(sig.get("lookupWords"), list) else []
        entry = {
            "articleId": session_id,
            "title": title,
            "inCourse": session_id in article_ids,
            "markedRead": False,
            "answeredAll": False,
            "readAt": None,
            "lastActivityAt": sig.get("lastActivityAt") if isinstance(sig.get("lastActivityAt"), str) else None,
            "markCount": len(marks),
            "difficultMarkCount": difficult_marks,
            "analysisOpenedCount": len(analysis_opened),
            "lookupCount": len(lookup_words),
            "hasSignals": bool(analysis_opened or lookup_words or marks or sig.get("lastActivityAt")),
            "hasFluencyTelemetry": bool(analysis_opened or lookup_words or sig.get("lastActivityAt") or marks),
        }
        entries[session_id] = entry
        return entry

    # 1. Primary source: explicitly marked as read in reading_library.json
    for session_id, personal in library_articles.items():
        if not isinstance(personal, dict) or personal.get("deletedAt"):
            continue
        if personal.get("isRead") is True:
            entry = ensure_entry(session_id)
            entry["markedRead"] = True
            if isinstance(personal.get("readAt"), str) and personal["readAt"]:
                entry["readAt"] = personal["readAt"]

    # 2. Secondary source: all-questions-answered articles in reading_history/
    if history_dir and history_dir.exists():
        for path in history_dir.glob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict) or not isinstance(data.get("id"), str):
                continue
            session_id = data["id"]
            personal = library_articles.get(session_id, {})
            if isinstance(personal, dict) and personal.get("deletedAt"):
                continue
            questions = data.get("questions", [])
            answers = data.get("answers", {})
            total = len(questions) if isinstance(questions, list) else 0
            answered = sum(1 for i in range(total) if str(i) in answers) if isinstance(answers, dict) else 0
            if total > 0 and answered == total:
                entry = ensure_entry(session_id, article=data)
                entry["answeredAll"] = True
                if not entry["readAt"] and isinstance(data.get("completedAt"), str) and data["completedAt"]:
                    entry["readAt"] = data["completedAt"]

    rows = []
    new_since_review = 0
    course_completed = 0
    for entry in entries.values():
        if entry["markedRead"] and entry["answeredAll"]:
            completed_by = "both"
        elif entry["markedRead"]:
            completed_by = "marked_read"
        else:
            completed_by = "answered"
        effective_ts = entry["readAt"] or entry["lastActivityAt"]
        ts_dt = _parse_ts(effective_ts)
        is_new = bool(ts_dt and review_dt and ts_dt > review_dt)
        if is_new:
            new_since_review += 1
        if entry["inCourse"]:
            course_completed += 1
        rows.append({
            "articleId": entry["articleId"],
            "title": entry["title"],
            "inCourse": entry["inCourse"],
            "completedBy": completed_by,
            "readAt": entry["readAt"],
            "isNewSinceReview": is_new,
            "markCount": entry["markCount"],
            "difficultMarkCount": entry["difficultMarkCount"],
            "analysisOpenedCount": entry["analysisOpenedCount"],
            "lookupCount": entry["lookupCount"],
            "_hasSignals": entry["hasSignals"],
            "_hasFluencyTelemetry": entry["hasFluencyTelemetry"],
            "_sortTs": ts_dt.isoformat() if ts_dt else "",
        })

    rows.sort(
        key=lambda r: (
            1 if r["isNewSinceReview"] else 0,
            1 if r["completedBy"] in ("marked_read", "both") else 0,
            1 if r["readAt"] else 0,
            r["_sortTs"],
            1 if r["inCourse"] else 0,
            r["articleId"],
        ),
        reverse=True,
    )
    public_rows = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows[:limit]]
    return public_rows, rows, course_completed, len(rows), new_since_review


def _summarize_fluency(completed_rows):
    """Estimate recent reading ease/friction only from completed articles with real telemetry."""
    eligible = [r for r in completed_rows if r.get("_hasFluencyTelemetry")][:3]
    if len(eligible) < 2:
        return {
            "articlesSampled": len(eligible),
            "avgDifficultMarks": None,
            "avgAnalysisOpened": None,
            "avgLookups": None,
            "signal": "insufficient",
            "summary": "阅读行为记录不足；查词、解析和划线仅供参考，不能单独判断阅读难度或知识掌握程度。",
        }
    n = len(eligible)
    avg_diff = round(sum(r["difficultMarkCount"] for r in eligible) / n, 1)
    avg_ana = round(sum(r["analysisOpenedCount"] for r in eligible) / n, 1)
    avg_look = round(sum(r["lookupCount"] for r in eligible) / n, 1)
    if avg_diff <= 1.0 and avg_ana <= 1.0 and avg_look <= 3.0:
        signal = "easy"
    elif avg_diff >= 3.5 or avg_ana >= 4.0 or avg_look >= 10.0:
        signal = "challenging"
    else:
        signal = "balanced"
    summary = (f"最近 {n} 篇已读的阅读记录：篇均难句或笔记 {avg_diff}、开解析 {avg_ana} 段、查词 {avg_look} 次。"
               "这些行为仅供参考，不能单独判断阅读难度或知识掌握程度。")
    return {
        "articlesSampled": n,
        "avgDifficultMarks": avg_diff,
        "avgAnalysisOpened": avg_ana,
        "avgLookups": avg_look,
        "signal": signal,
        "summary": summary,
    }


def assessment(profile_file, events_file, article_ids, marks_file=None, readings_dir=None,
               history_dir=None, library_file=None, signals_file=None, anki_fn=None):
    profile = profile_file.read_text(encoding="utf-8") if profile_file.exists() else ""

    def profile_value(label):
        line = re.search(rf"^- \*\*{label}\*\*[：:]\s*(.+)", profile, re.MULTILINE)
        return line[1].replace("**", "").replace("`", "").strip() if line else ""

    review = profile_value("最近评估")
    review_time_raw = profile_value("最近评估时间")
    dated = re.match(r"^(\d{4}-\d{2}-\d{2})\s*[—–-]\s*(.+)", review)
    last_reviewed_str = review_time_raw or (dated[1] if dated else None)
    review_dt = _parse_ts(last_reviewed_str) if last_reviewed_str else None

    first = {}
    activity = {}
    notes = []
    if events_file.exists():
        with events_file.open(encoding="utf-8") as log:
            for line in log:
                try:
                    event = json.loads(line)
                    data = event["data"]
                    article_id = data.get("sessionId")
                    if article_id not in article_ids:
                        continue
                    if event["path"] == "/event" and type(data.get("questionNumber")) is int:
                        key = (article_id, data["questionNumber"])
                        if key not in first:
                            first[key] = data
                            activity[article_id] = len(first)
                    elif event["path"] == "/note" and data.get("question"):
                        notes.append({"quote": data["quote"], "question": data["question"]})
                except (ValueError, TypeError, AttributeError, KeyError):
                    continue

    recent = set(sorted(activity, key=activity.get)[-3:])
    attempts = [data for (article_id, _), data in first.items() if article_id in recent]
    english = [data for data in attempts if data.get("assessment") != "application"]
    application = [data for data in attempts if data.get("assessment") == "application"]

    def independent(answer):
        return answer.get("ok") and not answer.get("guess") and not answer.get("hintsUsed")

    def summarize(answers):
        return {
            "total": len(answers),
            "correct": sum(bool(item.get("correct", item.get("ok"))) for item in answers),
            "independent": sum(bool(independent(item)) for item in answers),
            "withHints": sum(bool(item.get("hintsUsed")) for item in answers),
            "guessed": sum(bool(item.get("guess")) for item in answers),
        }

    load_article = _article_loader(readings_dir=readings_dir, history_dir=history_dir)
    marks_sessions = _load_json_dict(marks_file).get("sessions", {})
    if not isinstance(marks_sessions, dict):
        marks_sessions = {}
    library_articles = _load_json_dict(library_file).get("articles", {})
    if not isinstance(library_articles, dict):
        library_articles = {}
    signals_sessions = _load_json_dict(signals_file).get("sessions", {})
    if not isinstance(signals_sessions, dict):
        signals_sessions = {}

    recent_marks, new_marks_count = _load_recent_marks(
        marks_sessions, article_ids, load_article, review_dt=review_dt,
    )
    completed_public, completed_all, course_completed_count, total_completed_count, new_completed_count = _load_completed_articles(
        library_articles, history_dir, article_ids, load_article,
        marks_sessions, signals_sessions, review_dt=review_dt,
    )
    fluency = _summarize_fluency(completed_all)
    anki_vocab = anki_fn() if anki_fn else {"available": False, "words": [], "activeCount": 0, "graduatedCount": 0}
    new_anki_count = sum(
        1 for w in (anki_vocab.get("words") or [])
        if _parse_ts(w.get("createdAt")) and review_dt and _parse_ts(w.get("createdAt")) > review_dt
    )

    topics = Counter(data.get("cat") for data in english if not independent(data) and data.get("cat"))
    recurring = [topic for topic, count in topics.most_common(3) if count > 1]
    if fluency["signal"] == "easy":
        guidance = fluency["summary"]
    elif fluency["signal"] == "challenging":
        guidance = fluency["summary"]
    elif len(recent) < 2:
        if completed_public or recent_marks or anki_vocab.get("words"):
            guidance = "已读记录、划线笔记和 Anki 词汇可辅助了解学习情况；结合学习者反馈判断理解和后续需要。"
        else:
            guidance = "先积累几篇已读文章、划线笔记或 Anki 生词，再判断哪里适合调难或调简单。"
    elif recurring:
        guidance = "留意反复出现的阅读疑问，在讲解知识时按需提供帮助。"
    elif sum(not independent(item) for item in application) >= 2:
        guidance = "结合已有理解记录和学习者反馈，选择有助于讲清知识的案例。"
    elif len(recent) == 3 and len(attempts) >= 10 and all(independent(item) for item in attempts):
        guidance = "已有历史作答可供参考；后续内容以知识主题和学习者反馈为依据。"
    else:
        guidance = "继续按学科主题学习，结合阅读记录和学习者反馈提供语言辅助。"

    return {
        "baseline": profile_value("当前水位"),
        "reviewDate": last_reviewed_str,
        "reviewSummary": dated[2] if dated else review,
        "reviewFocus": profile_value("下次训练重点"),
        "reviewMeta": {
            "lastReviewedAt": last_reviewed_str,
            "needsProfileUpdate": bool(new_completed_count or new_marks_count or new_anki_count),
            "newCompletedSinceReview": new_completed_count,
            "newMarksSinceReview": new_marks_count,
            "newAnkiSinceReview": new_anki_count,
        },
        "lessonsObserved": len(recent),
        "courseCompletedCount": course_completed_count,
        "totalCompletedCount": total_completed_count,
        "completedArticles": completed_public,
        "fluency": fluency,
        "reading": summarize(english),
        "application": summarize(application),
        "recurringTopics": recurring,
        "recentQuestions": notes[-3:][::-1],
        "recentMarks": recent_marks,
        "ankiVocab": anki_vocab,
        "guidance": guidance,
    }
