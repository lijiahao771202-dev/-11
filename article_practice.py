"""Article-linked exercise validation and independent, versioned dictation drafts."""
import json
import hashlib
import re
from html import unescape
from datetime import datetime
from zoneinfo import ZoneInfo


MODES = {"backtranslation", "dictation"}
WORD = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*")


class PracticeConflict(ValueError):
    pass


def words(text):
    return WORD.findall(text)


def normalized(text):
    return [word.casefold().replace("’", "'") for word in words(text)]


def permits(practice, mode):
    return mode in practice.get("modes", ["backtranslation"])


def validate_dictation_chunks(question):
    """Chunk translations are optional for legacy sets, but must align when supplied."""
    if "dictationChunks" not in question:
        return
    chunks = question["dictationChunks"]
    if not isinstance(chunks, list) or not chunks:
        raise ValueError("dictationChunks 须为非空分块数组")
    total, end = len(words(question["english"])), 0
    for chunk in chunks:
        if (not isinstance(chunk, dict) or type(chunk.get("start")) is not int
                or type(chunk.get("end")) is not int or chunk["start"] != end
                or not end < chunk["end"] <= total
                or not isinstance(chunk.get("chinese"), str) or not chunk["chinese"].strip()
                or len(chunk["chinese"]) > 300):
            raise ValueError("dictationChunks 须按词格顺序连续覆盖，中文不能为空")
        end = chunk["end"]
    if end != total:
        raise ValueError("dictationChunks 须覆盖完整练习句的词格")


def validate_dictation_phonetics(question):
    """Optional, sourced surface-form pronunciations override dictionary gaps."""
    if "dictationPhonetics" not in question:
        return
    entries, expected = question["dictationPhonetics"], words(question["english"])
    if not isinstance(entries, list) or len(entries) > len(expected):
        raise ValueError("dictationPhonetics 须为不超过词格数的音标数组")
    seen = set()
    for entry in entries:
        if (not isinstance(entry, dict) or type(entry.get("index")) is not int
                or not 0 <= entry["index"] < len(expected) or entry["index"] in seen
                or entry.get("word") != expected[entry["index"]]
                or any(not isinstance(entry.get(key), str) or not entry[key].strip()
                       or len(entry[key]) > limit for key, limit in (("ipa", 160), ("source", 1000)))):
            raise ValueError("dictationPhonetics 须逐词匹配 index、word，并填写真实 ipa 和 source")
        seen.add(entry["index"])


def validate_link(practice, root):
    """Legacy sets remain valid; new linked sets must be traceable and deliberate."""
    if "articleId" not in practice:
        if "modes" in practice:
            raise ValueError("modes 仅用于按文章准备的练习，须填写 articleId")
        return
    article_id = practice["articleId"]
    if not isinstance(article_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", article_id):
        raise ValueError("articleId 无效")
    modes = practice.get("modes")
    if not isinstance(modes, list) or not modes or any(not isinstance(mode, str) or mode not in MODES for mode in modes) or len(set(modes)) != len(modes):
        raise ValueError("modes 须明确选择 backtranslation、dictation 或两者")
    if practice.get("source", {}).get("kind") != "article-adaptation":
        raise ValueError("文章练习的 source.kind 须为 article-adaptation，不得冒充真题原句")
    for key in ("learnerRationale", "requestedAt"):
        if not isinstance(practice.get(key), str) or not practice[key].strip():
            raise ValueError("文章练习须记录 " + key)
    try:
        if datetime.fromisoformat(practice["requestedAt"]).tzinfo is None:
            raise ValueError()
    except ValueError as exc:
        raise ValueError("requestedAt 须为带时区的实际用户请求时间") from exc
    if not isinstance(practice.get("authorship"), dict) or not practice["authorship"].get("assistant"):
        raise ValueError("文章练习须记录真实 authorship.assistant")
    article = None
    paths = (root / "readings" / (article_id + ".json"),
             root / "reading_history" / (hashlib.sha256(article_id.encode("utf-8")).hexdigest() + ".json"),
             root / "reading_history" / (article_id + ".json"))
    for path in paths:
        if path.exists():
            article = json.loads(path.read_text(encoding="utf-8"))
            # Historical snapshots may wrap the original session.
            article = article.get("session", article)
            break
    if not article or article.get("id") != article_id:
        raise ValueError("找不到 articleId 对应的已保存文章，请先入库原文章")
    sentences = {s["sid"]: s.get("text") or unescape(re.sub(r"<[^>]*>", "", s.get("html", "")))
                 for p in article.get("paragraphs", []) for s in p.get("sentences", [])}
    for question in practice["questions"]:
        source = question.get("source", {})
        if source.get("sid") not in sentences or source.get("originalEnglish") != sentences[source["sid"]]:
            raise ValueError("练习须记录可核对的 source.sid 和逐字一致的 originalEnglish")
        for key in ("learningFocus", "adaptationReason"):
            if not isinstance(question.get(key), str) or not question[key].strip():
                raise ValueError("每句须填写 " + key)
        if not 1 <= len(words(question["english"])) <= 120:
            raise ValueError("练习句须为 1–120 个英文词，过长请拆分")
        validate_dictation_chunks(question)
        validate_dictation_phonetics(question)


def load_progress(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"practices": {}}
    if not isinstance(data, dict) or not isinstance(data.get("practices"), dict):
        raise ValueError("听写记录格式无效，请保留文件后检查")
    return data


def state_for(data, practice_id, question_id):
    states = data["practices"].get(practice_id, {})
    state = states.get(question_id, {}) if isinstance(states, dict) else None
    if not isinstance(state, dict):
        raise ValueError("听写记录格式无效")
    return state


def revise_dictation(data, practice, payload, check=False):
    if not permits(practice, "dictation"):
        raise ValueError("这组材料未准备听写，请先按需准备")
    question = next((q for q in practice["questions"] if q["id"] == payload.get("questionId")), None)
    if not question:
        raise ValueError("找不到该听写句")
    old = state_for(data, practice["id"], question["id"])
    if type(payload.get("revision")) is not int or payload["revision"] != old.get("revision", 0):
        raise PracticeConflict("此题已在其他页面更新。本机草稿已保留，请先重新读取或复制草稿。")
    allowed = {"practiceId", "questionId", "revision"} | (set() if check else {
        "words", "showChinese", "revealed", "ghostEnabled", "ghostDelay", "wordHintCount",
        "hintLetters", "ghostShown", "ghostAccepted", "wordHints", "resetAttempt"})
    if set(payload) - allowed:
        raise ValueError("听写进度字段无效")
    state = {**old}
    # Legacy drafts may already have a reference open without the newer usage flags.
    if state.get("revealed"):
        state["answerViewed"] = True
    if state.get("showChinese"):
        state["chineseViewed"] = True
    expected = words(question["english"])
    if "resetAttempt" in payload:
        if payload["resetAttempt"] is not True:
            raise ValueError("重新填写状态无效")
        state.update(words=[""] * len(expected), revealed=False, answerViewed=False,
                     chineseViewed=bool(state.get("showChinese")), hintLetters=[0] * len(expected),
                     ghostShown=[], ghostAccepted=[], wordHints=[])
        state.pop("feedback", None)
    if "words" in payload:
        typed = payload["words"]
        if (not isinstance(typed, list) or len(typed) != len(expected)
                or any(not isinstance(word, str) or len(word) > 100 or "\x00" in word for word in typed)):
            raise ValueError("听写词格数据无效")
        if typed != state.get("words"):
            state.pop("feedback", None)
        state["words"] = typed
    for key in ("showChinese", "revealed", "ghostEnabled"):
        if key in payload:
            if type(payload[key]) is not bool:
                raise ValueError("听写显示选项无效")
            state[key] = payload[key]
    for key, choices in (("ghostDelay", (0, 1500, 3000, 5000)), ("wordHintCount", (1, 2, 3))):
        if key in payload:
            if type(payload[key]) is not int or payload[key] not in choices:
                raise ValueError("听写提示设置无效")
            state[key] = payload[key]
    if "hintLetters" in payload:
        letters = payload["hintLetters"]
        previous = state.get("hintLetters", [0] * len(expected))
        if (not isinstance(letters, list) or len(letters) != len(expected)
                or any(type(count) is not int or not previous[i] <= count <= len(expected[i])
                       for i, count in enumerate(letters))):
            raise ValueError("字母提示数据无效")
        state["hintLetters"] = letters[:]
    for key in ("ghostShown", "ghostAccepted", "wordHints"):
        if key in payload:
            indices = payload[key]
            if (not isinstance(indices, list) or len(indices) > len(expected)
                    or any(type(i) is not int or not 0 <= i < len(expected) for i in indices)):
                raise ValueError("词格提示数据无效")
            state[key] = sorted(set(state.get(key, [])) | set(indices))
    if not set(state.get("ghostAccepted", [])).issubset(state.get("ghostShown", [])):
        raise ValueError("尚未显示的补全不能标记为已接受")
    # Hide/show toggles cannot erase assistance already used in this attempt.
    if state.get("revealed"):
        state["answerViewed"] = True
    if state.get("showChinese"):
        state["chineseViewed"] = True
    now = datetime.now(ZoneInfo("Asia/Shanghai")).isoformat()
    if check:
        typed = state.get("words", [""] * len(expected))
        correct = [normalized(a) == normalized(b) for a, b in zip(typed, expected)]
        assistance = {"hintLetters": state.get("hintLetters", [0] * len(expected)),
                      "ghostShown": state.get("ghostShown", []), "ghostAccepted": state.get("ghostAccepted", []),
                      "wordHints": state.get("wordHints", []),
                      "answerViewed": bool(state.get("answerViewed")),
                      "chineseViewed": bool(state.get("chineseViewed"))}
        assisted = any(assistance["hintLetters"]) or any(assistance[key] for key in
                   ("ghostShown", "ghostAccepted", "wordHints", "answerViewed", "chineseViewed"))
        feedback = {"checkedAt": now, "words": typed[:], "correct": correct,
                    "correctCount": sum(correct), "wordCount": len(expected),
                    "assisted": bool(assisted), "assistance": assistance}
        state["feedback"] = feedback
        state["checkHistory"] = [*state.get("checkHistory", []), feedback]
    state.update(revision=old.get("revision", 0) + 1, updatedAt=now)
    data["practices"].setdefault(practice["id"], {})[question["id"]] = state
    return state
