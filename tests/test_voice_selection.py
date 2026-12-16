import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode
from urllib.request import urlopen

import reading_listening
from reading_studio_local import Handler


PARAGRAPH = {"label": "P1", "sentences": [{"sid": "s1", "html": "A beautiful day."}]}
AVA = "en-US-AvaNeural"
JENNY = "en-US-JennyNeural"


class VoiceSelectionTests(unittest.TestCase):
    def test_audio_cache_is_separate_for_each_voice_and_keeps_old_default(self):
        self.assertEqual(reading_listening.audio_key(PARAGRAPH), reading_listening.audio_key(PARAGRAPH, JENNY))
        self.assertNotEqual(reading_listening.audio_key(PARAGRAPH, JENNY), reading_listening.audio_key(PARAGRAPH, AVA))
        with self.assertRaises(ValueError):
            reading_listening.audio_key(PARAGRAPH, "not-a-voice")

    def test_state_preserves_voice_and_word_positions(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(reading_listening, "STATE_FILE", Path(tmp) / "state.json"):
            state = {"voice": AVA, "positions": {"P1": 1.5}, "positionWords": {"P1": 2}, "positionVoices": {"P1": AVA}}
            saved = reading_listening.save_state("sample", state, [PARAGRAPH])
            self.assertEqual(saved["voice"], AVA)
            self.assertEqual(saved["positionWords"], {"P1": 2})
            self.assertEqual(saved["positionVoices"], {"P1": AVA})
            with self.assertRaises(ValueError):
                reading_listening.save_state("sample", {"voice": "not-a-voice"}, [PARAGRAPH])

    def test_cloze_state_round_trip_keeps_scope_phrase_draft_and_legacy_answers(self):
        paragraphs = [PARAGRAPH, {"label": "P2", "sentences": [{"sid": "s2", "html": "Do it again."}]}]
        state = {"cloze": {
            "P1": {"kind": "phrase", "scope": "sentence", "targetSid": "s1", "percentage": 60,
                   "responses": {"2-15": "beautiful day"}, "hoverAnswers": True},
            "P2": {"responses": {"0": "Do"}, "targetSid": "s1"},
        }}
        with tempfile.TemporaryDirectory() as tmp, patch.object(reading_listening, "STATE_FILE", Path(tmp) / "state.json"):
            reading_listening.save_state("sample", state, paragraphs)
            cloze = reading_listening.read_state("sample")["cloze"]
            for field, value in state["cloze"]["P1"].items():
                self.assertEqual(cloze["P1"][field], value)
            self.assertEqual(cloze["P2"]["responses"], {"0": "Do"})
            self.assertEqual(cloze["P2"]["scope"], "paragraph")
            self.assertEqual(cloze["P2"]["kind"], "random")
            self.assertEqual(cloze["P2"]["targetSid"], "")

    def test_pronunciation_accepts_a_single_word_and_valid_voice(self):
        with patch.object(reading_listening, "ensure_utterance", return_value=Path("cached.mp3")) as generate:
            self.assertEqual(reading_listening.ensure_pronunciation("on-board", AVA), Path("cached.mp3"))
            generate.assert_called_once_with("on-board", AVA)
        with self.assertRaises(ValueError):
            reading_listening.ensure_pronunciation("two words", JENNY)
        with self.assertRaises(ValueError):
            reading_listening.ensure_pronunciation("hello", "not-a-voice")

    def test_pronunciation_endpoint_serves_audio_for_chosen_voice(self):
        with tempfile.TemporaryDirectory() as tmp:
            audio = Path(tmp) / "word.mp3"
            audio.write_bytes(b"sample audio")
            with patch("reading_studio_local.ensure_pronunciation", return_value=audio, create=True) as generate:
                server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    query = urlencode({"word": "beautiful", "voice": AVA})
                    with urlopen(f"http://127.0.0.1:{server.server_port}/api/pronunciation?{query}", timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(), "audio/mpeg")
                        self.assertEqual(response.read(), b"sample audio")
                    generate.assert_called_once_with("beautiful", AVA)
                finally:
                    server.shutdown()
                    server.server_close()
                    thread.join()


if __name__ == "__main__":
    unittest.main()
