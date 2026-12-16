"""Load a supported exam source for display; keep source text in memory only."""

from copy import deepcopy
from hashlib import sha256
from html.parser import HTMLParser
import re
import threading
import time
from urllib.request import urlopen


SOURCE_URL = "https://eol.nju.edu.cn/cet4/papers/202406-2.html"
SOURCE_URL_202406_SET3 = "https://eol.nju.edu.cn/cet4/papers/202406-3.html"
SOURCE_URL_202406_LAZY_SET1 = "https://english-exam.lazynote.cn/cet4/sections/2024-06-1/part3-section-c-1/"
SOURCE_URL_202412_SET1 = "https://eol.nju.edu.cn/cet4/papers/202412-1.html"
SOURCE_CONFIG = {
    SOURCE_URL: {
        "paragraph_starts": {
            0: ("People with", "Willpower and", "The best way", "The art", "Because there"),
            1: ("Funding for science", "In a perfect world", "So what should"),
        },
        "answer_indexes": {0: (1, 0, 3, 2, 1), 1: (3, 1, 0, 2, 2)},
    },
    SOURCE_URL_202406_SET3: {
        "paragraph_starts": {
            0: ("It may sound surprising", "Richard Thompson Ford", "Ford's thesis is", "Ford’s thesis is", "Ford takes the reader", "But the greatest strength"),
            1: ("The art of persuasion means", "Employers place", "In order to learn", "Successful persuasion", "We persuade and get persuaded"),
        },
        "answer_indexes": {0: (2, 0, 3, 1, 3), 1: (0, 2, 2, 3, 1)},
        # The NJU page marks Q53 as C; an independent explanation and the
        # passage's subject/reference support A. Explain the discrepancy in UI.
        "answer_overrides": {1: {53: 0}},
    },
    SOURCE_URL_202406_LAZY_SET1: {
        "format": "lazynote",
        "paragraph_starts": {0: ()},
        "paragraph_count": {0: 6},
        "answer_indexes": {0: (2, 1, 3, 0, 3)},
    },
    SOURCE_URL_202412_SET1: {
        # The page flattens each passage; paragraph breaks were cross-checked
        # against the separate Passage One and Passage Two reference pages.
        "paragraph_sentence_counts": {0: (4, 3, 2, 3, 4), 1: (2, 5, 2, 1, 2, 4, 2, 2, 4)},
        "passage_hashes": {
            0: "7d7747305f2b49cab9c870635bdf98f6501d4e5dd5ebea09705a6c7b5327890d",
            1: "ad3fca2ad18af742fd9cede8aeff1b4683131fa223791e63da5e26158231b21b",
        },
        "answer_indexes": {0: (2, 0, 1, 2, 3), 1: (1, 3, 1, 3, 0)},
    },
}
_cache = {}
_loaded_at = {}
_lock = threading.Lock()


class Node:
    def __init__(self, tag="", attrs=()):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []

    def text(self):
        return "".join(c.text() if isinstance(c, Node) else c for c in self.children)

    def find_all(self, *, cls=None, element_id=None, attr=None):
        result = []
        for child in self.children:
            if isinstance(child, Node):
                if ((cls is not None and cls in child.attrs.get("class", "").split())
                        or (element_id is not None and child.attrs.get("id") == element_id)
                        or (attr is not None and attr in child.attrs)):
                    result.append(child)
                result.extend(child.find_all(cls=cls, element_id=element_id, attr=attr))
        return result


class SourceParser(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node()
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in self.VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def clean(text):
    text = re.sub(r"\s+", " ", text).strip()
    return re.sub(r"(?<=\w)-\s+(?=\w)", "-", text)


def split_quoted_sentences(text):
    start = 0
    for boundary in re.finditer(r'''[.!?]["'”’]*(?=\s+["'“‘]?[A-Z])''', text):
        end = boundary.end()
        if re.search(r"\b(?:[A-Z]\.){2,}$", text[start:end]):
            continue
        yield text[start:end].strip()
        start = end
    if text[start:].strip():
        yield text[start:].strip()


def verified_paragraphs(text, config, passage_index):
    if sha256(text.encode("utf-8")).hexdigest() != config["passage_hashes"][passage_index]:
        raise ValueError("真题原文已变更，需重新核对逐句解析")
    counts = config["paragraph_sentence_counts"][passage_index]
    sentences = list(split_quoted_sentences(text))
    if len(sentences) != sum(counts):
        raise ValueError("真题句界与已核验版本不符")
    paragraphs, start = [], 0
    for label, count in enumerate(counts, 1):
        paragraphs.append({"label": f"P{label}", "sentences": [
            {"sid": f"real-s{index + 1}", "html": sentences[index]} for index in range(start, start + count)
        ]})
        start += count
    return paragraphs


def parse_lazynote(parser, config, passage_index):
    paragraphs, questions = [], []
    sentence_index = 0
    for number in range(1, config["paragraph_count"][passage_index] + 1):
        node = parser.root.find_all(element_id=f"p-{number}")[0]
        parts = [child if isinstance(child, str) else child.text()
                 for child in node.children
                 if isinstance(child, str) or not {"exam-pno", "lt-zh"}.intersection(child.attrs.get("class", "").split())]
        text = clean("".join(parts))
        if not text:
            raise ValueError("真题段落为空")
        sentences = []
        for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", text):
            sentence_index += 1
            sentences.append({"sid": f"real-s{sentence_index}", "html": sentence})
        paragraphs.append({"label": f"P{number}", "sentences": sentences})
    if not 250 <= sum(len(s["html"].split()) for p in paragraphs for s in p["sentences"]) <= 650:
        raise ValueError("真题原文长度与已核验版本不符")
    for number in range(46 + passage_index * 5, 51 + passage_index * 5):
        node = parser.root.find_all(element_id=f"qp-{number}")[0]
        stem = clean(node.find_all(attr="data-pdh-stem")[0].text())
        options = [option.attrs["data-pdh-letter"] + ". " + clean(option.text())
                   for option in node.find_all(attr="data-pdh-letter")]
        answer_node = parser.root.find_all(element_id=f"q-{number}")[0]
        answer = clean(answer_node.find_all(cls="rp-row--answer")[0].text())
        match = re.search(r"【答案】\s*([ABCD])", answer)
        if not match or [option[:1] for option in options] != list("ABCD"):
            raise ValueError("真题题目或答案结构发生变化")
        questions.append({"number": number, "prompt": stem, "options": options,
                          "answerIndex": "ABCD".index(match.group(1))})
    return paragraphs, questions


def load_original(passage_index=0, source_url=SOURCE_URL):
    global _cache, _loaded_at
    config = SOURCE_CONFIG.get(source_url)
    if config is None or passage_index not in config["answer_indexes"]:
        raise ValueError("尚未配置该真题来源")
    cache_key = (source_url, passage_index)
    with _lock:
        if cache_key in _cache and time.monotonic() - _loaded_at[cache_key] < 3600:
            return _cache[cache_key]
        try:
            for attempt in range(3):
                try:
                    with urlopen(source_url, timeout=10) as response:
                        raw = response.read().decode("utf-8")
                    break
                except Exception:
                    if attempt == 2:
                        raise
            parser = SourceParser()
            parser.feed(raw)
            if config.get("format") == "lazynote":
                paragraphs, questions = parse_lazynote(parser, config, passage_index)
            else:
                section = parser.root.find_all(element_id="careful")[0]
                first = section.find_all(cls="careful-passage")[passage_index]
                text = clean(first.find_all(cls="passage")[0].text())
                if not 250 <= len(text.split()) <= 650:
                    raise ValueError("真题原文长度与已核验版本不符")
                if "paragraph_sentence_counts" in config:
                    paragraphs = verified_paragraphs(text, config, passage_index)
                else:
                    sentences = re.split(r"(?<=[.!?])\s+(?=[A-Z])", text)
                    paragraphs = []
                    starts = config["paragraph_starts"][passage_index]
                    for index, sentence in enumerate(sentences, 1):
                        if not paragraphs or sentence.startswith(starts):
                            paragraphs.append({"label": f"P{len(paragraphs)+1}", "sentences": []})
                        paragraphs[-1]["sentences"].append({"sid": f"real-s{index}", "html": sentence})
                questions = []
                for item in first.find_all(cls="q"):
                    number = int(item.attrs["data-no"])
                    options = []
                    for opt in item.find_all(cls="opt"):
                        options.append(opt.attrs["data-key"] + ". " + clean(opt.find_all(cls="otext")[0].text()))
                    questions.append({"number": number, "prompt": clean(item.find_all(cls="stem")[0].text()),
                                      "options": options, "answerIndex": "ABCD".index(item.attrs["data-ans"])})
            start_number = 46 + passage_index * 5
            if [q["number"] for q in questions] != list(range(start_number, start_number + 5)) or any(len(q["options"]) != 4 for q in questions):
                raise ValueError("真题题目结构发生变化")
            if [q["answerIndex"] for q in questions] != list(config["answer_indexes"][passage_index]):
                raise ValueError("来源答案与记录的版本不一致")
            overrides = config.get("answer_overrides", {}).get(passage_index, {})
            for question in questions:
                if question["number"] in overrides:
                    question["answerIndex"] = overrides[question["number"]]
            _cache[cache_key] = {"paragraphs": paragraphs, "questions": questions}
            _loaded_at[cache_key] = time.monotonic()
        except Exception:
            if cache_key not in _cache:
                raise
        return _cache[cache_key]


def hydrate_session(session):
    if session.get("sourceSnapshot") and session.get("paragraphs"):
        return materialize_analysis(session)
    source_url = session.get("source", {}).get("liveUrl")
    if source_url not in SOURCE_CONFIG:
        return session
    original = load_original(session.get("source", {}).get("passageIndex", 0), source_url)
    result = deepcopy(session)
    result["paragraphs"] = original["paragraphs"]
    sentence_by_id = {s["sid"]: s["html"] for p in original["paragraphs"] for s in p["sentences"]}
    for question, source in zip(result["questions"], original["questions"]):
        question.update(source)
        if "evidenceNeedle" in question:
            needle = question.pop("evidenceNeedle")
            question["evidenceSid"] = next((sid for sid, text in sentence_by_id.items() if needle and needle in text), "")
    return materialize_analysis(result, sentence_by_id)


def materialize_analysis(session, sentence_by_id=None):
    word_notes = [(sid, group, field, index) for sid, analysis in session.get("sentenceAnalysis", {}).items()
                  for group, field in (("readingSteps", "en"), ("grammar", "focus"))
                  for index, note in enumerate(analysis.get(group, [])) if "words" in note]
    if not word_notes:
        return session
    result = deepcopy(session)
    if sentence_by_id is None:
        sentence_by_id = {s["sid"]: s["html"] for p in session["paragraphs"] for s in p["sentences"]}
    tokens_by_id = {}
    for sid, group, field, index in word_notes:
        text = sentence_by_id[sid]
        if sid not in tokens_by_id:
            tokens_by_id[sid] = list(re.finditer(r"(?:[A-Za-z]\.){2,}|[A-Za-z0-9]+(?:[’'-][A-Za-z0-9]+)*%?", text))
        tokens = tokens_by_id[sid]
        note = result["sentenceAnalysis"][sid][group][index]
        start, stop = note.pop("words")
        if not 0 <= start < stop <= len(tokens):
            raise ValueError(f"{sid} 的解析词范围无效")
        note[field] = text[tokens[start].start():tokens[stop - 1].end()]
    return result
