import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import reading_anki_review as review


class AnkiReviewTests(unittest.TestCase):
    def setUp(self):
        self.fields = {"Word": "make sense", "Meaning": "待补释义", "Example": "It didn't <b>make sense</b>.",
                       "Source": "阅读真题 · P1", "Phonetic": ""}
        self.deck = review.anki.DECK
        self.updated = []
        self.model = self.enterContext(patch.object(review.anki, "ensure_model", self.ensure_model, create=True))
        self.audio = self.enterContext(patch.object(review.anki, "store_audio", return_value="[sound:phrase.mp3]", create=True))
        self.enterContext(patch.object(review.anki, "invoke", side_effect=self.anki))

    def ensure_model(self):
        for field in ("ExampleMeaning", "NaturalExample", "PronunciationCue", "Audio"):
            self.fields.setdefault(field, "")

    def anki(self, action, **params):
        if action == "notesInfo":
            return [{"noteId": 6, "cards": [10], "tags": ["阅读生词"], "modelName": review.anki.MODEL,
                     "fields": {name: {"value": value} for name, value in self.fields.items()}}]
        if action == "getDecks":
            return {self.deck: [10]}
        if action == "updateNoteFields":
            self.updated.append(params["note"])
            self.fields.update(params["note"]["fields"])
            return None
        if action == "retrieveMediaFile":
            self.assertEqual(params, {"filename": "phrase.mp3"})
            return base64.b64encode(b"ID3" + bytes(1000)).decode()
        self.fail(f"Unexpected Anki request: {action}")

    def test_dry_run_then_update_existing_note_with_audio_and_readback(self):
        before = dict(self.fields)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "changes.json"
            path.write_text(json.dumps({"Meaning": "说得通 & 有道理", "NaturalExample": "That makes sense.\n这说得通。"}), encoding="utf-8")
            changes = review.manifest(path)
        self.assertEqual(review.revise(6, changes, review.VOICE, False)["status"], "preview")
        self.assertEqual(self.fields, before)
        self.assertEqual(self.updated, [])
        self.audio.assert_not_called()
        result = review.revise(6, changes, review.VOICE, True)
        self.assertEqual(result["status"], "verified")
        self.assertEqual(result["audio"]["bytes"], 1003)
        self.assertEqual(self.updated, [{"id": 6, "fields": {
            "Meaning": "说得通 &amp; 有道理", "NaturalExample": "That makes sense.<br>这说得通。",
            "Audio": "[sound:phrase.mp3]",
        }}])
        self.assertEqual({field: self.fields[field] for field in review.PRESERVED},
                         {field: before[field] for field in review.PRESERVED})

    def test_adjacent_deck_and_original_text_patch_are_rejected(self):
        self.deck += "::另一副牌组"
        with self.assertRaises(ValueError):
            review.revise(6, {"Meaning": "无关"}, None, True)
        self.assertEqual(self.updated, [])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "changes.json"
            path.write_text('{"Example":"different text"}', encoding="utf-8")
            with self.assertRaises(ValueError):
                review.manifest(path)

    def test_rereads_before_write_and_preserves_concurrent_edits(self):
        self.fields["Audio"] = ""

        def audio_with_concurrent_edit(*args):
            self.fields["Meaning"] = "用户正在写自己的释义"
            return "[sound:phrase.mp3]"

        self.audio.side_effect = audio_with_concurrent_edit
        with self.assertRaisesRegex(ValueError, "已被修改"):
            review.revise(6, {"Meaning": "说得通"}, review.VOICE, True)
        self.assertEqual(self.updated, [])
        self.assertEqual(self.fields["Meaning"], "用户正在写自己的释义")
