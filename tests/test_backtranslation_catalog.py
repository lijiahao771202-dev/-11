import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import backtranslation_catalog as catalog


class CatalogTest(unittest.TestCase):
    def test_check_import_and_reject_duplicates(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = {"kind": "past-paper", "materialLabel": "CET-4", "path": "source.pdf", "page": "7"}
            item = {"id": "set-1", "title": "真题回译", "level": "CET-4", "source": source,
                    "questions": [{"id": "q1", "english": "Hello.", "chinese": "你好。",
                                   "explanation": "问候语", "hints": [], "source": source}]}
            draft = root / "draft.json"
            draft.write_text(json.dumps(item), encoding="utf-8")
            with patch.object(catalog, "SETS", root / "sets"), patch.object(catalog, "LEGACY", root / "legacy.json"), \
                    patch.object(catalog, "ARCHIVE", root / "archive.json"):
                self.assertEqual(catalog.import_set(draft, True), ("set-1", 1))
                self.assertFalse((root / "sets").exists())
                catalog.import_set(draft)
                original = (root / "sets/set-1.json").read_text()
                imported = json.loads(original)
                self.assertEqual(imported["createdAt"], imported["importedAt"])
                self.assertIsNotNone(datetime.fromisoformat(imported["importedAt"]).tzinfo)
                self.assertNotIn("createdAt", json.loads(draft.read_text()))
                with self.assertRaises(ValueError):
                    catalog.import_set(draft)
                self.assertEqual((root / "sets/set-1.json").read_text(), original)
                (root / "archive.json").write_text(json.dumps({"practices": {"set-1": {}}}), encoding="utf-8")
                for check in (False, True):
                    with self.assertRaisesRegex(ValueError, "回收站.*恢复"):
                        catalog.import_set(draft, check)
                self.assertEqual((root / "sets/set-1.json").read_text(), original)
            item["questions"].append(item["questions"][0])
            with self.assertRaises(ValueError):
                catalog.validate(item)
            item["id"] = "../outside"
            with self.assertRaises(ValueError):
                catalog.validate(item)

    def test_optional_vocabulary_requires_nonempty_term_and_meaning(self):
        source = {"kind": "past-paper", "materialLabel": "CET-4", "path": "source.pdf", "page": "7"}
        question = {"id": "q1", "english": "Hello.", "chinese": "你好。",
                    "explanation": "问候语", "hints": [], "source": source}
        item = {"id": "set-1", "title": "真题回译", "level": "CET-4", "source": source,
                "questions": [question]}
        self.assertEqual(catalog.validate(item), "set-1")
        question["vocabulary"] = [{"term": "realise", "meaning": "意识到"}]
        self.assertEqual(catalog.validate(item), "set-1")
        for invalid in (None, "bad", ["realise"], [{}], [{"term": " ", "meaning": "意义"}],
                        [{"term": "word", "meaning": ""}], [{"term": "word", "meaning": 3}]):
            with self.subTest(vocabulary=invalid):
                question["vocabulary"] = invalid
                with self.assertRaises(ValueError):
                    catalog.validate(item)


if __name__ == "__main__":
    unittest.main()
