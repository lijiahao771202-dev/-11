import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import reading_studio_local as studio


class ReadingMarksTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_session, self.old_marks = studio.SESSION_FILE, getattr(studio, 'MARKS_FILE', None)
        studio.SESSION_FILE = Path(self.temp.name) / 'session.json'
        studio.MARKS_FILE = Path(self.temp.name) / 'marks.json'
        self.session = {'id': 'one', 'title': 'Fixture', 'paragraphs': [
            {'label': 'P1', 'sentences': [{'sid': 's1', 'html': 'Alpha beta gamma.'}]}
        ], 'questions': []}
        self.save_session()
        self.server = studio.ReadingHTTPServer(('127.0.0.1', 0), studio.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        studio.SESSION_FILE = self.old_session
        if self.old_marks is None:
            del studio.MARKS_FILE
        else:
            studio.MARKS_FILE = self.old_marks
        self.temp.cleanup()

    def save_session(self):
        studio.SESSION_FILE.write_text(json.dumps(self.session), encoding='utf-8')

    def request(self, path, body=None):
        request = Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                          headers={'Content-Type': 'application/json'})
        try:
            with urlopen(request, timeout=5) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    def test_validation_isolation_concurrent_add_and_delete(self):
        def add(index):
            return self.request('/api/reading-marks', {
                'sessionId': 'one', 'action': 'add',
                'mark': {'id': f'm{index}', 'label': 'P1', 'start': 0, 'end': 5, 'color': 'important'},
            })

        with ThreadPoolExecutor(max_workers=8) as executor:
            results = list(executor.map(add, range(12)))
        self.assertTrue(all(status == 200 for status, _ in results))
        status, data = self.request('/api/reading-marks?sessionId=one')
        self.assertEqual(status, 200)
        self.assertEqual(len(data['marks']), 12)
        self.assertEqual(add(0)[0], 200)
        self.assertEqual(len(self.request('/api/reading-marks?sessionId=one')[1]['marks']), 12)

        for mark in (
            {'id': 'bad', 'label': 'P1', 'start': 1, 'end': 5, 'color': 'important'},
            {'id': 'bad', 'label': 'P2', 'start': 0, 'end': 5, 'color': 'important'},
            {'id': 'bad', 'label': 'P1', 'start': 0, 'end': 999, 'color': 'important'},
            {'id': 'bad', 'label': 'P1', 'start': 0, 'end': 5, 'color': 'unknown'},
        ):
            self.assertEqual(self.request('/api/reading-marks', {'sessionId': 'one', 'action': 'add', 'mark': mark})[0], 400)
        self.assertEqual(self.request('/api/reading-marks', {'sessionId': 'two', 'action': 'delete', 'ids': ['m0']})[0], 409)
        status, data = self.request('/api/reading-marks', {'sessionId': 'one', 'action': 'delete', 'ids': ['m0']})
        self.assertEqual(status, 200)
        self.assertEqual(len(data['marks']), 11)
        self.assertNotIn('m0', [mark['id'] for mark in data['marks']])

        self.session['id'] = 'two'
        self.save_session()
        self.assertEqual(self.request('/api/reading-marks?sessionId=two')[1]['marks'], [])
        self.assertEqual(self.request('/api/reading-marks?sessionId=one')[0], 409)
        self.session['id'] = 'one'
        self.save_session()
        self.assertEqual(len(self.request('/api/reading-marks?sessionId=one')[1]['marks']), 11)

    def test_personal_notes_and_color_survive_article_changes(self):
        def action(name, **data):
            return self.request('/api/reading-marks', {'sessionId': 'one', 'action': name, **data})

        created_times = {}

        def assert_marks(actual, expected, message=None):
            content = []
            for item in actual:
                mark = dict(item)
                created = datetime.fromisoformat(mark.pop('createdAt'))
                updated = datetime.fromisoformat(mark.pop('updatedAt'))
                self.assertIsNotNone(created.tzinfo)
                self.assertIsNotNone(updated.tzinfo)
                self.assertLessEqual(created, updated)
                self.assertEqual(created_times.setdefault(mark['id'], created), created)
                content.append(mark)
            self.assertEqual(content, expected, message)

        anchor = {'id': 'my-highlight', 'label': 'P1', 'start': 0, 'end': 10, 'color': 'purple'}
        self.assertEqual(action('add', mark=anchor)[0], 200)
        text = '第一行\n<keep this as text>'
        assert_marks(action('note', mark={'id': anchor['id']}, note=text)[1]['marks'], [{**anchor, 'note': text}])
        self.assertEqual(action('note', mark={'id': anchor['id']}, note=42)[0], 400)
        assert_marks(action('add', mark=anchor)[1]['marks'], [{**anchor, 'note': text}], 'retrying the original highlight must keep its note')

        self.session['id'] = 'two'
        self.save_session()
        self.assertEqual(self.request('/api/reading-marks?sessionId=two')[1]['marks'], [])
        self.assertEqual(action('note', mark={'id': anchor['id']}, note='wrong article')[0], 409)
        self.session['id'] = 'one'
        self.save_session()
        self.assertEqual(self.request('/api/reading-marks?sessionId=one')[1]['marks'][0]['note'], text)
        assert_marks(action('delete', ids=[anchor['id']])[1]['marks'], [{**anchor, 'color': None, 'note': text}])
        self.assertEqual(action('note', mark={'id': anchor['id']}, note='')[1]['marks'], [])

        new = {**anchor, 'id': 'direct-note', 'color': 'green'}
        assert_marks(action('note', mark=new, note='直接记笔记')[1]['marks'], [{**new, 'note': '直接记笔记'}])
        assert_marks(action('note', mark={'id': new['id']}, note='更新')[1]['marks'], [{**new, 'note': '更新'}])
        assert_marks(action('note', mark={'id': new['id']}, note='')[1]['marks'], [new])


if __name__ == '__main__':
    unittest.main()
