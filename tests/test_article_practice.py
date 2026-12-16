import copy
import hashlib
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import article_practice as ap
import backtranslation_catalog as catalog
import reading_studio_local as studio


class ArticlePracticeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / 'readings').mkdir()
        (self.root / 'sets').mkdir()
        self.source = {'kind':'article-adaptation', 'materialLabel':'Test article',
                       'path':'readings/article-one.json', 'page':'P1', 'sid':'s1',
                       'originalEnglish':'Other people may think differently.'}
        self.practice = {'id':'set-one','articleId':'article-one','title':'Article practice','level':'其他',
                         'modes':['backtranslation','dictation'],'requestedAt':'2026-12-16T13:00:00+08:00',
                         'learnerRationale':'User requested both; preserve may.', 'authorship':{'assistant':'Test'},
                         'source':self.source, 'questions':[{'id':'q1','english':"People may think differently.",
                         'chinese':'人们可能想得不一样。','hints':[], 'explanation':'may 表可能。',
                         'learningFocus':'may','adaptationReason':'Simplify subject, preserve uncertainty.', 'source':self.source}]}
        (self.root / 'readings/article-one.json').write_text(json.dumps({'id':'article-one','paragraphs':[
            {'sentences':[{'sid':'s1','html':'Other people may think <em>differently</em>.'}]}]}))
        (self.root / 'sets/set-one.json').write_text(json.dumps(self.practice))
        self.patchers=[patch.object(studio,'TRANSLATION_SETS_DIR',self.root/'sets'),
                       patch.object(studio,'TRANSLATION_PRACTICE_FILE',self.root/'absent.json'),
                       patch.object(studio,'TRANSLATION_ARCHIVE_FILE',self.root/'archive.json'),
                       patch.object(studio,'TRANSLATION_PROGRESS_FILE',self.root/'translation.json'),
                       patch.object(studio,'DICTATION_PROGRESS_FILE',self.root/'dictation.json'),
                       patch.object(catalog,'ROOT',self.root)]
        for p in self.patchers:p.start()
        self.server=studio.ReadingHTTPServer(('127.0.0.1',0),studio.Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.origin=f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.thread.join()
        for p in reversed(self.patchers):p.stop()
        self.temp.cleanup()

    def request(self,path,payload=None,origin=None):
        request=Request(self.origin+path, data=json.dumps(payload).encode() if payload is not None else None,
                        headers={'Content-Type':'application/json','Origin':origin or self.origin})
        try:
            with urlopen(request) as response:return response.status,json.load(response)
        except HTTPError as e:
            with e:return e.code,json.load(e)

    def test_link_requires_real_source_user_request_and_selected_modes(self):
        self.assertEqual(catalog.validate(self.practice),'set-one')
        for key,value in [('modes',[]),('modes',['invalid']),('articleId','absent'),('requestedAt','yesterday')]:
            data=copy.deepcopy(self.practice);data[key]=value
            with self.assertRaises(ValueError):catalog.validate(data)
        data=copy.deepcopy(self.practice);data['questions'][0]['source']['originalEnglish']='Wrong.'
        with self.assertRaisesRegex(ValueError,'originalEnglish'):catalog.validate(data)

    def test_independent_draft_check_history_and_stale_writer(self):
        base={'practiceId':'set-one','questionId':'q1','revision':0}
        code,data=self.request('/api/dictation/progress',{**base,'words':['PEOPLE','may','think','differently!']})
        self.assertEqual(code,200);self.assertEqual(data['state']['revision'],1)
        self.assertFalse((self.root/'translation.json').exists())
        code,_=self.request('/api/dictation/progress',{**base,'words':['stale']*4})
        self.assertEqual(code,409)
        code,data=self.request('/api/dictation/check',{**base,'revision':1})
        self.assertEqual(code,200);self.assertEqual(data['state']['feedback']['correctCount'],4)
        self.assertNotIn('revealed',data['state'])
        code,data=self.request('/api/dictation/progress',{**base,'revision':2,'words':['People','may','','differently']})
        self.assertNotIn('feedback',data['state']);self.assertEqual(len(data['state']['checkHistory']),1)
        code,data=self.request('/api/dictation/set?id=set-one')
        self.assertEqual(data['state']['q1']['words'][2],'')

    def test_audio_uses_adapted_sentence_and_requested_voice(self):
        sample=self.root/'sample.mp3';sample.write_bytes(b'audio-test')
        with patch.object(studio,'ensure_utterance',return_value=sample) as voice:
            with urlopen(self.origin+'/api/article-practice/audio?practiceId=set-one&questionId=q1&voice=en-US-JennyNeural') as response:
                self.assertEqual(response.read(),b'audio-test')
            voice.assert_called_once_with('People may think differently.','en-US-JennyNeural')

    def test_existing_hashed_history_can_supply_source_without_readings_file(self):
        (self.root/'reading_history').mkdir()
        name=hashlib.sha256(b'article-one').hexdigest()+'.json'
        (self.root/'readings/article-one.json').rename(self.root/'reading_history'/name)
        self.assertEqual(catalog.validate(self.practice),'set-one')

    def test_assistance_is_saved_as_used_and_redo_keeps_old_check(self):
        base={'practiceId':'set-one','questionId':'q1'}
        def save(revision,**patch):
            code,data=self.request('/api/dictation/progress',{**base,'revision':revision,**patch})
            self.assertEqual(code,200,data);return data['state']
        def check(revision):
            code,data=self.request('/api/dictation/check',{**base,'revision':revision})
            self.assertEqual(code,200,data);return data['state']
        state=save(0,ghostEnabled=True,ghostDelay=1500,wordHintCount=3,words=['People','may','think','differently'])
        state=check(state['revision'])
        self.assertFalse(state['feedback']['assisted'],'enabling without seeing a suffix is not assistance')
        state=save(state['revision'],hintLetters=[1,0,0,0],ghostShown=[0],ghostAccepted=[0],wordHints=[3],revealed=True,showChinese=True)
        state=save(state['revision'],ghostEnabled=False,revealed=False,showChinese=False)
        state=check(state['revision']);assistance=state['feedback']['assistance']
        self.assertTrue(state['feedback']['assisted'])
        self.assertTrue(assistance['answerViewed']);self.assertTrue(assistance['chineseViewed'])
        self.assertEqual(assistance['hintLetters'],[1,0,0,0]);self.assertEqual(assistance['ghostAccepted'],[0])
        self.assertEqual(assistance['wordHints'],[3])
        state=save(state['revision'],resetAttempt=True,words=['People','may','think','differently'])
        state=check(state['revision'])
        self.assertFalse(state['feedback']['assisted'])
        self.assertEqual(state['wordHints'],[])
        self.assertEqual(state['ghostDelay'],1500);self.assertEqual(state['wordHintCount'],3)
        self.assertEqual(len(state['checkHistory']),3)
        self.assertEqual(state['checkHistory'][1]['assistance']['ghostAccepted'],[0])

    def test_assistance_validation_cannot_erase_used_hints_without_redo(self):
        base={'practiceId':'set-one','questionId':'q1','revision':0}
        for patch in [{'ghostEnabled':1},{'hintLetters':[1]},{'hintLetters':[7,0,0,0]},
                      {'hintLetters':[True,0,0,0]},{'ghostShown':[4]},{'ghostAccepted':[0]}, {'resetAttempt':False},
                      {'ghostDelay':True},{'ghostDelay':999},{'wordHintCount':0},{'wordHintCount':4},
                      {'wordHints':[True]},{'wordHints':[4]}]:
            with self.subTest(patch=patch):
                code,_=self.request('/api/dictation/progress',{**base,**patch});self.assertEqual(code,400)
        code,_=self.request('/api/dictation/progress',{**base,'hintLetters':[2,0,0,0],'ghostShown':[0]})
        self.assertEqual(code,200)
        code,_=self.request('/api/dictation/progress',{**base,'revision':1,'hintLetters':[0,0,0,0]})
        self.assertEqual(code,400)
        code,data=self.request('/api/dictation/progress',{**base,'revision':1,'ghostShown':[]})
        self.assertEqual(code,200);self.assertEqual(data['state']['ghostShown'],[0])

    def test_chunk_translations_cover_real_word_slots_without_gaps(self):
        self.practice['questions'][0]['dictationChunks']=[
            {'start':0,'end':1,'chinese':'人们'}, {'start':1,'end':4,'chinese':'可能想得不一样'}]
        self.assertEqual(catalog.validate(self.practice),'set-one')
        for bad in [[], [{'start':1,'end':4,'chinese':'跳过开头'}],
                    [{'start':0,'end':3,'chinese':'漏词'}],
                    [{'start':0,'end':5,'chinese':'越界'}],
                    [{'start':False,'end':4,'chinese':'类型错误'}],
                    [{'start':0,'end':4,'chinese':''}]]:
            with self.subTest(chunks=bad):
                data=copy.deepcopy(self.practice);data['questions'][0]['dictationChunks']=bad
                with self.assertRaisesRegex(ValueError,'dictationChunks'):catalog.validate(data)

    def test_hiding_legacy_open_references_preserves_known_usage(self):
        old={'revision':2,'revealed':True,'showChinese':True,'words':['People','may','think','differently'],
             'checkHistory':[{'assisted':True,'checkedAt':'2026-12-15T12:00:00+08:00'}]}
        (self.root/'dictation.json').write_text(json.dumps({'practices':{'set-one':{'q1':old}}}))
        base={'practiceId':'set-one','questionId':'q1'}
        code,data=self.request('/api/dictation/progress',{**base,'revision':2,'revealed':False,'showChinese':False})
        self.assertEqual(code,200)
        code,data=self.request('/api/dictation/check',{**base,'revision':data['state']['revision']})
        self.assertEqual(code,200);state=data['state']
        self.assertTrue(state['feedback']['assistance']['answerViewed'])
        self.assertTrue(state['feedback']['assistance']['chineseViewed'])
        self.assertEqual(state['checkHistory'][0],old['checkHistory'][0],'do not fabricate old fine-grained assistance')

    def test_phonetic_metadata_matches_the_actual_word_slot_and_has_a_source(self):
        entry = {'index': 0, 'word': 'People', 'ipa': 'ˈpiːpəl', 'source': 'Checked dictionary entry'}
        self.practice['questions'][0]['dictationPhonetics'] = [entry]
        self.assertEqual(catalog.validate(self.practice), 'set-one')
        invalid = [[{**entry, 'index': 4}], [{**entry, 'index': True}],
                   [{**entry, 'word': 'person'}], [{**entry, 'ipa': ''}],
                   [{**entry, 'source': ''}], [entry, entry], 'not-an-array']
        for entries in invalid:
            with self.subTest(entries=entries):
                data = copy.deepcopy(self.practice)
                data['questions'][0]['dictationPhonetics'] = entries
                with self.assertRaisesRegex(ValueError, 'dictationPhonetics'):
                    catalog.validate(data)

    def test_unselected_mode_and_cross_origin_cannot_write(self):
        self.practice['modes']=['dictation'];(self.root/'sets/set-one.json').write_text(json.dumps(self.practice))
        code,_=self.request('/api/backtranslation/progress',{'practiceId':'set-one','questionId':'q1','chineseText':'测试'})
        self.assertEqual(code,400)
        code,_=self.request('/api/dictation/progress',{'practiceId':'set-one','questionId':'q1','revision':0,'showChinese':True},'https://outside.example')
        self.assertEqual(code,403)
        code,_=self.request('/api/dictation/progress',{'practiceId':'set-one','questionId':'q1','revision':0,'words':['wrong shape']})
        self.assertEqual(code,400)
        self.assertFalse((self.root/'dictation.json').exists())
        self.practice['modes']=['backtranslation'];(self.root/'sets/set-one.json').write_text(json.dumps(self.practice))
        code,_=self.request('/api/dictation/set?id=set-one')
        self.assertEqual(code,400)
        code,_=self.request('/api/dictation/progress',{'practiceId':'set-one','questionId':'q1','revision':0,'showChinese':True})
        self.assertEqual(code,400)


if __name__=='__main__':unittest.main()
