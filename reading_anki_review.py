"""Inspect and revise saved reading vocabulary without replacing existing Anki cards."""

import argparse
import base64
import binascii
from datetime import datetime
import html
import json
import re
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

import reading_anki as anki
from reading_listening import VOICE, VOICES


STUDY_TIMEZONE = ZoneInfo("Asia/Shanghai")
ANKI_GRADUATE_INTERVAL_DAYS = 14


EDITABLE = {"Meaning": 1000, "Phonetic": 160, "NaturalExample": 500,
            "ExampleMeaning": 500, "PronunciationCue": 300}
PRESERVED = ("Word", "Example", "Source")
MAX_NOTES = 50
SOUND = re.compile(r"\[sound:([A-Za-z0-9_.-]+\.mp3)\]")


def fetch_notes(ids):
    """Return only notes of this project model whose cards belong to its exact deck."""
    selected = []
    for offset in range(0, len(ids), 10):
        batch = ids[offset:offset + 10]
        result = anki.invoke("notesInfo", notes=batch)
        if not isinstance(result, list):
            raise ValueError("Anki 未返回可识别的卡片信息。")
        notes = [note for note in result if note and note.get("noteId") in batch
                 and note.get("modelName") == anki.MODEL and note.get("cards")]
        cards = [card for note in notes for card in note["cards"]]
        decks = anki.invoke("getDecks", cards=cards) if cards else {}
        if not isinstance(decks, dict):
            raise ValueError("Anki 未返回可识别的牌组信息。")
        allowed = set(decks.get(anki.DECK, []))
        by_id = {note["noteId"]: note for note in notes if set(note["cards"]) <= allowed}
        for note_id in batch:
            if note_id in by_id:
                note = by_id[note_id]
                selected.append({"noteId": note_id, "deck": anki.DECK, "model": anki.MODEL,
                                 "cards": sorted(note["cards"]), "tags": note.get("tags", []),
                                 "fields": {k: v["value"] for k, v in note["fields"].items()}})
    return selected


def require_notes(ids):
    notes = fetch_notes(ids)
    if len(notes) != len(ids):
        missing = set(ids) - {note["noteId"] for note in notes}
        raise ValueError("找不到属于本项目阅读生词牌组和笔记类型的笔记：" + ", ".join(map(str, sorted(missing))))
    return notes


def recent(limit):
    # Anki also matches subdecks in deck searches. fetch_notes checks the actual card decks.
    query = f'deck:"{anki.DECK}" note:"{anki.MODEL}"'
    ids = anki.invoke("findNotes", query=query)
    if not isinstance(ids, list) or any(type(note_id) is not int for note_id in ids):
        raise ValueError("Anki 未返回可识别的笔记编号。")
    return fetch_notes(sorted(set(ids), reverse=True)[:limit])


def recent_reading_vocab(limit=12):
    """Best-effort summary of active & struggling Anki reading cards, auto-filtering mastered words."""
    try:
        notes = recent(60)
        card_ids = [note["cards"][0] for note in notes if note.get("cards")]
        cards_info = anki.invoke("cardsInfo", cards=card_ids) if card_ids else []
        by_card = {
            card["cardId"]: card
            for card in (cards_info if isinstance(cards_info, list) else [])
            if isinstance(card, dict) and card.get("cardId")
        }
        active = []
        graduated_count = 0
        for note in notes:
            fields = note.get("fields") or {}
            word = re.sub(r"<[^>]+>", "", fields.get("Word", "")).strip()
            if not word:
                continue
            meaning = " ".join(re.sub(r"<[^>]+>", " ", fields.get("Meaning", "")).split())
            source = re.sub(r"<[^>]+>", "", fields.get("Source", "")).strip()
            card = by_card.get(note["cards"][0], {}) if note.get("cards") else {}
            lapses = int(card.get("lapses") or 0)
            interval = int(card.get("interval") or 0)
            reps = int(card.get("reps") or 0)
            if interval >= ANKI_GRADUATE_INTERVAL_DAYS and lapses == 0:
                graduated_count += 1
                continue
            note_id = int(note["noteId"])
            created_at = None
            if 1_000_000_000_000 <= note_id <= 9_999_999_999_999:
                created_at = datetime.fromtimestamp(note_id / 1000.0, STUDY_TIMEZONE).isoformat(timespec="seconds")
            active.append({
                "word": word,
                "meaning": meaning[:80],
                "source": source[:80],
                "lapses": lapses,
                "interval": interval,
                "reps": reps,
                "noteId": note_id,
                "createdAt": created_at,
            })
        active.sort(key=lambda item: (-(1 if item["lapses"] > 0 else 0), -item["lapses"], -item["noteId"]))
        return {
            "available": True,
            "words": active[:limit],
            "activeCount": len(active),
            "graduatedCount": graduated_count,
        }
    except (anki.AnkiError, ValueError, TypeError, KeyError, OSError):
        return {"available": False, "words": [], "activeCount": 0, "graduatedCount": 0}


def manifest(path):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"修订文件中字段重复：{key}")
            result[key] = value
        return result

    with path.open(encoding="utf-8") as f:
        raw = f.read(12_001)
    if len(raw) > 12_000:
        raise ValueError("修订文件过长。请一次修订一张卡。")
    data = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(data, dict):
        raise ValueError("修订文件应为字段名对应纯文本的 JSON 对象。")
    patch = {}
    for name, value in data.items():
        if name not in EDITABLE:
            raise ValueError(f"不可修订字段：{name}。可修订：{', '.join(EDITABLE)}。")
        if not isinstance(value, str) or len(value) > EDITABLE[name] or "\x00" in value:
            raise ValueError(f"{name} 应为最多 {EDITABLE[name]} 字的纯文本。")
        value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
        if name == "Meaning" and not value:
            raise ValueError("释义 Meaning 不应为空。")
        if "[sound:" in value.lower():
            raise ValueError("请用 --audio 更新音频，文本字段不能指定音频文件。")
        patch[name] = html.escape(value).replace("\n", "<br>")
    return patch


def retrieve_audio(reference):
    match = SOUND.fullmatch(reference)
    if not match:
        raise ValueError("此卡没有可检查的单条 MP3 发音。")
    filename = match[1]
    encoded = anki.invoke("retrieveMediaFile", filename=filename)
    if not isinstance(encoded, str) or not encoded:
        raise ValueError("Anki 卡片引用了发音文件，但没有读回该文件。")
    try:
        audio = base64.b64decode(encoded, validate=True)
    except binascii.Error as exc:
        raise ValueError("Anki 读回的音频文件格式无效。") from exc
    if len(audio) < 1000 or not (audio.startswith(b"ID3") or audio[0] == 255 and audio[1] & 224 == 224):
        raise ValueError("Anki 读回的音频不是有效的 MP3 数据。")
    return filename, audio


def revise(note_id, changes, voice, apply):
    before = require_notes([note_id])[0]
    fields = before["fields"]
    updates = {k: v for k, v in changes.items() if fields.get(k, "") != v}
    if not updates and not voice:
        return {"status": "unchanged", "noteId": note_id}
    result = {"status": "preview", "noteId": note_id, "word": fields["Word"],
              "changes": {k: {"before": fields.get(k, ""), "after": v} for k, v in updates.items()}}
    if voice:
        result["audio"] = {"voice": voice, "before": fields.get("Audio", "")}
    if not apply:
        return result

    anki.ensure_model()
    if voice:
        reference = anki.store_audio(html.unescape(fields["Word"]), voice)
        filename, audio = retrieve_audio(reference)
        updates["Audio"] = reference
        result["audio"].update({"file": filename, "bytes": len(audio)})

    # The note may have been edited or moved while audio was generated. Ignore newly added empty fields.
    latest = require_notes([note_id])[0]
    changed = any(latest["fields"].get(k, "") != fields.get(k, "") for k in (*PRESERVED, *updates))
    if latest["cards"] != before["cards"] or changed:
        raise ValueError("笔记已被修改；请重新读取后再修订。")
    if updates.keys() - latest["fields"].keys():
        raise ValueError("此笔记类型缺少需要修订的字段。")
    anki.invoke("updateNoteFields", note={"id": note_id, "fields": updates})
    after = require_notes([note_id])[0]
    expected = {**{k: fields[k] for k in PRESERVED}, **updates}
    if after["cards"] != before["cards"] or any(after["fields"].get(k) != v for k, v in expected.items()):
        raise ValueError("Anki 更新后读回内容不一致；请先重查这张卡。")
    result["status"] = "verified"
    return result


def positive(value):
    try:
        result = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("需要正整数") from exc
    if result < 1 or result >= 2**63:
        raise argparse.ArgumentTypeError("需要正整数")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    listing = commands.add_parser("list", help="按加入时间倒序读取阅读生词和短语")
    listing.add_argument("--limit", type=positive, default=20)
    show = commands.add_parser("show", help="按 Anki 笔记 ID 读取指定卡片")
    show.add_argument("ids", type=positive, nargs="+")
    change = commands.add_parser("revise", help="预览或修订原笔记的学习字段")
    change.add_argument("id", type=positive)
    change.add_argument("manifest", type=Path)
    change.add_argument("--audio", nargs="?", const=VOICE, metavar="VOICE",
                        help=f"添加或重做原词／短语的音频，默认 {VOICE}")
    change.add_argument("--apply", action="store_true", help="写入并读回；省略时只预览")
    check = commands.add_parser("audio", help="检查 Anki 中的音频，或导出到本地试听")
    check.add_argument("id", type=positive)
    check.add_argument("--output", type=Path, metavar="FILE.mp3")
    args = parser.parse_args()
    try:
        if args.command == "list":
            if args.limit > MAX_NOTES:
                raise ValueError(f"一次最多读取 {MAX_NOTES} 条笔记。")
            result = recent(args.limit)
        elif args.command == "show":
            if len(args.ids) > MAX_NOTES or len(set(args.ids)) != len(args.ids):
                raise ValueError(f"一次最多读取 {MAX_NOTES} 条不重复的笔记。")
            result = require_notes(args.ids)
        elif args.command == "revise":
            if args.audio is not None and args.audio not in VOICES:
                raise ValueError("请用网站支持的发音人，或使用不带发音人名称的 --audio。")
            result = revise(args.id, manifest(args.manifest), args.audio, args.apply)
        else:
            note = require_notes([args.id])[0]
            filename, audio = retrieve_audio(note["fields"].get("Audio", ""))
            result = {"noteId": args.id, "file": filename, "bytes": len(audio)}
            if args.output:
                if args.output.suffix.lower() != ".mp3":
                    raise ValueError("试听路径应以 .mp3 结尾。")
                with args.output.open("xb") as f:
                    f.write(audio)
                result["output"] = str(args.output.resolve())
    except (OSError, UnicodeError, ValueError, anki.AnkiError) as exc:
        parser.exit(1, f"{exc}\n")
    json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
    print()


if __name__ == "__main__":
    main()
