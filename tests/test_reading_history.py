import copy
import io
import json
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import reading_studio_local as studio
import reading_catalog as catalog


def sample(session_id, answers=None):
    return {"id": session_id, "title": session_id, "level": "CET-4", "subtitle": "test",
            "paragraphs": [{"label": "P1", "sentences": [{"sid": "s1", "html": "Hello world."}]}],
            "questions": [{"prompt": "Question", "options": ["A", "B"], "answerIndex": 0,
                           "pill": "detail", "cat": "reading", "hints": []}],
            "answers": answers or {}, "notes": []}


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.session = root / "current.json"
        self.session.write_text(json.dumps(sample("current")), encoding="utf-8")
        self.readings = root / "readings"
        self.readings.mkdir()
        self.events = root / "events.jsonl"
        (self.readings / "old-completed.json").write_text(
            json.dumps(sample("old", {"0": {"chosenIdx": 1, "ok": False, "guess": False, "hintsUsed": 0}})),
            encoding="utf-8")
        (self.readings / "old-template.json").write_text(json.dumps(sample("old")), encoding="utf-8")
        self.patches = [patch.object(studio, "SESSION_FILE", self.session),
                        patch.object(studio, "HISTORY_DIR", root / "history", create=True),
                        patch.object(studio, "READINGS_DIR", self.readings, create=True),
                        patch.object(studio, "EVENTS_FILE", self.events),
                        patch.object(studio, "KNOWLEDGE_FEEDBACK_FILE", root / "feedback.json"),
                        patch.object(studio, "post_tracker", return_value=True)]
        for item in self.patches:
            item.start()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), studio.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def request(self, path, data=None):
        request = Request(self.base + path, data=None if data is None else json.dumps(data).encode(),
                          headers={"Content-Type": "application/json", "Origin": self.base})
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    def test_history_restores_answers_and_rejects_stale_switch(self):
        status, result = self.request("/api/history")
        self.assertEqual(status, 200)
        self.assertEqual({item["id"] for item in result["articles"]}, {"old", "current"})
        self.assertEqual(next(item for item in result["articles"] if item["id"] == "old")["answered"], 1)
        status, _ = self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})
        self.assertEqual(status, 200)
        self.assertEqual(self.request("/api/session")[1]["answers"]["0"]["chosenIdx"], 1)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": "current"})[0], 409)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": "old"})[0], 200)
        self.assertEqual(self.request("/api/session")[1]["id"], "current")

    def test_course_uses_saved_read_marks_without_fabricating_answers(self):
        course_dir = Path(self.temp.name) / "courses" / "ai"
        course_dir.mkdir(parents=True)
        lessons = [{"number": index, "articleId": article_id, "title": article_id}
                   for index, article_id in enumerate(("current", "old", "future"), 1)]
        (course_dir / "catalog.json").write_text(json.dumps({"stages": [{"lessons": lessons}]}))
        (course_dir / "PLAN.md").write_text("Test plan")

        def catalogue():
            status, payload = self.request("/api/knowledge/ai")
            self.assertEqual(status, 200)
            return payload["stages"][0]["lessons"]

        with patch.object(studio, "COURSES_DIR", course_dir.parent):
            self.assertEqual([lesson["status"] for lesson in catalogue()], ["ready", "completed", "planned"])
            status, _ = self.request("/api/history/update", {"sessionId": "current", "isRead": True})
            self.assertEqual(status, 200)
            first = catalogue()[0]
            self.assertEqual((first["status"], first["answered"], first["total"]), ("completed", 0, 1))
            self.assertEqual(self.request("/api/session")[1]["answers"], {})
            self.assertFalse(self.events.exists())

            status, _ = self.request("/api/history/update", {"sessionId": "current", "isRead": False})
            self.assertEqual(status, 200)
            self.assertEqual(catalogue()[0]["status"], "ready")
            status, _ = self.request("/api/history/update", {"sessionId": "old", "isRead": False})
            self.assertEqual(status, 200)
            self.assertEqual(catalogue()[1]["status"], "completed")

    def test_answer_is_archived_before_switch_and_retained(self):
        self.request("/api/history")
        status, _ = self.request("/api/answer", {"sessionId": "current", "questionIndex": 0,
                                                "chosenIndex": 0, "hintsUsed": 0})
        self.assertEqual(status, 200)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})[0], 200)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": "old"})[0], 200)
        self.assertTrue(self.request("/api/session")[1]["answers"]["0"]["ok"])

    def test_completion_is_saved_on_last_question_and_preserved_on_retry(self):
        document = sample("current")
        document["questions"].append(document["questions"][0].copy())
        self.session.write_text(json.dumps(document), encoding="utf-8")
        self.request("/api/history")
        new_answer = {"sessionId": "current", "questionIndex": 0, "chosenIndex": 0}
        self.assertFalse(self.request("/api/answer", new_answer)[1]["complete"])
        pending = next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "current")
        self.assertEqual((pending["answered"], pending["complete"], pending["completedDate"]), (1, False, None))

        class DayOne(datetime):
            @classmethod
            def now(cls, tz):
                return cls(2026, 12, 4, 23, 59, tzinfo=tz)

        with patch.object(studio, "datetime", DayOne):
            self.assertTrue(self.request("/api/answer", {**new_answer, "questionIndex": 1, "chosenIndex": 1})[1]["complete"])
        first = self.request("/api/session")[1]["completedAt"]
        self.assertEqual(first, "2026-12-04T23:59:00+08:00")
        self.assertEqual(next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "current")["completedDate"], "2026-12-04")
        self.assertEqual(self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})[0], 200)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": "old"})[0], 200)
        self.assertTrue(self.request("/api/answer", new_answer)[1]["complete"])
        self.assertEqual(self.request("/api/session")[1]["completedAt"], first)
        self.assertEqual(json.loads(studio.history_path("current").read_text())["completedAt"], first)

    def test_legacy_dates_use_matching_finishes_in_study_timezone(self):
        def finish(when, total=1, mode="old"):
            return {"ts": when, "path": "/finish", "data": {"mode": mode, "total": total}}
        events = [finish("2026-12-01T18:20:00+00:00", total=5), finish("2026-12-06T11:00:00"),
                  finish("2026-12-03T18:20:00+00:00"), finish("invalid"),
                  finish("2026-12-04T09:45:00", mode="current")]
        self.events.write_text("\n".join(json.dumps(item) for item in events) + "\n{", encoding="utf-8")
        rows = {item["id"]: item for item in self.request("/api/history")[1]["articles"]}
        self.assertEqual(rows["old"]["completedDate"], "2026-12-04")
        self.assertIsNone(rows["current"]["completedDate"])

    def test_history_does_not_invent_a_legacy_date_on_retry(self):
        self.request("/api/history")
        self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})
        self.assertEqual(self.request("/api/answer", {"sessionId": "old", "questionIndex": 0, "chosenIndex": 0})[0], 200)
        row = next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "old")
        self.assertTrue(row["complete"])
        self.assertIsNone(row["completedDate"])
        self.assertFalse(any(call.args[0] == "/finish" for call in studio.post_tracker.call_args_list))

    def test_classifies_old_articles_and_prefers_explicit_metadata(self):
        old = {**sample("old"), "level": "CET-4 · 2024 年 6 月真题", "subtitle": "Section C · Passage One",
               "source": {"kind": "live-original-exam", "sourceSet": "2"}}
        self.assertEqual(studio.exam_metadata(old), {"examType": "CET-4", "examPeriod": "2024-06", "examSet": 2, "examPassage": 1})
        self.assertEqual(studio.exam_metadata({"level": "大学英语六级"})["examType"], "CET-6")
        self.assertEqual(studio.exam_metadata({"level": "雅思 Academic"})["examType"], "IELTS")
        self.assertEqual(studio.exam_metadata({"title": "English reading"})["examType"], "other")
        metadata = studio.exam_metadata({**old, "exam": {"type": "CET-6", "year": 2025, "month": 12}})
        self.assertEqual((metadata["examType"], metadata["examPeriod"]), ("CET-6", "2025-12"))

    def test_catalog_queues_and_opens_without_replacing_existing_progress(self):
        article = json.loads((studio.ROOT / ".agents/skills/english-reading-studio/references/article-example.json").read_text())
        article["exam"] = {"type": "IELTS"}
        path = self.session.parent / "new.json"
        path.write_text(json.dumps(article), encoding="utf-8")
        self.request("/api/answer", {"sessionId": "current", "questionIndex": 0, "chosenIndex": 0})
        before = self.session.read_bytes()
        target = self.readings / f"{article['id']}.json"

        def run(*args):
            with patch("sys.argv", ["reading_catalog.py", *args, str(path)]), patch.object(catalog, "SITE", self.base), redirect_stdout(io.StringIO()):
                catalog.main()

        run("--check")
        self.assertFalse(target.exists())
        self.assertEqual(self.session.read_bytes(), before)
        run()
        rows = {item["id"]: item for item in self.request("/api/history")[1]["articles"]}
        self.assertEqual(rows[article["id"]]["examType"], "IELTS")
        self.assertEqual(self.session.read_bytes(), before)
        run("--open")
        self.assertEqual(self.request("/api/session")[1]["id"], article["id"])
        self.request("/api/answer", {"sessionId": article["id"], "questionIndex": 0, "chosenIndex": 1})
        run("--open")
        self.assertEqual(self.request("/api/session")[1]["answers"]["0"]["chosenIdx"], 1)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": article["id"]})[0], 200)
        self.assertEqual(self.request("/api/session")[1]["answers"]["0"]["chosenIdx"], 0)

    def test_catalog_accepts_empty_questions_only_for_knowledge_reading(self):
        article = json.loads((studio.ROOT / ".agents/skills/english-reading-studio/references/article-example.json").read_text())
        article.update(knowledgeCourse="ai", exam={"type": "other"}, questions=[],
                       authorship={"assistant": "Test writer"})
        missing_author = {k: v for k, v in article.items() if k != "authorship"}
        with self.assertRaisesRegex(ValueError, "authorship"):
            catalog.check(missing_author)
        sentences, questions = catalog.check(article)
        self.assertGreater(sentences, 0)
        self.assertEqual(questions, 0)
        for invalid in (
            {**article, "knowledgeCourse": None},
            {**article, "knowledgeCourse": "  "},
            {**article, "knowledgeCourse": "../ai"},
            {**article, "exam": {"type": "CET-4"}},
            {**article, "source": {"kind": "past-paper", "materialLabel": "Sample"}},
            {**article, "questions": None},
        ):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    catalog.check(invalid)

    def test_zero_question_knowledge_requires_complete_analysis(self):
        article = json.loads((studio.ROOT / ".agents/skills/english-reading-studio/references/article-example.json").read_text())
        article.update(knowledgeCourse="ai", exam={"type": "other"}, questions=[],
                       authorship={"assistant": "Test writer"})
        self.assertEqual(catalog.check(article)[1], 0)

        first = next(iter(article["sentenceAnalysis"]))
        for invalid_grammar in ([], None, {}, "", "not a list"):
            invalid = copy.deepcopy(article)
            invalid["sentenceAnalysis"][first]["grammar"] = invalid_grammar
            with self.subTest(grammar=invalid_grammar), self.assertRaises(ValueError):
                catalog.check(invalid)

        no_phrases = copy.deepcopy(article)
        no_phrases["sentenceAnalysis"][first]["phrases"] = []
        with self.assertRaises(ValueError):
            catalog.check(no_phrases)

        no_plain = copy.deepcopy(article)
        no_plain["sentenceAnalysis"][first]["plainExplain"] = ""
        with self.assertRaises(ValueError):
            catalog.check(no_plain)

    def test_empty_knowledge_article_is_read_only_after_manual_mark(self):
        article = json.loads((studio.ROOT / ".agents/skills/english-reading-studio/references/article-example.json").read_text())
        article.update(id="knowledge-test-no-questions", knowledgeCourse="ai", exam={"type": "other"}, questions=[],
                       authorship={"assistant": "Test writer"})
        path = self.session.parent / "knowledge.json"
        path.write_text(json.dumps(article), encoding="utf-8")
        course_dir = Path(self.temp.name) / "courses" / "ai"
        course_dir.mkdir(parents=True)
        (course_dir / "catalog.json").write_text(json.dumps({"stages": [{"lessons": [
            {"number": 1, "articleId": article["id"], "title": article["title"]}]}]}))
        (course_dir / "PLAN.md").write_text("Test plan")

        with patch.object(studio, "COURSES_DIR", course_dir.parent):
            with patch("sys.argv", ["reading_catalog.py", str(path)]), patch.object(catalog, "SITE", self.base), redirect_stdout(io.StringIO()):
                catalog.main()
            row = next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == article["id"])
            self.assertEqual((row["answered"], row["total"], row["complete"], row["isRead"]), (0, 0, False, False))
            self.assertEqual(self.request("/api/knowledge/ai")[1]["stages"][0]["lessons"][0]["status"], "ready")
            self.assertEqual(self.request("/api/history/open", {"sessionId": article["id"], "currentSessionId": "current"})[0], 200)
            current = self.request("/api/session")[1]
            self.assertEqual((current["questions"], current["answers"]), ([], {}))
            self.assertNotIn("completedAt", current)
            self.assertEqual(self.request("/api/history/update", {"sessionId": article["id"], "isRead": True})[0], 200)
            self.assertEqual(self.request("/api/knowledge/ai")[1]["stages"][0]["lessons"][0]["status"], "completed")
            self.assertEqual(self.request("/api/session")[1]["answers"], {})
            self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": article["id"]})[0], 200)
            self.assertEqual(self.request("/api/history/open", {"sessionId": article["id"], "currentSessionId": "current"})[0], 200)
            row = next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == article["id"])
            self.assertTrue(row["isRead"])
            self.assertTrue(row["readAt"])
            self.assertEqual(self.request("/api/history/update", {"sessionId": article["id"], "isRead": False})[0], 200)
            self.assertEqual(self.request("/api/knowledge/ai")[1]["stages"][0]["lessons"][0]["status"], "ready")
            self.assertFalse(self.events.exists())

    def test_archived_original_survives_unavailable_source(self):
        snapshot = sample("current")
        snapshot.update({"source": {"liveUrl": "https://example.invalid/source"}, "sourceSnapshot": True})
        studio.save_history(snapshot)
        placeholder = sample("current")
        placeholder["paragraphs"] = []
        placeholder["source"] = snapshot["source"]
        placeholder["questions"][0]["prompt"] = "dynamic placeholder"
        self.session.write_text(json.dumps(placeholder), encoding="utf-8")
        with patch.object(studio, "hydrate_session", side_effect=RuntimeError("offline")):
            status, loaded = self.request("/api/session")
        self.assertEqual(status, 200)
        self.assertEqual(loaded["paragraphs"][0]["sentences"][0]["html"], "Hello world.")
        self.assertEqual(loaded["questions"][0]["prompt"], "Question")

    def test_newest_added_order_does_not_change_when_old_work_is_updated(self):
        document = {**sample("newest"), "queued": True, "addedAt": "2090-01-01T08:00:00+08:00"}
        (self.readings / "newest.json").write_text(json.dumps(document), encoding="utf-8")
        before = self.request("/api/history")[1]["articles"]
        self.assertEqual(before[0]["id"], "newest")
        original_dates = {row["id"]: row["addedAt"] for row in before}
        self.request("/api/answer", {"sessionId": "current", "questionIndex": 0, "chosenIndex": 0})
        self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})
        after = self.request("/api/history")[1]["articles"]
        self.assertEqual(after[0]["id"], "newest")
        self.assertEqual({row["id"]: row["addedAt"] for row in after}, original_dates)

    def test_personal_read_status_and_categories_survive_reload_without_changing_answers(self):
        before = self.session.read_bytes()
        status, data = self.request("/api/history/categories", {"name": "  精读复习  "})
        self.assertEqual(status, 200, data)
        category = data["category"]
        duplicate = self.request("/api/history/categories", {"name": "精读复习"})[1]
        self.assertEqual(duplicate["category"], category)
        self.assertEqual(len(duplicate["categories"]), 1)
        update = self.request("/api/history/update", {"sessionId": "current", "isRead": True, "categoryIds": [category["id"]]})
        self.assertEqual(update[0], 200, update)
        row = next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "current")
        self.assertTrue(row["isRead"])
        self.assertEqual(row["answered"], 0)
        self.assertEqual(row["categoryIds"], [category["id"]])
        self.assertEqual(self.session.read_bytes(), before)
        self.assertEqual(self.request("/api/history/update", {"sessionId": "old", "isRead": False})[0], 200)
        self.assertTrue(next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "old")["isRead"],
                        "completed articles must remain read even when an older manual unread flag exists")
        self.assertEqual(self.request("/api/history/update", {"sessionId": "old", "isRead": "true"})[0], 400)
        self.assertEqual(self.request("/api/history/update", {"sessionId": "old", "categoryIds": ["missing"]})[0], 400)

    def test_finishing_automatically_marks_an_unread_article_read(self):
        self.request("/api/history/update", {"sessionId": "current", "isRead": False})
        self.assertFalse(next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "current")["isRead"])
        self.request("/api/answer", {"sessionId": "current", "questionIndex": 0, "chosenIndex": 0})
        self.assertTrue(next(row for row in self.request("/api/history")[1]["articles"] if row["id"] == "current")["isRead"])

    def test_delete_restore_preserves_article_and_related_learning_files(self):
        self.request("/api/history")
        article_before = studio.history_path("old").read_bytes()
        sidecars = []
        for filename in ("reading_ink.json", "reading_marks.json", "listening_state.json", "events.jsonl"):
            path = self.session.parent / filename
            path.write_text('{"saved":"untouched"}\n', encoding="utf-8")
            sidecars.append((path, path.read_bytes()))
        data = self.request("/api/history/delete", {"sessionId": "old", "currentSessionId": "current"})
        self.assertEqual(data[0], 200, data)
        self.assertNotIn("old", [row["id"] for row in data[1]["articles"]])
        self.assertEqual(data[1]["deletedArticles"][0]["id"], "old")
        self.assertEqual(self.request("/api/history/open", {"sessionId": "old", "currentSessionId": "current"})[0], 410)
        for _ in range(2):
            self.assertNotIn("old", [row["id"] for row in self.request("/api/history")[1]["articles"]])
        restored = self.request("/api/history/restore", {"sessionId": "old", "currentSessionId": "current"})
        self.assertEqual(restored[0], 200, restored)
        self.assertEqual(next(row for row in restored[1]["articles"] if row["id"] == "old")["answered"], 1)
        self.assertEqual(studio.history_path("old").read_bytes(), article_before)
        for path, content in sidecars:
            self.assertEqual(path.read_bytes(), content)

    def test_deleting_current_switches_safely_and_deleted_last_article_stays_recoverable(self):
        removed = self.request("/api/history/delete", {"sessionId": "current", "currentSessionId": "current"})
        self.assertEqual(removed[0], 200, removed)
        self.assertTrue(removed[1]["switched"])
        self.assertEqual(self.request("/api/session")[1]["id"], "old")
        self.assertEqual(self.request("/api/answer", {"sessionId": "current", "questionIndex": 0, "chosenIndex": 0})[0], 409)
        self.assertEqual(self.request("/api/history/delete", {"sessionId": "old", "currentSessionId": "current"})[0], 400)
        final = self.request("/api/history/delete", {"sessionId": "old", "currentSessionId": "old"})
        self.assertEqual(final[0], 200, final)
        self.assertFalse(final[1]["switched"])
        self.assertEqual(self.request("/api/history")[1]["articles"], [])
        self.assertEqual(len(final[1]["deletedArticles"]), 2)
        self.assertEqual(self.request("/api/history/restore", {"sessionId": "current", "currentSessionId": "old"})[0], 200)
        self.assertEqual(self.request("/api/history/open", {"sessionId": "current", "currentSessionId": "old"})[0], 200)

    def test_analysis_overrides_keep_legacy_steps_and_original_sentence(self):
        document = sample("current")
        document["paragraphs"][0]["sentences"].append({"sid": "s2", "html": "Another sentence."})
        document["sentenceAnalysis"] = {
            "s1": {"translation": "旧译文", "grammar": [{"label": "旧", "body": "旧说明"}]},
            "s2": {"translation": "另一句", "grammar": []},
        }
        extra = self.session.parent / "analysis.json"
        extra.write_text(json.dumps({"current": {
            "s1": {"translation": "新译文", "readingSteps": [{"en": "Hello", "zh": "你好"}],
                   "grammar": [{"label": "重点", "focus": "Hello", "body": "问候"}]},
            "s2": [{"en": "Another", "zh": "另一个"}],
        }}, ensure_ascii=False), encoding="utf-8")
        with patch.object(studio, "ANALYSIS_EXTRA_FILE", extra):
            loaded = studio.loaded_session(document)
        self.assertEqual(loaded["paragraphs"][0]["sentences"][0]["html"], "Hello world.")
        self.assertEqual(loaded["sentenceAnalysis"]["s1"]["translation"], "新译文")
        self.assertEqual(loaded["sentenceAnalysis"]["s1"]["grammar"][0]["focus"], "Hello")
        self.assertEqual(loaded["sentenceAnalysis"]["s2"]["readingSteps"][0]["en"], "Another")


if __name__ == "__main__":
    unittest.main()
