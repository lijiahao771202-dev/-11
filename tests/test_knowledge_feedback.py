import json
from datetime import datetime, timedelta
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, build_opener, ProxyHandler

import reading_studio_local as studio
from knowledge_feedback import (DIMENSIONS, FeedbackConflict, TZ, authorship_label, course_feedback,
                                load_feedback, revise_feedback, validate_authorship)


ARTICLE = {"id": "knowledge-demo-001", "knowledgeCourse": "demo", "title": "A real question",
           "authorship": {"assistant": "Codex", "model": "GPT-6"},
           "questions": [], "answers": {}, "notes": [], "paragraphs": []}


def payload(**updates):
    return {"courseId": "demo", "articleId": ARTICLE["id"], "revision": 0,
            "ratings": {"depth": 2, "english": 4}, "suggestion": "更深入，并用清楚的英文讲解。",
            "lasting": True, "action": "save", **updates}


class FeedbackTest(unittest.TestCase):
    def setUp(self):
        self.store = {"version": 1, "articles": {}}
        self.now = datetime(2026, 12, 14, 23, 0, tzinfo=TZ)

    def save(self, data, article=ARTICLE, now=None):
        return revise_feedback(self.store, data, "demo", article, now or self.now)

    def test_revisions_noop_withdrawal_and_conflict(self):
        one = self.save(payload())
        self.assertEqual(one["revision"], 1)
        self.assertEqual(one["authorLabel"], "Codex（GPT-6）")
        unchanged = self.save(payload(revision=1), now=self.now + timedelta(days=1))
        self.assertEqual(unchanged["updatedAt"], one["updatedAt"])
        self.assertEqual(len(unchanged["history"]), 1)
        with self.assertRaises(FeedbackConflict):
            self.save(payload(suggestion="过期页面的内容"))
        two = self.save(payload(revision=1, suggestion="多讲机制"), now=self.now + timedelta(days=1))
        self.assertEqual(two["createdAt"], one["createdAt"])
        self.assertEqual(two["revision"], 2)
        self.assertEqual(two["history"][0]["suggestion"], one["suggestion"])
        withdrawn = self.save(payload(revision=2, action="withdraw"))
        self.assertEqual(len(withdrawn["history"]), 3)
        summary = course_feedback(self.store, "demo", {ARTICLE["id"]}, self.now)
        self.assertEqual(summary["count"], 0)
        self.assertEqual(summary["weightedDimensions"], {})
        self.assertEqual(summary["activePreferences"], [])
        self.assertTrue(summary["recentChanges"][0]["withdrawn"])

    def test_dimensions_not_averaged_together_and_old_feedback_decays(self):
        ids = set()
        for suffix, age, english in (("001", 0, 5), ("002", 30, 3), ("003", 60, 1)):
            article = {**ARTICLE, "id": "knowledge-demo-" + suffix}
            ids.add(article["id"])
            self.save(payload(articleId=article["id"], ratings={"english": english}), article,
                      self.now - timedelta(days=age))
        data = course_feedback(self.store, "demo", ids, self.now)
        self.assertEqual([r["recencyWeight"] for r in data["recent"]], [1, .5, .25])
        self.assertEqual(set(data["weightedDimensions"]), {"english"})
        self.assertAlmostEqual(data["weightedDimensions"]["english"]["value"], 3.86)
        self.assertEqual(len(data["activePreferences"]), 3)
        self.assertEqual(course_feedback(self.store, "other", ids, self.now)["count"], 0)

    def test_invalid_values_and_optional_dimensions(self):
        for bad in (payload(ratings={"depth": True}), payload(ratings={"depth": 6}),
                    payload(ratings={"overall": 5}), payload(ratings=[]),
                    payload(ratings={}, suggestion="", lasting=False), payload(suggestion="x" * 3001),
                    payload(revision=True), payload(lasting="true"), payload(courseId="other")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.save(bad)
        saved = self.save(payload(ratings={}, suggestion="只写建议"))
        self.assertEqual(saved["ratings"], {})

    def test_expanded_dimensions_preserve_legacy_ratings_and_optional_unknowns(self):
        self.assertEqual(len(DIMENSIONS), 10)
        self.assertEqual(sum(not d.get("advanced") for d in DIMENSIONS), 5)
        old = self.save(payload())
        data = course_feedback(self.store, "demo", {ARTICLE["id"]}, self.now)
        self.assertEqual(set(data["weightedDimensions"]), {"depth", "english"})
        ratings = {**old["ratings"], "insight": 4, "evidence": 3, "coherence": 2, "length": 5, "density": 4}
        new = self.save(payload(revision=1, ratings=ratings))
        self.assertEqual(new["history"][0]["ratings"], old["ratings"])
        self.assertEqual(new["ratings"], ratings)
        self.assertEqual({d["id"] for d in DIMENSIONS if d.get("directional")}, {"english", "length", "density"})

    def test_author_is_explicit_unknown_is_not_guessed(self):
        self.assertEqual(authorship_label({}), "作者未记录")
        validate_authorship({"assistant": "Claude"})
        for bad in (None, {}, {"assistant": ""}, {"assistant": "AI", "model": ""}):
            with self.assertRaises(ValueError):
                validate_authorship(bad)

    def test_corrupt_file_not_silently_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "feedback.json"
            self.assertEqual(load_feedback(path)["articles"], {})
            path.write_text('{"version":2,"articles":{}}')
            with self.assertRaises(ValueError):
                load_feedback(path)


class FeedbackHTTPTest(unittest.TestCase):
    def test_api_persistence_conflict_course_evidence_and_protection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "courses/demo").mkdir(parents=True)
            (root / "readings").mkdir()
            (root / "session.json").write_text(json.dumps(ARTICLE))
            (root / "profile.md").write_text('- **最近评估时间**：2020-01-01 00:00\n')
            (root / "courses/demo/PLAN.md").write_text('# Demo\n')
            (root / "courses/demo/catalog.json").write_text(json.dumps({"name": "Demo", "description": "Test",
                "stages": [{"title": "One", "lessons": [{"number": 1, "title": "One", "articleId": ARTICLE["id"]}]}]}))
            paths = {"ROOT": root, "SESSION_FILE": root / "session.json", "HISTORY_DIR": root / "history",
                     "READINGS_DIR": root / "readings", "COURSES_DIR": root / "courses",
                     "KNOWLEDGE_FEEDBACK_FILE": root / "feedback.json", "EVENTS_FILE": root / "events.jsonl",
                     "MARKS_FILE": root / "marks.json"}
            opener = build_opener(ProxyHandler({}))
            with patch.multiple(studio, **paths), patch.object(studio, "recent_reading_vocab", return_value={"words": []}):
                server = studio.ReadingHTTPServer(("127.0.0.1", 0), studio.Handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f"http://127.0.0.1:{server.server_port}"
                def request(path, data=None, origin=None):
                    headers = {"Content-Type": "application/json"}
                    if origin or data is not None:
                        headers["Origin"] = origin or base
                    req = Request(base + path, data=None if data is None else json.dumps(data).encode(), headers=headers)
                    with opener.open(req) as response:
                        return json.load(response)
                try:
                    endpoint = "/api/knowledge-feedback"
                    read = endpoint + "?courseId=demo&articleId=" + ARTICLE["id"]
                    self.assertEqual(request(read)["feedback"], {})
                    self.assertEqual(request(endpoint, payload())["feedback"]["revision"], 1)
                    self.assertEqual(load_feedback(root / "feedback.json")["articles"][ARTICLE["id"]]["revision"], 1)
                    self.assertEqual(request(read)["feedback"]["ratings"]["english"], 4)
                    with self.assertRaises(HTTPError) as failure:
                        request(endpoint, payload(suggestion="过期"))
                    self.assertEqual(failure.exception.code, 409)
                    failure.exception.close()
                    with self.assertRaises(HTTPError) as failure:
                        request(endpoint, payload(revision=1), "https://unrelated.example")
                    self.assertEqual(failure.exception.code, 403)
                    failure.exception.close()
                    course = request("/api/knowledge/demo")
                    self.assertEqual(course["articleFeedback"]["count"], 1)
                    self.assertEqual(course["assessment"]["reviewMeta"]["newFeedbackSinceReview"], 1)
                    self.assertTrue(course["assessment"]["reviewMeta"]["needsProfileUpdate"])
                    request(endpoint, payload(revision=1, action="withdraw"))
                    course = request("/api/knowledge/demo")
                    self.assertEqual(course["articleFeedback"]["count"], 0)
                    self.assertEqual(course["assessment"]["reviewMeta"]["newFeedbackSinceReview"], 1)
                    self.assertEqual(json.loads((root / "session.json").read_text()), ARTICLE)
                finally:
                    server.shutdown(); server.server_close(); thread.join()


if __name__ == "__main__":
    unittest.main()
