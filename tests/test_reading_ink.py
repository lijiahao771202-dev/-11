import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import reading_studio_local as studio


class ReadingInkTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.session_file = root / "session.json"
        self.session_file.write_text(json.dumps({
            "id": "drawing-test", "title": "Test", "paragraphs": [
                {"label": "P1", "sentences": [{"sid": "s1", "html": "Hello there."}]}
            ], "questions": []
        }), encoding="utf-8")
        self.session_patch = patch.object(studio, "SESSION_FILE", self.session_file)
        self.ink_patch = patch.object(studio, "INK_FILE", root / "ink.json", create=True)
        self.session_patch.start()
        self.ink_patch.start()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), studio.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}/api/reading-ink"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.ink_patch.stop()
        self.session_patch.stop()
        self.temp.cleanup()

    def request(self, data=None):
        url = self.base if data else self.base + "?sessionId=drawing-test"
        request = Request(url, data=None if data is None else json.dumps(data).encode(),
                          headers={"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    def test_freehand_strokes_persist_and_can_be_erased(self):
        stroke = {"id": "stroke1", "anchor": "P1", "color": "difficult", "width": 2.5,
                  "points": [[0.1, 40], [0.25, 55], [0.45, 42]]}
        status, saved = self.request({"sessionId": "drawing-test", "action": "add", "stroke": stroke})
        self.assertEqual(status, 200)
        self.assertEqual(saved["strokes"], [stroke])
        self.assertEqual(self.request()[1]["strokes"], [stroke])
        status, remaining = self.request({"sessionId": "drawing-test", "action": "delete", "ids": ["stroke1"]})
        self.assertEqual(status, 200)
        self.assertEqual(remaining["strokes"], [])

    def test_invalid_or_wrong_passage_strokes_are_rejected(self):
        stroke = {"id": "stroke1", "anchor": "P1", "color": "difficult", "width": 2,
                  "points": [[0.1, 20], [0.2, 30]]}
        for field, value in (("anchor", "P99"), ("color", "unknown"), ("points", [[0, 0], [float("inf"), 3]])):
            bad = {**stroke, field: value}
            self.assertEqual(self.request({"sessionId": "drawing-test", "action": "add", "stroke": bad})[0], 400)
        self.assertEqual(self.request({"sessionId": "other", "action": "add", "stroke": stroke})[0], 409)

    def test_partial_erase_replaces_strokes_atomically(self):
        original = {"id": "original", "anchor": "P1", "color": "ink", "width": 2.5,
                    "anchorMode": "word", "anchorWord": 0, "anchorFallback": [10, 20], "kind": "pen",
                    "points": [[0, 0, 0.4], [20, 0, 0.8], [40, 0, 0.5]]}
        left = {**original, "id": "left", "points": [[0, 0, 0.4], [10, 0, 0.6]]}
        right = {**original, "id": "right", "points": [[30, 0, 0.7], [40, 0, 0.5]]}
        self.assertEqual(self.request({"sessionId": "drawing-test", "action": "add", "stroke": original})[0], 200)
        bad = {**right, "anchorWord": -1}
        self.assertEqual(self.request({"sessionId": "drawing-test", "action": "replace", "remove": ["original"],
                                       "strokes": [left, bad]})[0], 400)
        self.assertEqual(self.request()[1]["strokes"], [original])
        status, result = self.request({"sessionId": "drawing-test", "action": "replace", "remove": ["original"],
                                       "strokes": [left, right]})
        self.assertEqual(status, 200)
        self.assertEqual(result["strokes"], [left, right])

    def test_text_annotations_persist_and_reject_empty_text(self):
        note = {"id": "txt1", "anchor": "P1", "color": "important", "width": 2.5,
                "anchorMode": "word", "anchorWord": 0, "anchorFallback": [10, 20],
                "kind": "text", "text": "Key contrast", "points": [[0, -14]]}
        status, saved = self.request({"sessionId": "drawing-test", "action": "add", "stroke": note})
        self.assertEqual(status, 200)
        self.assertEqual(saved["strokes"], [note])
        bad = {**note, "id": "txt2", "text": "   "}
        self.assertEqual(self.request({"sessionId": "drawing-test", "action": "add", "stroke": bad})[0], 400)


if __name__ == "__main__":
    unittest.main()
