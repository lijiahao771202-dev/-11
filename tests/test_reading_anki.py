import json
import os
import socket
import tempfile
import threading
import unittest
from base64 import b64decode
from contextlib import ExitStack, contextmanager
from copy import deepcopy
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import reading_anki as anki
import reading_studio_local as studio


DECK = "英语学习::阅读生词"
MODEL = "英语学习 · 阅读生词"
FIELDS = ["Word", "Meaning", "Example", "Source", "Phonetic", "Audio",
          "ExampleMeaning", "NaturalExample", "PronunciationCue", "Image", "ImageCaption", "ImageSource",
          "PrimaryBlock", "RelatedBlocks", "RelationNote", "KnownAnchor", "MapId", "MapPreview"]


@contextmanager
def serve(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        worker.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            worker.join()


class ReadingAnkiTests(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.session_file = root / "current.json"
        self.session_file.write_text(json.dumps({
            "id": "current", "title": "Reading & Practice", "level": "CET-4",
            "paragraphs": [{"label": "P1", "sentences": [
                {"sid": "s1", "html": "We used a token & typed <tag>."},
                {"sid": "s2", "html": "A second sentence."},
                {"sid": "s3", "html": "That quick summary doesn’t make  sense."},
            ]}],
            "sentenceAnalysis": {"s3": {"readingSteps": [{"en": "doesn’t make  sense.", "zh": "说不通"}],
                                        "translation": "那份仓促的总结说不通。"}},
            "questions": [], "answers": {}, "notes": [],
        }), encoding="utf-8")
        stack.enter_context(patch.multiple(studio, SESSION_FILE=self.session_file,
                                           HISTORY_DIR=root / "history", READINGS_DIR=root / "readings",
                                           ANALYSIS_EXTRA_FILE=root / "analysis.json",
                                           QUESTION_TRANSLATIONS_FILE=root / "translations.json"))
        stack.enter_context(patch.object(studio, "lookup", return_value={
            "word": "token", "phonetic": "təʊkən", "translation": "令牌 <提示> & 标记", "lemma": None,
        }))
        self.audio_data = b"ID3" + b"\x00" * 1050
        audio_path = root / "test-utterance.mp3"
        audio_path.write_bytes(self.audio_data)
        self.generate_audio = stack.enter_context(patch.object(anki, "ensure_utterance", return_value=audio_path))

        self.calls = []
        self.models = []
        self.fields = []
        self.templates = {}
        self.styling = {}
        self.notes = {}
        self.media = {}
        calls, models, notes = self.calls, self.models, self.notes
        fields, templates, styling, media = self.fields, self.templates, self.styling, self.media

        class FakeAnkiConnect(BaseHTTPRequestHandler):
            def do_POST(self):
                request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                action = request["action"]
                params = request.get("params", {})
                calls.append((self.path, request))
                result, error = None, None
                if action == "version":
                    result = 6
                elif action == "modelNames":
                    result = models
                elif action == "modelFieldNames":
                    result = fields
                elif action == "modelFieldAdd":
                    fields.append(params["fieldName"])
                elif action == "modelTemplates":
                    result = templates
                elif action == "modelStyling":
                    result = styling
                elif action == "updateModelStyling":
                    styling["css"] = params["model"]["css"]
                elif action == "updateModelTemplates":
                    for name, template in params["model"]["templates"].items():
                        templates[name].update(template)
                elif action == "createModel":
                    models.append(params["modelName"])
                    fields.extend(params["inOrderFields"])
                    styling["css"] = params["css"]
                    templates.update({t["Name"]: {"Front": t["Front"], "Back": t["Back"]}
                                      for t in params["cardTemplates"]})
                    result = {"name": params["modelName"]}
                elif action == "createDeck":
                    result = 123
                elif action == "addNote":
                    note = params["note"]
                    term = note["fields"]["Word"]
                    if term in notes and not note.get("options", {}).get("allowDuplicate", False):
                        error = "cannot create note because it is a duplicate"
                    elif note["fields"].keys() - set(fields):
                        error = "unknown note field"
                    else:
                        result = 456 + len(notes)
                        notes[term] = {**note, "id": result, "fields": {k: note["fields"].get(k, "") for k in fields}}
                elif action == "notesInfo":
                    result = [{"noteId": n["id"], "modelName": n["modelName"],
                               "fields": {k: {"value": v} for k, v in n["fields"].items()}}
                              for n in notes.values() if n["id"] in params["notes"]]
                elif action == "storeMediaFile":
                    result = params["filename"]
                    media[result] = b64decode(params["data"], validate=True)
                elif action == "updateNoteFields":
                    update = params["note"]
                    note = next(n for n in notes.values() if n["id"] == update["id"])
                    note["fields"].update(update["fields"])
                else:
                    error = "unsupported action"
                body = json.dumps({"result": result, "error": error}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                pass

        stack.enter_context(patch.object(anki, "ANKI_PORT", stack.enter_context(serve(FakeAnkiConnect))))
        self.port = stack.enter_context(serve(studio.Handler))

    def add(self, data=None, *, host=None, origin=None, content_type="application/json", body=None):
        host = host or f"127.0.0.1:{self.port}"
        if origin is None:
            origin = f"http://{host}"
        if body is None:
            body = json.dumps({"sessionId": "current", "word": "Token", "sid": "s1", **(data or {})})
        client = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            client.request("POST", "/api/anki/add", body, {"Host": host, "Origin": origin,
                                                            "Content-Type": content_type})
            with client.getresponse() as response:
                return response.status, json.load(response)
        finally:
            client.close()

    def test_adds_escaped_note_from_lan_and_surfaces_duplicate(self):
        before = self.session_file.read_bytes()
        with (patch.dict(os.environ, {"http_proxy": "http://127.0.0.1:1", "no_proxy": "invalid.example"}),
              patch("urllib.request._opener", None)):
            status, response = self.add(host=f"192.168.1.10:{self.port}")
            self.assertEqual((status, response.get("status"), response.get("deck")), (200, "added", DECK), response)

            status, response = self.add({"word": "token"})
            self.assertEqual((status, response.get("status"), response.get("deck")), (200, "duplicate", DECK), response)

        self.assertEqual(self.session_file.read_bytes(), before)
        self.assertEqual(set(self.notes), {"token"})
        note = self.notes["token"]
        self.assertEqual((note["deckName"], note["modelName"]), (DECK, MODEL))
        fields = note["fields"]
        self.assertEqual(set(fields), set(FIELDS))
        self.assertIn("令牌 &lt;提示&gt; &amp; 标记", fields["Meaning"])
        self.assertIn("&amp; typed &lt;tag&gt;", fields["Example"])
        self.assertIn("Reading &amp; Practice", fields["Source"])
        self.assertIn("təʊkən", fields["Phonetic"])
        self.assertEqual(fields["Audio"], "[sound:reading-vocab-test-utterance.mp3]")
        self.assertEqual(self.media["reading-vocab-test-utterance.mp3"], self.audio_data)
        self.generate_audio.assert_called_once_with("token", anki.VOICE, timeout=8)
        self.assertTrue(all(path == "/" and payload.get("version") == 6 for path, payload in self.calls))

    def test_phrase_keeps_context_and_expands_existing_template_in_place(self):
        self.models.append(MODEL)
        self.fields.extend(FIELDS[:5])
        self.templates[anki.CARD_NAME] = {"Front": anki.PREVIOUS_FRONT, "Back": anki.LEGACY_BACK}
        self.styling["css"] = anki.PREVIOUS_CSS
        voice = "en-GB-SoniaNeural"
        status, response = self.add({"sid": "s3", "word": "Doesn’t make sense", "voice": voice})
        self.assertEqual((status, response["status"], response["audioAdded"]), (200, "added", True), response)
        fields = self.notes["doesn&#x27;t make sense"]["fields"]
        self.assertEqual(fields["Example"], "That quick summary <b>doesn’t make  sense</b>.")
        self.assertEqual(fields["Meaning"], "说不通")
        self.assertEqual(fields["ExampleMeaning"], "那份仓促的总结说不通。")
        self.assertEqual(self.fields, FIELDS)
        self.assertEqual(self.templates[anki.CARD_NAME], {"Front": anki.FRONT, "Back": anki.BACK})
        self.assertIn("{{Audio}}", anki.BACK)
        self.assertEqual(self.styling["css"], anki.CSS)
        self.assertNotIn("createModel", [payload["action"] for _, payload in self.calls])
        self.generate_audio.assert_called_once_with("doesn't make sense", voice, timeout=8)

    def test_style_upgrade_keeps_existing_note_and_audio(self):
        self.models.append(MODEL)
        self.fields.extend(FIELDS)
        self.templates[anki.CARD_NAME] = {"Front": anki.PREVIOUS_FRONT, "Back": anki.PREVIOUS_BACK}
        self.styling["css"] = anki.PREVIOUS_CSS
        note = {"id": 100, "modelName": MODEL, "fields": {"Word": "old", "Example": "Old sentence.",
                                                          "Audio": "[sound:original.mp3]"}}
        self.notes["old"] = deepcopy(note)

        anki.ensure_model()

        self.assertEqual(self.notes, {"old": note})
        self.assertEqual(self.styling["css"], anki.CSS)
        self.assertEqual(self.templates[anki.CARD_NAME], {"Front": anki.FRONT, "Back": anki.BACK})
        updates = [payload["action"] for _, payload in self.calls if payload["action"].startswith("update")]
        self.assertEqual(updates, ["updateModelStyling", "updateModelTemplates"])

    def test_preserves_any_user_customized_card_side_or_css(self):
        self.models.append(MODEL)
        self.fields.extend(FIELDS)
        cases = (
            ("Custom {{Word}}", anki.PREVIOUS_BACK, anki.PREVIOUS_CSS),
            (anki.PREVIOUS_FRONT, "Custom {{Meaning}}", anki.PREVIOUS_CSS),
            (anki.PREVIOUS_FRONT, anki.PREVIOUS_BACK, ".card { color: navy; }"),
        )
        for front, back, css in cases:
            with self.subTest(front=front, back=back, css=css):
                self.templates[anki.CARD_NAME] = {"Front": front, "Back": back}
                self.styling["css"] = css
                self.calls.clear()

                anki.ensure_model()

                self.assertEqual(self.templates[anki.CARD_NAME], {"Front": front, "Back": back})
                self.assertEqual(self.styling["css"], css)
                self.assertFalse(any(payload["action"].startswith("update") for _, payload in self.calls))

    def test_text_is_kept_if_audio_generation_is_unavailable(self):
        self.generate_audio.side_effect = RuntimeError("offline")
        status, response = self.add()
        self.assertEqual((status, response["status"], response["audioAdded"]), (200, "added", False), response)
        self.assertEqual(self.notes["token"]["fields"]["Audio"], "")
        self.assertEqual(self.media, {})

    def test_rejects_cross_site_public_host_stale_and_unanchored_requests(self):
        self.assertEqual(self.add(origin="http://invalid.example")[0], 403)
        self.assertEqual(self.add(host="invalid.example")[0], 403)
        self.assertIn(self.add(content_type="text/plain")[0], (400, 403, 415))
        self.assertEqual(self.add({"sessionId": "old"})[0], 409)
        self.assertEqual(self.add({"sid": "s2"})[0], 400)
        self.assertEqual(self.add({"sid": "s2", "word": "sentence that"})[0], 400)
        self.assertEqual(self.add({"sid": "s3", "word": "summary doesn’t make sense plus extra words not in the sentence"})[0], 400)
        self.assertEqual(self.calls, [])

    def test_unavailable_anki_is_actionable(self):
        # A bound socket that never listens gives an unreachable port without picking a live service.
        with socket.socket() as blocked:
            blocked.bind(("127.0.0.1", 0))
            with patch.object(anki, "ANKI_PORT", blocked.getsockname()[1]):
                status, response = self.add()
        self.assertEqual(status, 503, response)
        self.assertIn("Anki", response["error"])
        self.assertEqual(self.calls, [])
