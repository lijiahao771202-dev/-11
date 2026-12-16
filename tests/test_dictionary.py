import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

from reading_studio_local import Handler


class DictionaryApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/api/dictionary?"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def lookup(self, word):
        try:
            response = urlopen(self.url + urlencode({"word": word}), timeout=3)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def test_unmarked_word_has_chinese_definition(self):
        status, result = self.lookup("Persuasion")
        self.assertEqual(status, 200)
        self.assertIn("说服", result["translation"])
        self.assertTrue(result["phonetic"])

    def test_inflected_word_can_show_its_base_form(self):
        status, result = self.lookup("persuading")
        self.assertEqual(status, 200)
        self.assertEqual(result["lemma"]["word"], "persuade")
        self.assertIn("说服", result["lemma"]["translation"])

    def test_possessive_can_show_the_base_word(self):
        status, result = self.lookup("organization’s")
        self.assertEqual(status, 200)
        self.assertEqual(result["lemma"]["word"], "organization")
        self.assertIn("组织", result["lemma"]["translation"])
        self.assertIn("所有格", result["translation"])

    def test_missing_word_has_a_clear_not_found_response(self):
        status, result = self.lookup("nonexistentasdasdasdasd")
        self.assertEqual(status, 404)
        self.assertIn("未找到", result["error"])

    def test_input_is_limited_to_a_single_word(self):
        status, result = self.lookup("one two")
        self.assertEqual(status, 400)
        self.assertIn("单词", result["error"])


if __name__ == "__main__":
    unittest.main()
