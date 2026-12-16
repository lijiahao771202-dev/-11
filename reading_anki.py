"""Add reading vocabulary to the Mac's active Anki Desktop profile."""

import html
import json
import re
import threading
from base64 import b64encode
from contextlib import suppress
from http.client import HTTPConnection, HTTPException
from subprocess import SubprocessError

from reading_anki_card import BACK, CSS, FRONT, V3_BACK, V3_CSS
from reading_dictionary import PHRASE
from reading_listening import VOICE, ensure_utterance

BLOCK_FIELDS = ["PrimaryBlock", "RelatedBlocks", "RelationNote", "KnownAnchor", "MapId", "MapPreview"]


ANKI_PORT = 8765
DECK = "英语学习::阅读生词"
MODEL = "英语学习 · 阅读生词"
BASE_FIELDS = ["Word", "Meaning", "Example", "Source", "Phonetic"]
FIELDS = BASE_FIELDS + ["Audio", "ExampleMeaning", "NaturalExample", "PronunciationCue",
                       "Image", "ImageCaption", "ImageSource"] + BLOCK_FIELDS
CARD_NAME = "阅读生词"
PREVIOUS_FRONT = '<div class="word">{{Word}}</div>'
LEGACY_BACK = ('{{FrontSide}}<hr id="answer">'
               '{{#Phonetic}}<div class="phonetic">{{Phonetic}}</div>{{/Phonetic}}'
               '<div>{{Meaning}}</div><p class="example">{{Example}}</p>'
               '<div class="source">{{Source}}</div>')
PREVIOUS_BACK = ('{{FrontSide}}<hr id="answer">'
        '{{#Phonetic}}<div class="phonetic">{{Phonetic}}</div>{{/Phonetic}}'
        '{{#Audio}}<div>{{Audio}}</div>{{/Audio}}'
        '{{#PronunciationCue}}<div class="phonetic">{{PronunciationCue}}</div>{{/PronunciationCue}}'
        '<div>{{Meaning}}</div><div class="example" style="margin-top:1em">'
        '<div>{{Example}}</div>{{#ExampleMeaning}}<div>{{ExampleMeaning}}</div>{{/ExampleMeaning}}'
        '<div class="source">{{Source}}</div></div>'
        '{{#NaturalExample}}<div class="example" style="margin-top:.8em">'
        '<div class="source">另一个例句</div>{{NaturalExample}}</div>{{/NaturalExample}}')
PREVIOUS_CSS = (".card{font-family:sans-serif;font-size:20px;text-align:center;line-height:1.6;margin:24px}"
       ".word{font-size:1.6em;font-weight:650}.phonetic,.source{font-size:.8em;opacity:.75}"
       ".example{font-size:.9em}")
LOCK = threading.Lock()
CONNECT_HINT = "请在 Mac 打开 Anki 并启用 AnkiConnect（插件代码 2055492159），然后重试。"


class AnkiError(Exception):
    pass


class DuplicateWord(AnkiError):
    pass


def invoke(action, **params):
    # Direct loopback connection: no browser CORS changes or inherited HTTP proxy.
    connection = HTTPConnection("127.0.0.1", ANKI_PORT, timeout=3)
    try:
        body = json.dumps({"action": action, "version": 6, "params": params}).encode("utf-8")
        connection.request("POST", "/", body, {"Content-Type": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise AnkiError(CONNECT_HINT)
        result = json.loads(response.read(8 * 1024 * 1024))
    except (OSError, HTTPException, ValueError) as exc:
        raise AnkiError(CONNECT_HINT) from exc
    finally:
        connection.close()
    if not isinstance(result, dict) or not {"result", "error"} <= result.keys():
        raise AnkiError(CONNECT_HINT)
    if result["error"]:
        if action == "addNote" and str(result["error"]).startswith("cannot create note because it is a duplicate"):
            raise DuplicateWord()
        raise AnkiError("Anki 未能保存卡片，请确认已打开学习资料并且 AnkiConnect 没有要求额外授权。")
    return result["result"]


def normalize_term(text):
    term = " ".join(text.lower().replace("’", "'").split())
    if len(term) > 100 or not PHRASE.fullmatch(term):
        raise ValueError("请选择一个英文单词或不超过 10 个词的短语。")
    return term


def word_pattern(word):
    phrase = r"\s+".join(re.escape(part).replace("'", "['’]") for part in word.split())
    return re.compile(r"(?<![A-Za-z'’])" + phrase + r"(?![A-Za-z'’])", re.I)


def ensure_model():
    models = invoke("modelNames")
    if not isinstance(models, list):
        raise AnkiError(CONNECT_HINT)
    if MODEL not in models:
        invoke("createModel", modelName=MODEL, inOrderFields=FIELDS, isCloze=False, css=CSS,
               cardTemplates=[{"Name": CARD_NAME, "Front": FRONT, "Back": BACK}])
        return
    fields = invoke("modelFieldNames", modelName=MODEL)
    if not isinstance(fields, list) or not set(BASE_FIELDS) <= set(fields):
        raise AnkiError("Anki 的阅读生词笔记类型缺少原有字段，请检查字段名称。")
    for field in FIELDS:
        if field not in fields:
            invoke("modelFieldAdd", modelName=MODEL, fieldName=field)
    templates = invoke("modelTemplates", modelName=MODEL)
    existing = templates.get(CARD_NAME, {}) if isinstance(templates, dict) else {}
    legacy = existing.get("Front") == PREVIOUS_FRONT and existing.get("Back") in (LEGACY_BACK, PREVIOUS_BACK)
    v3 = existing.get("Front") == FRONT and existing.get("Back") == V3_BACK
    if not (legacy or v3):
        return
    styling = invoke("modelStyling", modelName=MODEL)
    existing_css = styling.get("css", "") if isinstance(styling, dict) else ""
    old_css = V3_CSS.strip() if v3 else PREVIOUS_CSS
    if existing_css.strip() not in {old_css, CSS.strip()}:
        return  # A user has supplied their own styling.
    changed_css = existing_css.strip() != CSS.strip()
    if changed_css:
        invoke("updateModelStyling", model={"name": MODEL, "css": CSS})
    try:
        invoke("updateModelTemplates", model={"name": MODEL, "templates": {CARD_NAME: {"Front": FRONT, "Back": BACK}}})
    except AnkiError:
        if changed_css:
            with suppress(AnkiError):
                invoke("updateModelStyling", model={"name": MODEL, "css": existing_css})
        raise


def store_audio(word, voice=VOICE, *, timeout=55):
    return _store_audio_file(ensure_utterance(normalize_term(word), voice, timeout=timeout))


def _store_audio_file(audio):
    content = audio.read_bytes()
    if len(content) < 1000:
        raise AnkiError("发音文件不可用，请重新生成。")
    filename = invoke("storeMediaFile", filename=f"reading-vocab-{audio.name}",
                      data=b64encode(content).decode("ascii"))
    if not isinstance(filename, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+\.mp3", filename):
        raise AnkiError("Anki 没有确认保存发音。")
    return f"[sound:{filename}]"


def add_word(word, sentence, source, entry, *, example_meaning="", voice=VOICE):

    meaning = (entry.get("translation") or "").strip()
    base = entry.get("lemma") or {}
    if base.get("word"):
        meaning = "\n".join(part for part in (
            meaning, f"原形：{base['word']}", (base.get("translation") or "").strip()
        ) if part)
    phonetic = (entry.get("phonetic") or "").strip(" /\n")
    words = word_pattern(word)
    example, offset = [], 0
    for match in words.finditer(sentence):
        example.extend((html.escape(sentence[offset:match.start()]), f"<b>{html.escape(match[0])}</b>"))
        offset = match.end()
    example.append(html.escape(sentence[offset:]))
    fields = dict(zip(BASE_FIELDS, (
        html.escape(word), html.escape(meaning or "待补释义").replace("\n", "<br>"),
        "".join(example), html.escape(source), html.escape(f"/{phonetic}/" if phonetic else ""),
    )))
    fields["ExampleMeaning"] = html.escape(example_meaning).replace("\n", "<br>")
    # Avoid two devices racing to create the same note type on first use.
    with LOCK:
        ensure_model()
        invoke("createDeck", deck=DECK)
        try:
            note_id = invoke("addNote", note={"deckName": DECK, "modelName": MODEL, "fields": fields,
                                               "options": {"allowDuplicate": False}, "tags": ["阅读生词"]})
        except DuplicateWord:
            return {"status": "duplicate", "deck": DECK}
        if type(note_id) is not int or note_id <= 0:
            raise AnkiError("Anki 没有确认保存卡片，请稍后重试。")
    audio_added = False
    try:
        # Existing lookup audio is reused. A slow synthesis must not block study for long.
        audio_path = ensure_utterance(word, voice, timeout=8)
        with LOCK:
            current = invoke("notesInfo", notes=[note_id])
            if (isinstance(current, list) and len(current) == 1 and isinstance(current[0], dict) and
                    current[0].get("modelName") == MODEL and
                    all(current[0].get("fields", {}).get(field, {}).get("value") == fields[field]
                        for field in ("Word", "Source", "Example")) and
                    not current[0].get("fields", {}).get("Audio", {}).get("value")):
                audio = _store_audio_file(audio_path)
                invoke("updateNoteFields", note={"id": note_id, "fields": {"Audio": audio}})
                audio_added = True
    except (AnkiError, OSError, RuntimeError, SubprocessError, ValueError):
        # Text is already saved; the review tool can retry audio separately.
        pass
    return {"status": "added", "deck": DECK, "audioAdded": audio_added}
