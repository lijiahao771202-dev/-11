import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import reading_studio_local as studio


class TranslationPracticeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.practice = root / "practice.json"
        self.progress = root / "progress.json"
        self.session = root / "session.json"
        self.sets = root / "sets"
        self.archive = root / "archive.json"
        self.sets.mkdir()
        self.session.write_text('{"id":"existing-article"}', encoding="utf-8")
        self.practice.write_text(json.dumps({
            "id": "practice-one", "title": "回译练习",
            "questions": [
                {"id": "q1", "english": "Hello.", "chinese": "你好。", "hints": ["提示"]},
                {"id": "q2", "english": "Goodbye.", "chinese": "再见。", "hints": []},
            ],
        }, ensure_ascii=False), encoding="utf-8")
        self.patchers = [
            patch.object(studio, "TRANSLATION_PRACTICE_FILE", self.practice),
            patch.object(studio, "TRANSLATION_PROGRESS_FILE", self.progress),
            patch.object(studio, "SESSION_FILE", self.session),
            patch.object(studio, "TRANSLATION_SETS_DIR", self.sets),
            patch.object(studio, "TRANSLATION_ARCHIVE_FILE", self.archive),
        ]
        for patcher in self.patchers:
            patcher.start()
        self.server = studio.ReadingHTTPServer(("127.0.0.1", 0), studio.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/api/translation-practice"
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        for patcher in reversed(self.patchers):
            patcher.stop()
        self.temp.cleanup()

    def request(self, data=None, origin=None, path=None):
        headers = {"Content-Type": "application/json"}
        if data is not None:
            headers["Origin"] = origin or self.origin
        request = Request(self.origin + path if path else self.url, data=None if data is None else json.dumps(data).encode(), headers=headers)
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    def test_two_stage_draft_partial_updates_and_reset(self):
        payload = {"practiceId": "practice-one", "questionId": "q1"}
        status, data = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(data["state"], {})
        self.assertEqual(data["questions"][0]["english"], "Hello.")
        status, data = self.request({**payload, "chineseText": "你好", "chineseRevealed": True})
        self.assertEqual(status, 200)
        self.assertEqual(data["state"]["stage"], 1)
        status, data = self.request({**payload, "stage": 2, "englishText": "Hello", "hintsUsed": 1})
        self.assertEqual(status, 200)
        self.assertEqual(data["state"]["chineseText"], "你好")
        self.assertTrue(data["state"]["chineseRevealed"])
        self.assertEqual(data["state"]["englishText"], "Hello")
        self.assertEqual(self.request()[1]["state"]["q1"], data["state"])
        status, data = self.request({**payload, "stage": 1, "chineseText": "", "englishText": "",
                                     "chineseRevealed": False, "revealed": False, "hintsUsed": 0})
        self.assertEqual(status, 200)
        self.assertEqual(data["state"]["chineseText"], "")
        self.assertEqual(data["state"]["stage"], 1)
        self.assertEqual(self.session.read_text(encoding="utf-8"), '{"id":"existing-article"}')

    def test_validation_and_untrusted_origin(self):
        base = {"practiceId": "practice-one", "questionId": "q1"}
        for payload in (
            {**base, "stage": 3}, {**base, "stage": True}, {**base, "revealed": 1},
            {**base, "hintsUsed": 2}, {**base, "englishText": "x" * 2001},
            {**base, "unknown": "x"}, {**base, "practiceId": "old", "stage": 2},
            {**base, "questionId": "missing", "stage": 2},
        ):
            self.assertEqual(self.request(payload)[0], 400)
        self.assertEqual(self.request({**base, "stage": 2}, origin="https://example.com")[0], 403)
        self.assertFalse(self.progress.exists())

    def test_concurrent_question_updates_do_not_overwrite_each_other(self):
        def save(number):
            return self.request({"practiceId": "practice-one", "questionId": f"q{number}",
                                 "chineseText": f"答案{number}"})
        with ThreadPoolExecutor(max_workers=2) as executor:
            result = list(executor.map(save, (1, 2)))
        self.assertTrue(all(code == 200 for code, _ in result))
        state = self.request()[1]["state"]
        self.assertEqual(state["q1"]["chineseText"], "答案1")
        self.assertEqual(state["q2"]["chineseText"], "答案2")

    def test_sets_and_two_stage_grades_persist_independently(self):
        other = {"id": "real-set", "title": "真题", "level": "CET-4", "source": {"kind": "真题"},
                 "questions": [{"id": "q1", "english": "Good morning.", "chinese": "早上好。", "hints": []}]}
        (self.sets / "real-set.json").write_text(json.dumps(other), encoding="utf-8")
        status, listing = self.request(path="/api/backtranslation/sets")
        self.assertEqual(status, 200)
        self.assertEqual(listing["stats"]["setCount"], 2)
        old = next(item for item in listing["sets"] if item["id"] == "practice-one")
        self.assertEqual(old["source"]["kind"], "自拟练习")
        self.assertEqual(self.request(path="/api/backtranslation/set?id=../private")[0], 400)
        base = {"practiceId": "real-set", "questionId": "q1"}
        with patch.object(studio, "build_opener", side_effect=AssertionError("should not contact AI")):
            for stage, key, text in ((1, "chineseText", "早安"), (2, "englishText", "Morning!")):
                self.assertEqual(self.request({**base, key: text}, path="/api/backtranslation/progress")[0], 200)
                status, result = self.request({**base, "stage": stage, "text": text}, path="/api/backtranslation/grade")
                self.assertEqual(status, 200)
                self.assertEqual(result["feedback"]["submittedText"], text)
                if stage == 2:
                    self.assertEqual(result["feedback"]["sourceChinese"], "早安")
        listing = self.request(path="/api/backtranslation/sets")[1]
        self.assertEqual(listing["stats"]["completedCount"], 1)
        self.assertEqual(listing["stats"]["gradedCount"], 2)
        state = self.request(path="/api/backtranslation/set?id=real-set")[1]["state"]["q1"]
        self.assertEqual(len(state["gradeHistory"]), 2)
        self.request({**base, "chineseText": "早上好"}, path="/api/backtranslation/progress")
        state = self.request(path="/api/backtranslation/set?id=real-set")[1]["state"]["q1"]
        self.assertEqual(state["gradeHistory"][1]["sourceChinese"], "早安")
        self.assertNotIn("englishFeedback", state)
        self.request({**base, "chineseText": "早安"}, path="/api/backtranslation/progress")
        self.request({**base, "englishText": "Good morning."}, path="/api/backtranslation/progress")
        state = self.request(path="/api/backtranslation/set?id=real-set")[1]["state"]["q1"]
        self.assertNotIn("englishFeedback", state)
        self.assertNotIn("chineseFeedback", state)
        self.assertEqual(len(state["gradeHistory"]), 2)
        self.assertEqual(self.request()[1]["state"], {})

    def test_stale_feedback_is_not_saved_and_service_errors_are_safe(self):
        base = {"practiceId": "practice-one", "questionId": "q1"}
        self.request({**base, "chineseText": "你好"}, path="/api/backtranslation/progress")
        sample = {"summary": "正确", "strengths": [], "issues": [], "corrected": "你好", "suggestions": []}
        def changed(*args):
            self.request({**base, "chineseText": "改过"}, path="/api/backtranslation/progress")
            self.request({**base, "chineseText": "你好"}, path="/api/backtranslation/progress")
            return sample
        with patch.object(studio, "grade_translation", side_effect=changed):
            status, data = self.request({**base, "stage": 1, "text": "你好"}, path="/api/backtranslation/grade")
        self.assertEqual(status, 400)
        self.assertIn("答案已改变", data["error"])
        self.assertNotIn("gradeHistory", self.request()[1]["state"]["q1"])
        with patch.object(studio, "grade_translation", side_effect=RuntimeError("批改服务暂时不可用，请稍后重试。")):
            self.assertEqual(self.request({**base, "stage": 1, "text": "你好"}, path="/api/backtranslation/grade")[0], 503)

    def test_offline_comparison_spelling_and_alternatives(self):
        question = {"english": "I've come to realise how little I know.", "chinese": "我逐渐意识到自己知道得多么少。"}
        chinese = studio.grade_translation(question, 1, "我慢慢发现知道得不多。")
        self.assertIn("无法判断", chinese["summary"])
        self.assertEqual(chinese["issues"], [])
        self.assertEqual(chinese["corrected"], "")
        exact = studio.grade_translation(question, 2, "I’ve COME to realise how little I know!")
        self.assertEqual(exact["issues"], [])
        self.assertTrue(exact["strengths"])
        typo = studio.grade_translation(question, 2, "I've come to realie how little I know.")
        self.assertIn("realie", typo["issues"][0])
        self.assertIn("realise", typo["issues"][0])
        self.assertIn("可能", typo["issues"][0])
        self.assertIn("不判断语义或语法", typo["summary"])
        alternative = studio.grade_translation({"english": "I like books.", "chinese": "我喜欢书。"}, 2, "I love books.")
        self.assertIn("不同表达也可能正确", alternative["summary"])
        self.assertIn("用词与原句不同", alternative["issues"][0])
        self.assertNotIn("错误", "".join(alternative["issues"]))
        self.assertEqual(alternative["corrected"], "")
        missing = studio.grade_translation(question, 2, "I've come to realise I know.")
        self.assertIn("how little", missing["issues"][0])
        added = studio.grade_translation(question, 2, "I've certainly come to realise how little I know.")
        self.assertIn("certainly", added["issues"][0])
        phrase = studio.grade_translation({"english": "I enjoy good books.", "chinese": "我喜欢好书。"}, 2, "I like interesting novels.")
        self.assertIn("enjoy good books", phrase["issues"][0])
        self.assertIn("like interesting novels", phrase["issues"][0])
        long_word = "a" * 120
        long = studio.grade_translation({"english": "I go.", "chinese": "我去。"}, 2, "I " + long_word + " go.")
        self.assertIn("…", long["issues"][0])
        self.assertNotIn(long_word, long["issues"][0])
        empty = studio.grade_translation(question, 2, "。")
        self.assertIn("没有找到", empty["summary"])

    def test_second_stage_requires_chinese_and_rejects_stale_source(self):
        base = {"practiceId": "practice-one", "questionId": "q1"}
        self.request({**base, "englishText": "Hello"}, path="/api/backtranslation/progress")
        request = {**base, "stage": 2, "text": "Hello"}
        status, data = self.request(request, path="/api/backtranslation/grade")
        self.assertEqual(status, 400)
        self.assertIn("先写下中文", data["error"])
        self.request({**base, "chineseText": "你好"}, path="/api/backtranslation/progress")
        sample = {"summary": "对照", "strengths": [], "issues": [], "corrected": "", "suggestions": []}
        def change_source(*args):
            self.request({**base, "chineseText": "您好"}, path="/api/backtranslation/progress")
            self.request({**base, "chineseText": "你好"}, path="/api/backtranslation/progress")
            return sample
        with patch.object(studio, "grade_translation", side_effect=change_source):
            status, data = self.request(request, path="/api/backtranslation/grade")
        self.assertEqual(status, 400)
        self.assertIn("中文译文已改变", data["error"])
        self.assertNotIn("gradeHistory", self.request()[1]["state"]["q1"])

    def test_history_dates_require_recorded_evidence(self):
        status, listing = self.request(path="/api/backtranslation/sets")
        self.assertEqual(status, 200)
        old = listing["sets"][0]
        self.assertEqual((old["createdAt"], old["updatedAt"], old["completedAt"]), ("", "", ""))
        practice = json.loads(self.practice.read_text())
        practice["importedAt"] = "2026-12-01T09:00:00+08:00"
        self.practice.write_text(json.dumps(practice), encoding="utf-8")
        self.progress.write_text(json.dumps({"practices": {"practice-one": {
            "q1": {"updatedAt": "2026-12-04T00:00:00Z", "gradeHistory": [
                {"stage": 1, "gradedAt": "2026-12-02T09:00:00+08:00"},
                {"stage": 2, "gradedAt": "2026-12-02T10:00:00+08:00"},
                {"stage": 2, "gradedAt": "2026-12-03T10:00:00+08:00"}]},
            "q2": {"gradeHistory": [{"stage": 1, "gradedAt": "2026-12-02T11:00:00+08:00"},
                                    {"stage": 2, "gradedAt": "2026-12-02T12:00:00+08:00"}]},
        }}}), encoding="utf-8")
        old = self.request(path="/api/backtranslation/sets")[1]["sets"][0]
        self.assertEqual(old["createdAt"], "2026-12-01T09:00:00+08:00")
        self.assertEqual(old["createdAtSource"], "imported")
        self.assertEqual(old["updatedAt"], "2026-12-04T08:00:00+08:00")
        self.assertEqual(old["completedAt"], "2026-12-02T12:00:00+08:00")
        progress = json.loads(self.progress.read_text())
        del progress["practices"]["practice-one"]["q2"]["gradeHistory"][1]["gradedAt"]
        self.progress.write_text(json.dumps(progress), encoding="utf-8")
        old = self.request(path="/api/backtranslation/sets")[1]["sets"][0]
        self.assertEqual(old["completedCount"], 2)
        self.assertEqual(old["completedAt"], "")

    def test_delete_and_restore_new_and_legacy_sets_preserves_all_data(self):
        other = {"id": "real-set", "title": "真题", "level": "CET-4", "source": {"kind": "真题"},
                 "questions": [{"id": "q1", "english": "Good morning.", "chinese": "早上好。", "hints": []}]}
        other_file = self.sets / "real-set.json"
        other_file.write_text(json.dumps(other), encoding="utf-8")
        session_before = self.session.read_bytes()
        for practice_id, path in (("practice-one", self.practice), ("real-set", other_file)):
            with self.subTest(practice_id=practice_id):
                base = {"practiceId": practice_id, "questionId": "q1"}
                self.request({**base, "chineseText": "自己的中文"}, path="/api/backtranslation/progress")
                self.request({**base, "stage": 1, "text": "自己的中文"}, path="/api/backtranslation/grade")
                self.request({**base, "englishText": "My English."}, path="/api/backtranslation/progress")
                self.request({**base, "stage": 2, "text": "My English."}, path="/api/backtranslation/grade")
                original, progress_before = path.read_bytes(), self.progress.read_bytes()
                status, result = self.request({"practiceId": practice_id}, path="/api/backtranslation/delete")
                self.assertEqual(status, 200)
                self.assertTrue(result["ok"])
                self.assertNotIn(practice_id, {item["id"] for item in result["sets"]})
                trashed = next(item for item in result["trash"] if item["id"] == practice_id)
                self.assertTrue(trashed["deletedAt"])
                self.assertEqual(trashed["gradedCount"], 2)
                self.assertEqual(self.request(path=f"/api/backtranslation/set?id={practice_id}")[0], 400)
                self.assertEqual(self.request({**base, "chineseText": "旧页改写"}, path="/api/backtranslation/progress")[0], 400)
                self.assertEqual(self.request({**base, "stage": 2, "text": "My English."}, path="/api/backtranslation/grade")[0], 400)
                if practice_id == "practice-one":
                    self.assertEqual(self.request()[0], 400)
                self.assertEqual(path.read_bytes(), original)
                self.assertEqual(self.progress.read_bytes(), progress_before)
                status, restored = self.request({"practiceId": practice_id}, path="/api/backtranslation/restore")
                self.assertEqual(status, 200)
                self.assertIn(practice_id, {item["id"] for item in restored["sets"]})
                self.assertNotIn(practice_id, {item["id"] for item in restored["trash"]})
                state = self.request(path=f"/api/backtranslation/set?id={practice_id}")[1]["state"]["q1"]
                self.assertEqual(state["englishText"], "My English.")
                self.assertEqual(len(state["gradeHistory"]), 2)
                self.assertEqual(self.progress.read_bytes(), progress_before)
                self.assertEqual(self.session.read_bytes(), session_before)

    def test_archive_rejects_untrusted_requests_and_inflight_checks(self):
        base = {"practiceId": "practice-one", "questionId": "q1"}
        for route in ("/api/backtranslation/delete", "/api/backtranslation/restore"):
            self.assertEqual(self.request({"practiceId": "practice-one"}, origin="https://example.com", path=route)[0], 403)
            self.assertEqual(self.request({"practiceId": "../private"}, path=route)[0], 400)
            self.assertEqual(self.request({"practiceId": "practice-one", "extra": True}, path=route)[0], 400)
        self.assertFalse(self.archive.exists())
        self.request({**base, "chineseText": "你好"}, path="/api/backtranslation/progress")
        def delete_during_check(*args):
            self.assertEqual(self.request({"practiceId": "practice-one"}, path="/api/backtranslation/delete")[0], 200)
            return {"summary": "对照"}
        with patch.object(studio, "grade_translation", side_effect=delete_during_check):
            status, result = self.request({**base, "stage": 1, "text": "你好"}, path="/api/backtranslation/grade")
        self.assertEqual(status, 400)
        self.assertIn("回收站", result["error"])
        self.assertNotIn("gradeHistory", json.loads(self.progress.read_text())["practices"]["practice-one"]["q1"])

    def test_archive_write_failures_and_restore_conflicts_keep_data(self):
        before = self.practice.read_bytes()
        with patch.object(studio, "atomic_json", side_effect=OSError("disk full")):
            self.assertEqual(self.request({"practiceId": "practice-one"}, path="/api/backtranslation/delete")[0], 503)
        self.assertFalse(self.archive.exists())
        self.assertEqual(self.request(path="/api/backtranslation/sets")[1]["stats"]["setCount"], 1)
        self.assertEqual(self.request({"practiceId": "practice-one"}, path="/api/backtranslation/delete")[0], 200)
        archived = self.archive.read_bytes()
        changed = json.loads(before)
        changed["title"] = "外部更改"
        self.practice.write_text(json.dumps(changed), encoding="utf-8")
        status, result = self.request({"practiceId": "practice-one"}, path="/api/backtranslation/restore")
        self.assertEqual(status, 400)
        self.assertIn("未恢复或覆盖", result["error"])
        self.assertEqual(self.archive.read_bytes(), archived)
        self.assertEqual(json.loads(self.practice.read_text())["title"], "外部更改")
        self.practice.write_bytes(before)
        with patch.object(studio, "atomic_json", side_effect=OSError("disk full")):
            self.assertEqual(self.request({"practiceId": "practice-one"}, path="/api/backtranslation/restore")[0], 503)
        self.assertEqual(self.archive.read_bytes(), archived)
        self.assertEqual(self.practice.read_bytes(), before)
        self.assertEqual(self.request({"practiceId": "practice-one"}, path="/api/backtranslation/restore")[0], 200)


if __name__ == "__main__":
    unittest.main()
