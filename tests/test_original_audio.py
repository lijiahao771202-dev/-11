import copy
import json
import tempfile
import threading
import unittest
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.request import build_opener, ProxyHandler

import reading_catalog
import reading_listening
import reading_studio_local as studio

ROOT = Path(__file__).resolve().parents[1]
LESSON = ROOT / 'readings/bc-a2-changing-a-meeting-time.json'


class OriginalRecordingTests(unittest.TestCase):
    def test_official_lesson_validates_and_preserves_verified_answers(self):
        lesson = json.loads(LESSON.read_text())
        self.assertEqual(reading_catalog.check(lesson), (16, 6))
        self.assertEqual([q['answerIndex'] for q in lesson['questions']], [1, 1, 0, 0, 1, 2])
        invalid = copy.deepcopy(lesson)
        invalid['paragraphs'].append(copy.deepcopy(invalid['paragraphs'][0]))
        with self.assertRaisesRegex(ValueError, '完整原站录音'):
            reading_catalog.check(invalid)

    def test_recording_has_no_fabricated_voice_or_timings(self):
        lesson = json.loads(LESSON.read_text())
        result = reading_listening.original_audio_manifest(lesson, lesson['paragraphs'][0])
        self.assertEqual(result['audioUrl'], lesson['originalAudio']['url'])
        self.assertEqual(result['kind'], 'original-recording')
        self.assertIsNone(result['voice'])
        self.assertEqual(result['words'], [])
        self.assertEqual(result['sentences'], [])
        self.assertIsNone(reading_listening.original_audio_manifest({}, {'label': 'P1'}))
        for change in ({'url': 'file:///etc/passwd'}, {'paragraph': 'P2'}, {'url': 'https://name:secret@example.org/audio.mp3'}):
            invalid = copy.deepcopy(lesson)
            invalid['originalAudio'].update(change)
            with self.assertRaises(ValueError):
                reading_listening.original_audio_manifest(invalid, invalid['paragraphs'][0])

    def test_recording_endpoint_never_calls_tts(self):
        lesson = json.loads(LESSON.read_text())
        with tempfile.TemporaryDirectory() as tmp:
            session_file = Path(tmp) / 'session.json'
            session_file.write_text(json.dumps(lesson))
            with patch.object(studio, 'SESSION_FILE', session_file), patch.object(studio, 'loaded_session', side_effect=lambda x: x), patch.object(studio, 'ensure_audio', side_effect=AssertionError('must not generate TTS')):
                server = ThreadingHTTPServer(('127.0.0.1', 0), studio.Handler)
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    opener = build_opener(ProxyHandler({}))
                    url = f'http://127.0.0.1:{server.server_port}/api/listening?sessionId={lesson["id"]}&paragraph=P1&voice=en-US-JennyNeural'
                    with opener.open(url, timeout=3) as response:
                        result = json.load(response)
                    self.assertEqual(result['kind'], 'original-recording')
                    self.assertEqual(result['audioUrl'], lesson['originalAudio']['url'])
                finally:
                    server.shutdown()
                    server.server_close()
                    thread.join()


if __name__ == '__main__':
    unittest.main()
