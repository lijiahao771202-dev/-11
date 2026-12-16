import unittest

from knowledge_courses import _summarize_fluency


class KnowledgeSignalsTest(unittest.TestCase):
    def test_reading_behaviour_is_not_a_mastery_or_difficulty_verdict(self):
        rows = [
            {"_hasFluencyTelemetry": True, "difficultMarkCount": 0,
             "analysisOpenedCount": 6, "lookupCount": 12},
            {"_hasFluencyTelemetry": True, "difficultMarkCount": 1,
             "analysisOpenedCount": 4, "lookupCount": 8},
        ]
        result = _summarize_fluency(rows)
        self.assertEqual(result["articlesSampled"], 2)
        self.assertEqual(result["avgAnalysisOpened"], 5)
        self.assertEqual(result["avgLookups"], 10)
        self.assertIn("不能单独判断阅读难度或知识掌握程度", result["summary"])
        self.assertNotIn("建议稳住难度", result["summary"])

    def test_insufficient_evidence_is_not_interpreted_as_difficulty(self):
        result = _summarize_fluency([])
        self.assertEqual(result["signal"], "insufficient")
        self.assertIn("仅供参考", result["summary"])


if __name__ == "__main__":
    unittest.main()
