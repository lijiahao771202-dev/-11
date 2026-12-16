import json
import os
import tempfile
import threading
import unittest
from contextlib import ExitStack, contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import reading_studio_local as studio
import reading_tracker as tracker


@contextmanager
def serve(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


class AnswerTrackerTests(unittest.TestCase):
    def test_answer_reaches_local_tracker_with_proxy_enabled(self):
        proxy_requests = []

        class RejectingProxy(BaseHTTPRequestHandler):
            def do_POST(self):
                proxy_requests.append(self.path)
                self.send_error(400)

            def log_message(self, format, *args):
                pass

        with ExitStack() as stack:
            root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
            tracker_port = stack.enter_context(serve(tracker.Handler))
            proxy_port = stack.enter_context(serve(RejectingProxy))
            studio_port = stack.enter_context(serve(studio.Handler))
            events, session = root / "events.jsonl", root / "current.json"
            question = {"prompt": "Question 46", "options": ["A", "B"], "answerIndex": 0,
                        "pill": "detail", "cat": "reading", "hints": []}
            session.write_text(json.dumps({"id": "proxy-test", "title": "Proxy test", "level": "CET-4",
                                           "paragraphs": [{"label": "P1", "sentences": [{"sid": "s1", "html": "Hello world."}]}],
                                           "questions": [question], "answers": {}, "notes": []}), encoding="utf-8")
            stack.enter_context(patch.multiple(tracker, DATA_DIR=root, EVENTS_FILE=events,
                                               NOTES_FILE=root / "notes.jsonl", STATS_FILE=root / "stats.json",
                                               PROFILE_FILE=root / "profile.md"))
            stack.enter_context(patch.multiple(studio, SESSION_FILE=session, EVENTS_FILE=events,
                                               HISTORY_DIR=root / "history", READINGS_DIR=root / "readings",
                                               ANALYSIS_EXTRA_FILE=root / "analysis.json",
                                               QUESTION_TRANSLATIONS_FILE=root / "translations.json",
                                               TRACKER=f"http://127.0.0.1:{tracker_port}"))
            stack.enter_context(patch.dict(os.environ, {"http_proxy": f"http://127.0.0.1:{proxy_port}",
                                                        "no_proxy": "invalid.example"}))
            # Let urllib resolve the test environment even when another test already used urlopen.
            stack.enter_context(patch("urllib.request._opener", None))

            client = HTTPConnection("127.0.0.1", studio_port, timeout=5)
            stack.callback(client.close)
            client.request("POST", "/api/answer", json.dumps({"sessionId": "proxy-test", "questionIndex": 0,
                                                              "chosenIndex": 1}),
                           {"Content-Type": "application/json"})
            with client.getresponse() as response:
                result = json.load(response)
                self.assertEqual(response.status, 200, result)

            self.assertEqual(proxy_requests, [])
            answer = result["answer"]
            self.assertEqual(answer, {"chosenIdx": 1, "ok": False, "guess": False, "hintsUsed": 0})
            self.assertEqual(json.loads(session.read_text())["answers"]["0"], answer)
            self.assertEqual(json.loads(studio.history_path("proxy-test").read_text())["answers"]["0"], answer)
            recorded = [json.loads(line) for line in events.read_text().splitlines()]
            self.assertEqual([entry["path"] for entry in recorded], ["/event", "/finish"])
            self.assertEqual(recorded[0]["data"]["chosen"], "B")
            self.assertEqual(tracker.load_stats()["total_answered"], 1)
