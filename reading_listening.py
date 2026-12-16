"""Cached AI narration with real word timings and separate listening progress."""

import asyncio
import hashlib
import html
import json
import re
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".listening_audio"
STATE_FILE = ROOT / "listening_state.json"
VOICE = "en-US-JennyNeural"
VOICES = {
    "en-US-JennyNeural": "Jenny · 美音女声",
    "en-US-AvaNeural": "Ava · 美音女声",
    "en-US-AvaMultilingualNeural": "Ava 多语言 · 美音女声",
    "en-US-AriaNeural": "Aria · 美音女声",
    "en-US-EmmaNeural": "Emma · 美音女声",
    "en-US-EmmaMultilingualNeural": "Emma 多语言 · 美音女声",
    "en-US-MichelleNeural": "Michelle · 美音女声",
    "en-US-AnaNeural": "Ana · 美音女声",
    "en-US-AndrewNeural": "Andrew · 美音男声",
    "en-US-AndrewMultilingualNeural": "Andrew 多语言 · 美音男声",
    "en-US-BrianNeural": "Brian · 美音男声",
    "en-US-BrianMultilingualNeural": "Brian 多语言 · 美音男声",
    "en-US-ChristopherNeural": "Christopher · 美音男声",
    "en-US-EricNeural": "Eric · 美音男声",
    "en-US-GuyNeural": "Guy · 美音男声",
    "en-US-RogerNeural": "Roger · 美音男声",
    "en-US-SteffanNeural": "Steffan · 美音男声",
    "en-GB-SoniaNeural": "Sonia · 英音女声",
    "en-GB-LibbyNeural": "Libby · 英音女声",
    "en-GB-MaisieNeural": "Maisie · 英音女声",
    "en-GB-RyanNeural": "Ryan · 英音男声",
    "en-GB-ThomasNeural": "Thomas · 英音男声",
    "en-AU-NatashaNeural": "Natasha · 澳音女声",
    "en-AU-WilliamMultilingualNeural": "William 多语言 · 澳音男声",
}
PREVIEW_TEXT = "It is a beautiful day to learn something new."
_locks = {}
_lock = threading.Lock()


def validate_voice(voice):
    if not isinstance(voice, str) or voice not in VOICES:
        raise ValueError("发音人无效")
    return voice


def original_audio_manifest(session, paragraph):
    """Use the publisher's recording as-is; no invented text timings or TTS fallback."""
    recording = session.get("originalAudio")
    if recording is None:
        return None
    if not isinstance(recording, dict) or recording.get("paragraph") != paragraph.get("label"):
        raise ValueError("原站录音须对应指定的完整对话段落")
    url = recording.get("url", "")
    parsed = urlsplit(url) if isinstance(url, str) else None
    if not parsed or parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("原站录音需要有效的 HTTPS 音频地址")
    if recording.get("mediaType", "audio") not in {"audio", "video"}:
        raise ValueError("原站媒体类型只能是 audio 或 video")
    if recording.get("poster"):
        poster = urlsplit(recording["poster"])
        if poster.scheme != "https" or not poster.hostname or poster.username or poster.password:
            raise ValueError("视频封面需要有效的 HTTPS 图片地址")
    return {"key": hashlib.sha256(url.encode()).hexdigest(), "kind": "original-recording",
            "audioUrl": url, "voice": None, "words": [], "sentences": [],
            "publisher": recording.get("publisher", "原站"),
            "sourceUrl": session.get("source", {}).get("url", "")}


def plain_text(text):
    return html.unescape(re.sub(r"<[^>]+>", "", text))


def paragraph_text(paragraph):
    sentences, cursor = [], 0
    for sentence in paragraph["sentences"]:
        text = plain_text(sentence["html"])
        sentences.append({"sid": sentence["sid"], "charStart": cursor,
                          "charEnd": cursor + len(text), "text": text})
        cursor += len(text) + 1
    return " ".join(s["text"] for s in sentences), sentences


def audio_key(paragraph, voice=VOICE):
    validate_voice(voice)
    text, sentences = paragraph_text(paragraph)
    payload = json.dumps(["word-timing-v1", voice, text,
                          [s["sid"] for s in sentences]], ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def ensure_audio(paragraph, voice=VOICE):
    key = audio_key(paragraph, voice)
    CACHE.mkdir(exist_ok=True)
    manifest = CACHE / f"{key}.json"
    with _lock:
        key_lock = _locks.setdefault(key, threading.Lock())
    with key_lock:
        if not manifest.exists() or not (CACHE / f"{key}.mp3").exists():
            python = ROOT / ".venv-listening/bin/python"
            result = subprocess.run(
                [str(python if python.exists() else sys.executable), __file__, "--generate"],
                input=json.dumps({"paragraph": paragraph, "voice": voice}, ensure_ascii=False), text=True,
                capture_output=True, timeout=55,
            )
            if result.returncode:
                raise RuntimeError("AI 朗读暂时无法生成，请检查网络后重试。")
        return json.loads(manifest.read_text(encoding="utf-8"))


async def generate(paragraph, voice=VOICE):
    import edge_tts

    key = audio_key(paragraph, voice)
    text, sentences = paragraph_text(paragraph)
    normalized = text.replace("’", "'").lower()
    words, cursor = [], 0
    CACHE.mkdir(exist_ok=True)
    audio_temp = CACHE / f"{key}.mp3.tmp"
    try:
        communicator = edge_tts.Communicate(
            text, voice, boundary="WordBoundary", connect_timeout=10,
            receive_timeout=18, max_retries=1,
        )
        with audio_temp.open("wb") as audio:
            async for chunk in communicator.stream():
                if chunk["type"] == "audio":
                    audio.write(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    token = html.unescape(chunk["text"]).replace("’", "'").lower()
                    start = normalized.find(token, cursor)
                    if start < 0:
                        raise ValueError("Cannot align narration to original text")
                    end = start + len(token)
                    sentence = next(s for s in sentences if s["charStart"] <= start < s["charEnd"])
                    words.append({"charStart": start, "charEnd": end, "sid": sentence["sid"],
                                  "start": chunk["offset"] / 10_000_000,
                                  "end": (chunk["offset"] + chunk["duration"]) / 10_000_000})
                    cursor = end
        if not words or audio_temp.stat().st_size < 1000:
            raise ValueError("No narrated audio or word timings")
        for sentence in sentences:
            matches = [w for w in words if w["sid"] == sentence["sid"]]
            sentence["start"] = matches[0]["start"]
            sentence["end"] = matches[-1]["end"]
            sentence.pop("text")
        result = {"key": key, "audioUrl": f"/audio/{key}.mp3", "voice": voice,
                  "kind": "ai-narration", "words": words, "sentences": sentences}
        audio_temp.replace(CACHE / f"{key}.mp3")
        manifest_temp = CACHE / f"{key}.json.tmp"
        manifest_temp.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        manifest_temp.replace(CACHE / f"{key}.json")
    finally:
        audio_temp.unlink(missing_ok=True)


def ensure_utterance(text, voice, *, timeout=55):
    validate_voice(voice)
    payload = json.dumps(["short-utterance-v1", voice, text], ensure_ascii=False)
    key = hashlib.sha256(payload.encode()).hexdigest()
    CACHE.mkdir(exist_ok=True)
    audio = CACHE / f"{key}.mp3"
    with _lock:
        key_lock = _locks.setdefault(key, threading.Lock())
    deadline = time.monotonic() + timeout
    if not key_lock.acquire(timeout=timeout):
        raise RuntimeError("发音仍在生成，请稍后重试。")
    try:
        if not audio.exists():
            python = ROOT / ".venv-listening/bin/python"
            result = subprocess.run(
                [str(python if python.exists() else sys.executable), __file__, "--generate-utterance"],
                input=json.dumps({"text": text, "voice": voice, "key": key}, ensure_ascii=False),
                text=True, capture_output=True, timeout=max(0.1, deadline - time.monotonic()),
            )
            if result.returncode or not audio.exists():
                raise RuntimeError("发音暂不可用，请检查网络后重试。")
        return audio
    finally:
        key_lock.release()


def ensure_pronunciation(word, voice=VOICE):
    if not isinstance(word, str) or len(word) > 80 or not re.fullmatch(r"[A-Za-z]+(?:[-'’][A-Za-z]+)*", word):
        raise ValueError("请输入一个英文单词")
    return ensure_utterance(word, voice)


async def generate_utterance(text, voice, key):
    import edge_tts

    validate_voice(voice)
    temp = CACHE / f"{key}.mp3.tmp"
    try:
        communicator = edge_tts.Communicate(text, voice, connect_timeout=10, receive_timeout=18, max_retries=1)
        await communicator.save(str(temp))
        if temp.stat().st_size < 1000:
            raise ValueError("No narrated audio")
        temp.replace(CACHE / f"{key}.mp3")
    finally:
        temp.unlink(missing_ok=True)


def read_state(session_id):
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8")).get("sessions", {}).get(session_id, {})
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def save_state(session_id, state, paragraphs):
    """Validate and save practice state without modifying exam answers or scores."""
    if not isinstance(state, dict):
        raise ValueError("听力进度格式无效")
    sids_by_label = {p["label"]: {s["sid"] for s in p["sentences"]} for p in paragraphs}
    labels = sids_by_label.keys()
    sids = set().union(*sids_by_label.values())
    clean = {"version": 1}
    clean["voice"] = validate_voice(state.get("voice", VOICE))
    updated = state.get("updatedAt", 0)
    clean["updatedAt"] = updated if type(updated) in (int, float) and 0 <= updated < 10**15 else 0
    speed = state.get("speed", 1)
    if type(speed) not in (int, float) or speed not in (0.6, 0.75, 0.8, 1, 1.2, 1.25, 1.5):
        raise ValueError("语速无效")
    clean["speed"] = speed
    clean["highlight"] = state.get("highlight") if state.get("highlight") in ("word", "sentence", "off") else "word"
    clean["pencilColor"] = state.get("pencilColor") if state.get("pencilColor") in ("important", "difficult", "question") else "important"
    clean["inkColor"] = state.get("inkColor") if state.get("inkColor") in ("ink", "important", "difficult", "question") else "ink"
    clean["inkWidth"] = state.get("inkWidth") if state.get("inkWidth") in (1.5, 2.5, 4) else 2.5
    clean["inkVisible"] = state.get("inkVisible") is not False
    clean["clickSeek"] = state.get("clickSeek") is True
    clean["autoScroll"] = state.get("autoScroll") is True
    gap = state.get("gap", 3)
    clean["gap"] = gap if type(gap) in (int, float) and gap in (0, 2, 3, 5, 8) else 3
    clean["flow"] = state.get("flow") if state.get("flow") in ("paragraph", "punctuation", "pause", "gap", "repeat") else "paragraph"
    clean["favorites"] = [sid for sid in state.get("favorites", []) if sid in sids][:200]
    positions = state.get("positions", {})
    clean["positions"] = {p: max(0, min(float(t), 3600)) for p, t in positions.items()
                          if p in labels and type(t) in (int, float) and float("-inf") < t < float("inf")}
    position_words = state.get("positionWords", {})
    clean["positionWords"] = {p: n for p, n in position_words.items()
                              if p in labels and type(n) is int and 0 <= n <= 100000} if isinstance(position_words, dict) else {}
    position_voices = state.get("positionVoices", {})
    clean["positionVoices"] = {p: v for p, v in position_voices.items()
                               if p in labels and isinstance(v, str) and v in VOICES} if isinstance(position_voices, dict) else {}
    clean["activeParagraph"] = state.get("activeParagraph") if state.get("activeParagraph") in labels else ""
    drafts = state.get("cloze", {})
    clean["cloze"] = {}
    if isinstance(drafts, dict):
        for label, draft in drafts.items():
            if label not in labels or not isinstance(draft, dict):
                continue
            percentage, seed = draft.get("percentage", 30), draft.get("seed", 1)
            kind, scope, target_sid = draft.get("kind"), draft.get("scope"), draft.get("targetSid")
            responses = draft.get("responses", {})
            clean["cloze"][label] = {
                "percentage": percentage if type(percentage) is int and percentage in range(10, 101, 10) else 30,
                "seed": seed if type(seed) is int and 0 <= seed < 10**9 else 1,
                "kind": kind if kind in ("random", "focus", "phrase") else "random",
                "scope": scope if scope in ("paragraph", "sentence") else "paragraph",
                "targetSid": target_sid if isinstance(target_sid, str) and target_sid in sids_by_label[label] else "",
                "hoverAnswers": draft.get("hoverAnswers") is True,
                "responses": {str(k)[:30]: str(v)[:100] for k, v in responses.items()} if isinstance(responses, dict) else {},
            }
    try:
        all_states = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        all_states = {"sessions": {}}
    previous = all_states.setdefault("sessions", {}).get(session_id, {})
    if previous.get("updatedAt", 0) > clean["updatedAt"]:
        return previous
    all_states["sessions"][session_id] = clean
    temp = STATE_FILE.with_suffix(".json.tmp")
    temp.write_text(json.dumps(all_states, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(STATE_FILE)
    return clean


if __name__ == "__main__" and "--generate" in sys.argv:
    data = json.load(sys.stdin)
    asyncio.run(generate(data["paragraph"], data["voice"]))
elif __name__ == "__main__" and "--generate-utterance" in sys.argv:
    data = json.load(sys.stdin)
    asyncio.run(generate_utterance(data["text"], data["voice"], data["key"]))
