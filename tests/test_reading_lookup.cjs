const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const root = path.resolve(__dirname, '..');
const sentence = "Persuading colleagues isn't always easy. Unexpected words appear on-board.";
const secondParagraph = 'Another paragraph for reading. '.repeat(60).trim();
const session = {
  id: 'lookup-isolated-test', title: '查词测试', level: 'CET-4', subtitle: 'test',
  paragraphs: [
    { label: 'P1', sentences: [{ sid: 'test-s1', html: sentence }] },
    { label: 'P2', sentences: [{ sid: 'test-s2', html: secondParagraph }] }
  ],
  sentenceAnalysis: { 'test-s1': { translation: '测试译文', readingSteps: [
    { en: "Persuading colleagues isn't always easy.", zh: '说服同事并不总是容易。' },
    { en: 'Unexpected words appear on-board.', zh: '出现了意想不到的单词。' }
  ], grammar: [{ label: '结构', focus: 'Unexpected', body: '测试解析' }] },
  'test-s2': { translation: '另一段阅读内容。', readingSteps: [{ en: 'Another paragraph', zh: '另一段' }], grammar: [] } },
  questions: [{ number: 46, prompt: 'Test?', options: ['A', 'B'], answerIndex: 0, hints: [] }],
  answers: {}
};
const entries = {
  persuading: { word: 'persuading', phonetic: 'pəˈsweɪdɪŋ', translation: '说服', lemma: { word: 'persuade', translation: '劝说' }, source: 'ECDICT' },
  colleagues: { word: 'colleagues', phonetic: '', translation: '同事', lemma: null, source: 'ECDICT' },
  unexpected: { word: 'unexpected', phonetic: '', translation: '意想不到的', lemma: null, source: 'ECDICT' },
  "isn't": { word: "isn't", phonetic: '', translation: '不是', lemma: null, source: 'ECDICT' },
  on: { word: 'on', phonetic: '', translation: '在……上', lemma: null, source: 'ECDICT' },
  'on-board': { word: 'on-board', phonetic: '', translation: '在船上', lemma: null, source: 'ECDICT' }
};
const sound = Buffer.alloc(44 + 8000 * 2 * 20);
sound.write('RIFF', 0); sound.writeUInt32LE(sound.length - 8, 4); sound.write('WAVEfmt ', 8);
sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
sound.writeUInt32LE(8000, 24); sound.writeUInt32LE(16000, 28); sound.writeUInt16LE(2, 32);
sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(sound.length - 44, 40);
const audioWords = [...sentence.matchAll(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g)].map((match, index) => ({
  charStart: match.index, charEnd: match.index + match[0].length, sid: 'test-s1', start: index, end: index + 0.8
}));
const nextWord = audioWords.find(item => item.charStart === sentence.indexOf('Unexpected'));
nextWord.start = audioWords.find(item => item.charStart === sentence.indexOf('easy')).end + 0.01;
nextWord.end = nextWord.start + 0.8;
const jenny = 'en-US-JennyNeural', ava = 'en-US-AvaNeural', andrew = 'en-US-AndrewNeural';

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

let marks = [], inks = [], manifestDelay = 0, pronunciationFail = false, inkSaveFail = false;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/reading-ink') {
    if (request.method === 'GET') return sendJson(response, 200, { strokes: inks });
    let raw = '';
    request.on('data', part => { raw += part; });
    request.on('end', () => {
      if (inkSaveFail) return sendJson(response, 503, { error: '笔迹保存失败' });
      const data = JSON.parse(raw);
      if (data.action === 'add') inks.push(data.stroke);
      if (data.action === 'delete') inks = inks.filter(stroke => !data.ids.includes(stroke.id));
      if (data.action === 'replace') {
        inks = inks.filter(stroke => !data.remove.includes(stroke.id));
        for (const stroke of data.strokes) if (!inks.some(item => item.id === stroke.id)) inks.push(stroke);
      }
      sendJson(response, 200, { strokes: inks });
    });
    return;
  }
  if (url.pathname === '/api/reading-marks') {
    if (request.method === 'GET') return sendJson(response, 200, { marks });
    let raw = '';
    request.on('data', part => { raw += part; });
    request.on('end', () => {
      const data = JSON.parse(raw);
      if (data.action === 'add') marks.push(data.mark);
      if (data.action === 'delete') marks = marks.filter(mark => !data.ids.includes(mark.id));
      sendJson(response, 200, { marks });
    });
    return;
  }
  if (url.pathname === '/api/session') return sendJson(response, 200, session);
  if (url.pathname === '/api/listening-state') return sendJson(response, 200, { state: {} });
  if (url.pathname === '/api/voices') return sendJson(response, 200, { voices: [
    { id: jenny, label: 'Jenny · 美音女声' }, { id: ava, label: 'Ava · 美音女声' },
    { id: andrew, label: 'Andrew · 美音男声' }
  ] });
  if (url.pathname === '/api/listening') {
    const voice = url.searchParams.get('voice') || jenny, shift = voice === ava ? 0.2 : voice === andrew ? 0.6 : 0;
    return setTimeout(() => sendJson(response, 200, {
      voice, audioUrl: '/test-audio.wav', words: audioWords.map(word => ({ ...word, start: word.start + shift, end: word.end + shift })),
      sentences: [{ sid: 'test-s1', start: shift, end: audioWords.at(-1).end + shift }]
    }), manifestDelay);
  }
  if (url.pathname === '/api/pronunciation' && pronunciationFail) return sendJson(response, 503, { error: '发音暂不可用' });
  if (['/test-audio.wav', '/api/pronunciation', '/api/voice-preview'].includes(url.pathname)) {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0, end = range && range[2] ? Number(range[2]) : sound.length - 1;
    const headers = { 'Content-Type': 'audio/wav', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${sound.length}`;
    response.writeHead(range ? 206 : 200, headers);
    return response.end(sound.subarray(start, end + 1));
  }
  if (url.pathname === '/api/dictionary') {
    const word = (url.searchParams.get('word') || '').toLowerCase();
    const entry = entries[word];
    return setTimeout(() => sendJson(response, entry ? 200 : 404, entry || { error: '词典中未找到这个单词' }), word === 'persuading' ? 180 : 5);
  }
  const files = {
    '/': ['reading_studio.html', 'text/html'],
    '/reading_listening.js': ['reading_listening.js', 'text/javascript'],
    '/reading_listening.css': ['reading_listening.css', 'text/css'],
    '/reading_lookup.js': ['reading_lookup.js', 'text/javascript'],
    '/reading_lookup.css': ['reading_lookup.css', 'text/css']
  };
  const file = files[url.pathname];
  if (!file || !fs.existsSync(path.join(root, file[0]))) return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` });
  fs.createReadStream(path.join(root, file[0])).pipe(response);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    const useWebKit = process.env.READING_BROWSER === 'webkit';
    browser = useWebKit
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage(useWebKit
      ? { ...devices['iPad (gen 7)'], viewport: { width: 1280, height: 800 } }
      : { viewport: { width: 1280, height: 800 }, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => {
      window.__spoken = []; window.__spokenVoices = []; window.__previews = [];
      const originalPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        const url = new URL(this.src, location.href);
        if (url.pathname === '/api/pronunciation') {
          window.__spoken.push(url.searchParams.get('word'));
          window.__spokenVoices.push({ voice: url.searchParams.get('voice'), active: navigator.userActivation.isActive });
        }
        if (url.pathname === '/api/voice-preview') window.__previews.push(url.searchParams.get('voice'));
        return originalPlay.call(this);
      };
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForSelector('#paragraph-P1 .listen-token');
    assert.equal(await page.locator('[data-mode="reading"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#paragraph-P1 .listening-player').isVisible(), false);
    assert.equal(await page.locator('[data-setting="speed"]').isVisible(), false);
    const original = page.locator('#paragraph-P1 > .para-content > .para-text');
    const p1Analysis = page.locator('#analysis-P1'), p2Analysis = page.locator('#analysis-P2');
    const tokenLayout = () => original.locator('.listen-token').evaluateAll(tokens => tokens.map(el => [el.dataset.token, el.dataset.start, el.dataset.end]));
    const initialTokens = await tokenLayout();
    assert.equal((await original.textContent()).trim(), sentence);
    assert.equal(await page.locator('.para-text .analysis-trigger:visible').count(), 0, 'the original starts free of analysis markers');

    const word = value => original.locator('.lookup-word').filter({ hasText: new RegExp(`^${value}$`, 'i') });
    await word('Persuading').click({ timeout: 3000 });
    const popup = page.locator('#lookup-popover');
    await popup.getByText('说服', { exact: false }).waitFor();
    assert.equal((await page.evaluate(() => window.__spoken)).at(-1).toLowerCase(), 'persuading');
    assert.equal((await page.evaluate(() => window.__spokenVoices)).at(-1).voice, jenny);
    assert.equal((await page.evaluate(() => window.__spokenVoices)).at(-1).active, true, 'word playback starts during the click gesture');
    await popup.locator('[aria-label="重听单词发音"]').click();
    assert.equal((await page.evaluate(() => window.__spoken)).length, 2);
    assert.match(await popup.innerText(), /persuade/i);
    assert.match(await popup.innerText(), /ECDICT/);
    await page.locator('#lookup-close').click();
    assert.equal(await popup.isVisible(), false);

    pronunciationFail = true;
    await word('colleagues').click();
    await popup.getByText('同事', { exact: false }).waitFor();
    await popup.getByText('发音暂不可用', { exact: false }).waitFor();
    pronunciationFail = false;
    await page.locator('#lookup-close').click();

    await word('Persuading').click();
    await word('colleagues').click();
    await popup.getByText('同事', { exact: false }).waitFor();
    await page.waitForTimeout(250);
    assert.match(await popup.innerText(), /colleagues/i);
    assert.doesNotMatch(await popup.innerText(), /说服/);
    await page.keyboard.press('Escape');
    assert.equal(await popup.isVisible(), false);

    await p1Analysis.locator('summary').click();
    const analysisCard = page.locator('#paragraph-P1 .analysis-card');
    await analysisCard.waitFor({ state: 'visible' });
    await original.locator('.analysis-trigger:visible').first().waitFor();
    assert.deepEqual(await original.locator('.analysis-trigger:visible').evaluateAll(buttons => buttons.map(el => el.dataset.number)), ['1']);
    assert.equal(await p2Analysis.evaluate(el => el.open), false, 'opening one paragraph leaves another folded');
    assert.equal(await page.locator('#paragraph-P2 .analysis-trigger:visible').count(), 0);
    assert.equal(await p1Analysis.locator('table, .analysis-original').count(), 0, 'the disclosure does not duplicate the original sentence');
    assert.equal(await page.locator('#test-s1').count(), 1, 'question evidence keeps the canonical sentence ID');
    assert.equal(await original.locator('#test-s1').textContent(), sentence, 'the inline controls add no extra characters to the English');
    assert.deepEqual(await tokenLayout(), initialTokens, 'analysis preserves listening and note offsets');
    assert.match(await analysisCard.innerText(), /测试译文/);
    assert.match(await analysisCard.innerText(), /出现了意想不到的单词/);
    assert.match(await analysisCard.innerText(), /测试解析/);
    assert.equal(await analysisCard.locator('.an-grammar-focus').innerText(), 'Unexpected', 'the explanation identifies the exact English phrase it describes');
    await word('Unexpected').tap();
    await popup.getByText('意想不到的', { exact: false }).waitFor();
    await page.locator('#lookup-close').click();
    await page.evaluate(() => window.readingListening.setMode('listening'));
    assert.equal(await analysisCard.isVisible(), false, 'switching to listening hides open analysis panel');
    assert.equal(await original.locator('.analysis-trigger:visible').count(), 0, 'listening shows no inline analysis markers');
    await page.evaluate(() => window.readingListening.setMode('reading'));
    assert.equal(await original.locator('.analysis-trigger:visible').count(), 1, 'reading restores the paragraph opened on this page');
    await p1Analysis.locator('summary').click();
    await original.locator('.analysis-trigger:visible').first().waitFor({ state: 'hidden' });
    await p1Analysis.locator('summary').click();
    await original.locator('.analysis-trigger:visible').first().waitFor();

    await page.evaluate(() => {
      const spans = document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token');
      const range = document.createRange();
      range.setStart(spans[0].firstChild, 0);
      range.setEnd(spans[1].firstChild, spans[1].textContent.length);
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
      spans[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    assert.equal(await popup.isVisible(), false);
    await page.evaluate(() => window.getSelection().removeAllRanges());

    await page.locator('[data-mode="listening"]').click();
    assert.equal(await page.locator('.paragraph-analysis').first().isVisible(), false, 'listening hides bilingual analysis');
    assert.equal(await page.locator('#paragraph-P1 .listening-player').isVisible(), true);
    assert.equal(await page.locator('[data-setting="speed"]').isVisible(), true);
    const voice = page.locator('[data-setting="voice"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-setting="voice"] option').length >= 3);
    await voice.selectOption(andrew);
    await page.locator('[data-preview-voice]').click();
    assert.equal((await page.evaluate(() => window.__previews)).at(-1), andrew);
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(voice => window.readingListening.track?.voice === voice && !window.readingListening.audio.paused, andrew);
    await page.evaluate(() => { window.readingListening.audio.currentTime = 1.65; });
    await voice.selectOption(ava);
    assert.equal(await page.evaluate(() => window.readingListening.audio.paused), true, 'switching voice pauses the old narration');
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(voice => window.readingListening.track?.voice === voice && !window.readingListening.audio.paused, ava);
    const resumed = await page.evaluate(() => window.readingListening.audio.currentTime);
    assert.ok(resumed >= 1.2 && resumed < 1.8, `new voice resumes at the corresponding word: ${resumed}`);
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await word('colleagues').click();
    await page.waitForFunction(() => !window.readingListening.audio.paused);
    assert.equal(await popup.isVisible(), false, 'a paused listening click plays rather than opening the dictionary');
    await page.locator('[data-mode="reading"]').click();
    assert.equal(await page.locator('.paragraph-analysis').first().isVisible(), true);
    await word('colleagues').click();
    await popup.getByText('同事', { exact: false }).waitFor();
    assert.equal((await page.evaluate(() => window.__spokenVoices)).at(-1).voice, ava, 'word pronunciation uses the selected voice');
    await page.locator('#lookup-close').click();
    await page.locator('[data-mode="listening"]').click();
    await voice.selectOption(jenny);
    await page.evaluate(() => window.readingListening.cache.clear());
    manifestDelay = 500;
    await voice.selectOption(andrew);
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await voice.selectOption(ava);
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(voice => window.readingListening.track?.voice === voice && !window.readingListening.audio.paused, ava);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.readingListening.track.voice), ava, 'an older voice request must not replace the current voice');
    manifestDelay = 0;
    await voice.selectOption(jenny);
    await page.evaluate(() => {
      const tokens = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')];
      const easy = tokens.find(el => el.dataset.token === 'easy');
      const unexpected = tokens.find(el => el.dataset.token === 'Unexpected');
      const range = document.createRange();
      range.setStart(easy.firstChild, 0); range.setEnd(unexpected.firstChild, 0);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    const selectionBar = page.locator('#listen-selection');
    await selectionBar.waitFor({ state: 'visible', timeout: 3000 });
    await page.evaluate(() => {
      document.dispatchEvent(new Event('scroll'));
      document.dispatchEvent(new Event('touchend'));
    });
    await selectionBar.waitFor({ state: 'visible', timeout: 3000 });
    const boundarySelection = await page.evaluate(() => window.readingListening.selection);
    const easy = audioWords.find(item => item.charStart === sentence.indexOf('easy'));
    assert.equal(boundarySelection.end, easy.charEnd, 'a word at the exclusive end is not selected');
    await page.evaluate(() => {
      document.getElementById('listen-selection').addEventListener('touchstart', () => {
        window.getSelection().removeAllRanges();
      }, { once: true });
    });
    await selectionBar.locator('[data-loop="true"]').tap();
    await page.waitForFunction(() => window.readingListening.ab?.enabled && !window.readingListening.audio.paused);
    const selectionEnd = await page.evaluate(() => window.readingListening.ab.b);
    assert.ok(selectionEnd <= nextWord.start, `selection ends at ${selectionEnd}, next word starts at ${nextWord.start}`);
    await page.evaluate(() => {
      window.__loopSamples = [];
      window.__loopSampler = setInterval(() => {
        const audio = window.readingListening.audio;
        window.__loopSamples.push({ time: audio.currentTime, paused: audio.paused });
      }, 10);
    });
    await page.waitForTimeout(2100);
    const samples = await page.evaluate(() => {
      clearInterval(window.__loopSampler);
      return window.__loopSamples;
    });
    const resets = samples.slice(1).filter((sample, index) => sample.time < samples[index].time - 0.3).length;
    assert.ok(resets >= 2, `selected audio should repeat naturally, observed ${resets} resets`);
    assert.ok(samples.every(sample => !sample.paused), 'the selected loop should remain playing');
    assert.ok(samples.every(sample => sample.time < nextWord.start + 0.03), 'loop playback must not reach the next word');
    await selectionBar.locator('[data-selection-stop]').tap();

    await page.evaluate(() => {
      const easy = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')].find(el => el.dataset.token === 'easy');
      const unexpected = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')].find(el => el.dataset.token === 'Unexpected');
      const selection = window.getSelection(), range = document.createRange();
      range.setStart(easy.firstChild, 0);
      range.setEnd(unexpected.firstChild, unexpected.textContent.length);
      selection.removeAllRanges(); selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      window.readingListening.state.flow = 'punctuation';
    });
    await page.waitForFunction(end => window.readingListening.selection?.end === end, sentence.indexOf('Unexpected') + 'Unexpected'.length);
    await selectionBar.locator('[data-loop="true"]').tap();
    await page.waitForFunction(() => window.readingListening.ab?.enabled && !window.readingListening.audio.paused);
    await page.evaluate(time => { window.readingListening.audio.currentTime = time; }, easy.end + 0.03);
    await page.waitForTimeout(200);
    const pausedInsideLoop = await page.evaluate(() => ({ paused: window.readingListening.audio.paused, flow: window.readingListening.state.flow, ab: window.readingListening.ab, unit: window.readingListening.punctuationUnit, current: window.readingListening.audio.currentTime }));
    assert.equal(pausedInsideLoop.paused, false, `punctuation pauses must not interrupt a selected loop: ${JSON.stringify(pausedInsideLoop)}`);
    const loopStart = await page.evaluate(() => {
      const studio = window.readingListening, a = studio.ab.a;
      studio.audio.currentTime = studio.ab.b + 0.1;
      return a;
    });
    await page.waitForFunction(start => Math.abs(window.readingListening.audio.currentTime - start) < 0.8, loopStart);
    const loop = await page.evaluate(start => ({ start, current: window.readingListening.audio.currentTime, paused: window.readingListening.audio.paused }), loopStart);
    assert.ok(Math.abs(loop.current - loop.start) < 0.8 && !loop.paused, JSON.stringify(loop));
    await selectionBar.locator('[data-selection-stop]').tap();
    await page.evaluate(() => { window.getSelection().removeAllRanges(); window.readingListening.state.flow = 'paragraph'; });

    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(() => window.readingListening.track && !window.readingListening.audio.paused);
    await word('Unexpected').click();
    assert.equal(await popup.isVisible(), false, 'playing clicks must not open a dictionary');
    const expected = audioWords.find(item => item.charStart === sentence.indexOf('Unexpected')).start;
    await page.waitForFunction(start => window.readingListening.audio.currentTime >= start - 0.1, expected, { timeout: 3000 });
    await page.locator('[data-mode="reading"]').click();
    assert.equal(await page.evaluate(() => window.readingListening.audio.paused), true);
    assert.equal(await page.locator('#paragraph-P1 .listening-player').isVisible(), false);
    await page.locator('[data-mode="listening"]').click();
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(() => !window.readingListening.audio.paused);
    await page.evaluate(() => { window.__seekCalls = []; window.readingListening.seekWord = (label, start) => {
      window.__seekCalls.push({ label, start }); window.readingListening.audio.pause();
    }; });
    await page.locator('#paragraph-P2 > .para-content > .para-text .lookup-word').first().click();
    assert.equal(await popup.isVisible(), false, 'cross-paragraph seek must not open lookup after the old audio pauses');
    assert.equal((await page.evaluate(() => window.__seekCalls)).length, 1);
    await word('colleagues').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await word('colleagues').click();
    assert.equal(await popup.isVisible(), false);
    assert.equal((await page.evaluate(() => window.__seekCalls)).length, 2);
    await word("isn't").focus();
    await page.keyboard.press('Enter');
    assert.equal(await popup.isVisible(), false);
    assert.equal((await page.evaluate(() => window.__seekCalls)).length, 3);

    await page.locator('#paragraph-P1 [data-act="cloze"]').click();
    const input = original.locator('.inline-blank').first();
    await input.click();
    await input.fill('my draft');
    assert.equal(await input.inputValue(), 'my draft');
    assert.equal(await popup.isVisible(), false);
    assert.equal(await input.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " lookup-word ")]').count(), 0);
    await page.locator('[data-mode="reading"]').click();
    assert.equal(await original.locator('.inline-blank').count(), 0);
    await page.locator('[data-mode="listening"]').click();
    assert.equal(await input.inputValue(), 'my draft');
    await page.locator('#paragraph-P1 [data-act="cloze"]').click();
    await page.locator('[data-mode="reading"]').click();
    await word('Persuading').click();
    await popup.getByText('说服', { exact: false }).waitFor();
    await page.locator('#lookup-close').click();

    await word('on').click();
    await popup.getByText('在船上', { exact: false }).waitFor();
    assert.match(await popup.innerText(), /on-board/i);
    await page.locator('#lookup-close').click();
    await page.evaluate(() => {
      const board = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')].find(el => el.dataset.token === 'board');
      window.readingListening.selectedBlanks = () => new Set([board.dataset.start]);
    });
    await page.locator('[data-mode="listening"]').click();
    await page.locator('#paragraph-P1 [data-act="cloze"]').click();
    await word('on').click();
    assert.equal(await popup.isVisible(), false, 'listening mode cannot expose a cloze answer through lookup');
    await page.locator('#paragraph-P1 [data-act="cloze"]').click();

    const selectWords = async (first, last) => {
      await page.evaluate(([first, last]) => {
        const spans = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')];
        const a = spans.find(el => el.dataset.token === first), b = spans.find(el => el.dataset.token === last);
        const range = document.createRange(); range.setStart(a.firstChild, 0); range.setEnd(b.firstChild, b.firstChild.length);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      }, [first, last]);
      await selectionBar.waitFor({ state: 'visible' });
    };
    await selectWords('Persuading', 'colleagues');
    await selectionBar.locator('[data-mark="important"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#paragraph-P1 .mark-important').length === 2);
    const line = original.locator('.reading-mark-line.important');
    assert.equal(await line.count(), 1, 'a marked phrase on one line should have one continuous underline');
    const firstWordBox = await word('Persuading').boundingBox(), lastWordBox = await word('colleagues').boundingBox();
    const lineBox = await line.boundingBox();
    assert.ok(lineBox.x <= firstWordBox.x + 1 && lineBox.x + lineBox.width >= lastWordBox.x + lastWordBox.width - 1,
      'the underline should cover the gap between the marked words');
    assert.equal(await word('Persuading').locator('.listen-token').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)',
      'individual words should not be painted as separate blocks');
    await page.evaluate(() => {
      const span = [...document.querySelectorAll('#paragraph-P1 .listen-token')].find(el => el.dataset.token === 'colleagues');
      window.readingListening.selectedBlanks = () => new Set([span.dataset.start]);
    });
    await page.locator('#paragraph-P1 [data-act="cloze"]').click();
    await page.waitForFunction(() => document.querySelector('#paragraph-P1 .reading-mark-line.important') && document.querySelector('#paragraph-P1 .inline-blank'));
    const blankGeometry = await page.evaluate(() => {
      const line = document.querySelector('#paragraph-P1 .reading-mark-line.important').getBoundingClientRect();
      const blank = document.querySelector('#paragraph-P1 .inline-blank').getBoundingClientRect();
      return { lineEnd: line.right, blankStart: blank.left };
    });
    assert.ok(blankGeometry.lineEnd <= blankGeometry.blankStart + 2, 'the underline must stop at a hidden word');
    await page.locator('#paragraph-P1 [data-act="cloze"]').click();
    await selectWords('Unexpected', 'words');
    await selectionBar.locator('[data-mark="difficult"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#paragraph-P1 .mark-difficult').length === 2);
    assert.equal(marks.length, 2);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.evaluate(async () => {
      const words = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')];
      await window.readingListening.addMark('P1', Number(words[0].dataset.start), Number(words.at(-1).dataset.end), 'question');
    });
    await page.waitForFunction(() => document.querySelectorAll('#paragraph-P1 .reading-mark-line.question').length >= 2);
    await page.screenshot({ path: '/tmp/reading-continuous-mark-mobile.png' });
    const temporaryId = marks.at(-1).id;
    await page.evaluate(async id => {
      await fetch('/api/reading-marks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'lookup-isolated-test', action: 'delete', ids: [id] }) });
      await window.readingListening.loadMarks();
    }, temporaryId);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#paragraph-P1 .mark-important').length === 2 && document.querySelectorAll('#paragraph-P1 .mark-difficult').length === 2);
    await selectWords('Persuading', 'colleagues');
    await selectionBar.locator('[data-mark="remove"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#paragraph-P1 .mark-important').length === 0);
    assert.equal(marks.length, 1);
    assert.equal(await page.locator('#paragraph-P1 .mark-difficult').count(), 2);

    await page.locator('[data-toggle="pencil"]').click();
    const draw = async (offset, pointerType = 'pen') => page.evaluate(({ offset, pointerType }) => {
      const paragraph = document.getElementById('paragraph-P1'), rect = paragraph.getBoundingClientRect();
      const points = [[rect.left + 10, rect.top + offset], [rect.left + 30, rect.top + offset + 12], [rect.left + 55, rect.top + offset + 2]];
      for (const [type, point] of [['pointerdown', points[0]], ['pointermove', points[1]], ['pointerup', points[2]]]) {
        paragraph.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 10,
          pointerType, buttons: type === 'pointerup' ? 0 : 1, clientX: point[0], clientY: point[1] }));
      }
    }, { offset, pointerType });
    await draw(10);
    await word('colleagues').tap();
    await popup.getByText('同事').waitFor();
    assert.equal((await page.evaluate(() => window.__spoken)).at(-1), 'colleagues', 'finger taps still look up and pronounce words with Pencil enabled');
    await popup.locator('#lookup-close').tap();
    await word('colleagues').evaluate(el => el.dispatchEvent(new PointerEvent('click', {
      bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 11, detail: 1
    })));
    assert.equal(await popup.isVisible(), false, 'pen clicks over a word must not open its definition');
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 1);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1, 'pen input should create a freehand stroke');
    assert.equal(inks[0].anchor, 'P1');
    assert.ok(inks[0].points.length >= 3 && Math.abs(inks[0].points[1][1] - inks[0].points[0][1]) >= 10,
      'the actual curved pen path should be stored');
    assert.equal(await page.locator('path[data-stroke-id]').count(), 1);
    assert.equal(marks.length, 1, 'pen drawing should not create snapped word marks');
    await page.locator('#paragraph-P1').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/reading-freehand-first-stroke.png' });
    await draw(30, 'touch');
    assert.equal(inks.length, 1, 'finger gestures must not create pencil strokes');
    await page.evaluate(() => {
      const paragraph = document.getElementById('paragraph-P1'), r = paragraph.getBoundingClientRect();
      const pen = (target, type, id, x, y = 42) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerType: 'pen', pointerId: id, pressure: .6,
        buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
        clientX: r.left + x, clientY: r.top + y
      }));
      // Simulate Safari delivering updates outside the drawing region after capture is lost.
      pen(paragraph, 'pointerdown', 40, 65);
      pen(document.body, 'pointermove', 40, 82, 45);
      pen(document.body, 'pointerup', 40, 110);
      // If Safari ends input, commit the portion already drawn without a false connecting line.
      pen(paragraph, 'pointerdown', 41, 66, 52);
      pen(paragraph, 'pointermove', 41, 94, 55);
      pen(document.body, 'pointercancel', 41, 160, 70);
    });
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 3, 'pen strokes survive leaving the passage and an interrupted pointer');
    assert.equal(Math.round(inks[1].points.at(-1)[0] - inks[1].points[0][0]), 45);
    assert.equal(Math.round(inks[2].points.at(-1)[0] - inks[2].points[0][0]), 28);
    await page.locator('[data-pencil-undo]').tap();
    await page.locator('[data-pencil-undo]').tap();
    await page.evaluate(() => window.readingListening.inkQueue);
    await page.reload();
    await page.waitForFunction(() => window.readingListening?.inkStrokes.length === 1 && document.querySelectorAll('path[data-stroke-id]').length === 1);
    await page.locator('[data-mode="listening"]').click();
    await page.locator('[data-toggle="pencil"]').click();
    await page.locator('[data-pencil-color="question"]').click();
    assert.equal(await page.locator('[data-pencil-color="question"]').getAttribute('aria-pressed'), 'true');
    await draw(65);
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 2);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks[1].color, 'question');
    await page.locator('.pencil-options summary').click();
    await page.locator('[data-pencil-eraser-all]').click();
    await draw(65);
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 1);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1, 'eraser removes the touched stroke');
    await page.locator('[data-pencil-undo]').click();
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 2);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 2, 'undo restores an erased stroke');
    await page.locator('[data-pencil-redo]').click();
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 1);
    await page.evaluate(() => window.readingListening.inkQueue);
    await page.locator('[data-pencil-undo]').click();
    await page.locator('[data-pencil-undo]').click();
    await page.locator('[data-pencil-undo]').click();
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 0);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 0, 'undo removes the previous stroke');

    await page.locator('[data-pencil-color="ink"]').click();
    inkSaveFail = true;
    await draw(90);
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 0, 'a failed save must not report success');
    assert.equal(await page.locator('path[data-stroke-id]').count(), 1, 'an unsaved stroke stays visible');
    await page.locator('#listening-toolbar').getByText('笔迹尚未保存，请检查连接后重试。').waitFor();
    inkSaveFail = false;
    await page.locator('#listening-toolbar [data-ink-retry]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1, 'retry saves the pending stroke');
    await page.locator('[data-pencil-undo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 0);

    await page.locator('[data-pencil-pen]').click();
    await page.evaluate(() => {
      const paragraph = document.getElementById('paragraph-P1'), rect = paragraph.getBoundingClientRect();
      for (const [type, x] of [['pointerdown', 20], ['pointermove', 120], ['pointerup', 220]]) {
        paragraph.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 35,
          pointerType: 'pen', pressure: 0.6, buttons: type === 'pointerup' ? 0 : 1, clientX: rect.left + x, clientY: rect.top + 105 }));
      }
    });
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1);
    await page.locator('[data-pencil-visibility]').click();
    assert.equal(await page.locator('.reading-ink-layer').evaluate(el => getComputedStyle(el).visibility), 'hidden');
    await page.locator('[data-pencil-visibility]').click();
    assert.equal(inks.length, 1, 'hiding and restoring does not delete strokes');
    await page.locator('[data-pencil-eraser]').click();
    await page.evaluate(() => {
      const paragraph = document.getElementById('paragraph-P1'), rect = paragraph.getBoundingClientRect();
      for (const type of ['pointerdown', 'pointerup']) paragraph.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 36, pointerType: 'pen', buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.left + 120, clientY: rect.top + 105 }));
    });
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 2, 'a local eraser splits the stroke and retains both sides');
    await page.locator('[data-pencil-undo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1, 'undo restores the complete stroke');
    await page.locator('[data-pencil-redo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 2, 'redo restores the partial erasure');
    await page.locator('[data-pencil-undo]').click();
    await page.locator('[data-pencil-undo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 0);

    await page.locator('[data-pencil-pen]').click();
    const wordAnchoring = await page.evaluate(() => {
      const word = [...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')].find(el => el.dataset.token === 'colleagues');
      const rect=word.getBoundingClientRect(),paragraph=document.getElementById('paragraph-P1');
      [[rect.left,rect.bottom+2],[rect.left+12,rect.bottom+4],[rect.left+24,rect.bottom+2]].forEach((point,index)=>paragraph.dispatchEvent(new PointerEvent(index===0?'pointerdown':index===2?'pointerup':'pointermove', {
        bubbles:true,cancelable:true,pointerType:'pen',pointerId:38,pressure:.5,buttons:index===2?0:1,clientX:point[0],clientY:point[1] })));
      const path=document.querySelector('path[data-stroke-id]').getBoundingClientRect();
      return {dx:path.left-rect.left,dy:path.top-rect.top,width:path.width};
    });
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks[0].anchorMode, 'word');
    await page.evaluate(() => { document.querySelector('#paragraph-P1 > .para-content > .para-text').style.fontSize='26px'; });
    await page.waitForFunction(before => {
      const word=[...document.querySelectorAll('#paragraph-P1 > .para-content > .para-text .listen-token')].find(el=>el.dataset.token==='colleagues').getBoundingClientRect();
      const path=document.querySelector('path[data-stroke-id]').getBoundingClientRect();
      return Math.abs(path.left-word.left-before.dx)<1 && Math.abs(path.top-word.top-before.dy)<1 && Math.abs(path.width-before.width)<1;
    }, wordAnchoring);
    await page.locator('[data-pencil-undo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    await page.evaluate(() => { document.querySelector('#paragraph-P1 > .para-content > .para-text').style.fontSize=''; });

    await page.locator('[data-mode="reading"]').click();
    await page.locator('[data-pencil-lasso]').click();
    await page.evaluate(() => {
      const word = [...document.querySelectorAll('#paragraph-P1 .listen-token')].find(el => el.dataset.token === 'colleagues');
      const r = word.getBoundingClientRect(), paragraph = document.getElementById('paragraph-P1');
      const points = [[r.left-5,r.top-5],[r.right+5,r.top-5],[r.right+5,r.bottom+5],[r.left-5,r.bottom+5],[r.left-5,r.top-5]];
      points.forEach((point,index)=>paragraph.dispatchEvent(new PointerEvent(index===0?'pointerdown':index===points.length-1?'pointerup':'pointermove', {
        bubbles:true,cancelable:true,pointerType:'pen',pointerId:37,buttons:index===points.length-1?0:1,clientX:point[0],clientY:point[1] })));
    });
    try { await selectionBar.waitFor({ state: 'visible' }); }
    catch (error) { console.error('Lasso state:', await page.evaluate(() => ({ text: window.getSelection().toString(), tool: window.readingListening.inkTool, selection: window.readingListening.selection, classes: document.getElementById('paragraph-P1').className }))); throw error; }
    assert.match(await page.evaluate(() => window.getSelection().toString()), /colleagues/);
    assert.ok(await selectionBar.locator('[data-selection-note]').isVisible(), 'lasso exposes the selected text for annotation');
    assert.equal(await selectionBar.locator('[data-explain]').count(), 0, 'the selection toolbar does not duplicate paragraph analysis');
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await page.locator('[data-mode="listening"]').click();
    await page.locator('[data-pencil-pen]').click();

    const gap = await page.evaluate(() => {
      const passage = document.getElementById('passage');
      const first = document.getElementById('paragraph-P1').getBoundingClientRect();
      const second = document.getElementById('paragraph-P2').getBoundingClientRect();
      const y = first.bottom + 3, x = first.left + 65;
      for (const [type, dx, dy] of [['pointerdown', 0, 0], ['pointermove', 16, 6], ['pointerup', 32, 0]]) {
        passage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 30,
          pointerType: 'pen', buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y + dy }));
      }
      return { gapHeight: second.top - first.bottom };
    });
    assert.ok(gap.gapHeight > 10, 'the pen starts in whitespace between paragraphs');
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 1, 'drawing in paragraph whitespace creates a stroke');
    assert.equal(inks[0].anchor, 'P2', 'a stroke before a paragraph follows that paragraph when earlier content expands');
    await page.locator('[data-mode="reading"]').click();
    if (await p1Analysis.evaluate(el => el.open)) await p1Analysis.locator('summary').click();
    await original.locator('.analysis-trigger:visible').first().waitFor({ state: 'hidden' });
    const inkBeforeLayout = await page.evaluate(() => {
      const passage = document.getElementById('passage').getBoundingClientRect();
      const paragraph = document.getElementById('paragraph-P2').getBoundingClientRect();
      const path = document.querySelector('path[data-stroke-id]').getBoundingClientRect();
      return { paragraphTop: paragraph.top - passage.top, strokeTop: path.top - paragraph.top };
    });
    await p1Analysis.locator('summary').click();
    await original.locator('.analysis-trigger:visible').first().waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    try { await page.waitForFunction(before => {
      const passage = document.getElementById('passage').getBoundingClientRect();
      const paragraph = document.getElementById('paragraph-P2').getBoundingClientRect();
      const path = document.querySelector('path[data-stroke-id]').getBoundingClientRect();
      return Math.abs(paragraph.top - passage.top - before.paragraphTop) > 20 &&
        Math.abs(path.top - paragraph.top - before.strokeTop) < 1;
    }, inkBeforeLayout); } catch (error) { console.error('Ink layout:', inkBeforeLayout, await page.evaluate(() => { const passage = document.getElementById('passage').getBoundingClientRect(), paragraph = document.getElementById('paragraph-P2').getBoundingClientRect(), path = document.querySelector('path[data-stroke-id]').getBoundingClientRect(); return { paragraphTop: paragraph.top-passage.top, strokeTop:path.top-paragraph.top, open:document.getElementById('analysis-P1').open, stroke:window.readingListening.inkStrokes[0] }; })); throw error; }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('#paragraph-P2').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/reading-freehand-desktop.png' });
    await page.locator('[data-pencil-undo]').click();
    await page.evaluate(() => window.readingListening.inkQueue);
    assert.equal(inks.length, 0);
    await page.locator('[data-mode="listening"]').click();

    await page.setViewportSize({ width: 768, height: 700 });
    const fingerScroll = await page.evaluate(() => {
      const passage = document.getElementById('passage'), paragraph = document.getElementById('paragraph-P2');
      window.scrollTo(0, 200);
      const before = document.scrollingElement.scrollTop;
      for (const [type, y] of [['pointerdown', 400], ['pointermove', 300], ['pointerup', 300]]) {
        paragraph.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 20,
          pointerType: 'touch', buttons: type === 'pointerup' ? 0 : 1, clientX: 100, clientY: y }));
      }
      return { before, after: document.scrollingElement.scrollTop, touchAction: getComputedStyle(passage).touchAction };
    });
    assert.equal(fingerScroll.touchAction, 'pinch-zoom');
    assert.ok(fingerScroll.after >= fingerScroll.before + 95, 'a finger drag still scrolls in pencil mode');
    assert.equal(inks.length, 0, 'finger scrolling must not create ink');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[data-toggle="pencil"]').click();

    await page.evaluate(() => { document.querySelector('.reader').scrollTop = 350; });
    const desktopSticky = await page.locator('#listening-toolbar').boundingBox();
    await page.evaluate(() => { document.querySelector('.reader').scrollTop = 700; });
    const desktopStickyAfter = await page.locator('#listening-toolbar').boundingBox();
    assert.ok(Math.abs(desktopSticky.y - desktopStickyAfter.y) < 2, JSON.stringify({ desktopSticky, desktopStickyAfter }));

    await page.setViewportSize({ width: 768, height: 700 });
    await page.evaluate(() => window.scrollTo(0, 400));
    const ipadSticky = await page.locator('#listening-toolbar').boundingBox();
    assert.ok(ipadSticky.y >= 0 && ipadSticky.y < 6, JSON.stringify(ipadSticky));
    await page.locator('.global-more summary').click();
    const settingsBox = await page.locator('.global-settings').boundingBox();
    assert.ok(settingsBox.x >= 0 && settingsBox.x + settingsBox.width <= 768, JSON.stringify(settingsBox));
    await page.screenshot({ path: '/tmp/reading-listening-ipad.png' });
    await page.locator('.global-more summary').click();

    await page.locator('[data-mode="reading"]').click();
    assert.equal(await page.locator('#paragraph-P1 .listening-player').isVisible(), false);
    assert.equal(await page.locator('[data-setting="speed"]').isVisible(), false);
    await selectWords('Unexpected', 'words');
    assert.equal(await selectionBar.locator('[data-loop="true"]').isVisible(), false);
    assert.equal(await selectionBar.locator('[data-mark="important"]').isVisible(), true);
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await page.waitForTimeout(120);
    await page.screenshot({ path: '/tmp/reading-mode-ipad.png' });

    manifestDelay = 500;
    await page.locator('[data-mode="listening"]').click();
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.locator('[data-mode="reading"]').click();
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.readingListening.audio.paused), true, 'switching to reading must cancel pending playback');
    manifestDelay = 0;
    await page.locator('[data-mode="listening"]').click();
    assert.equal(await page.locator('#paragraph-P1 [data-act="play"]').isEnabled(), true);
    await page.locator('#paragraph-P1 [data-act="play"]').click();
    await page.waitForFunction(() => !window.readingListening.audio.paused);
    await page.locator('[data-mode="reading"]').click();

    await page.setViewportSize({ width: 375, height: 667 });
    await word('Unexpected').click();
    try { await popup.getByText('意想不到的', { exact: false }).waitFor(); }
    catch (error) {
      console.error('Mobile lookup state:', await page.evaluate(() => ({
        selected: window.getSelection().toString(), paused: window.readingListening.audio.paused,
        pencil: window.readingListening.pencilMode, popupHidden: document.getElementById('lookup-popover').hidden,
        popupText: document.getElementById('lookup-popover').innerText, spoken: window.__spoken
      })));
      throw error;
    }
    const box = await popup.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 375 && box.y + box.height <= 667, JSON.stringify(box));
    await page.screenshot({ path: '/tmp/reading-lookup-mobile.png' });

    const ankiButton = popup.locator('.lookup-anki');
    const ankiStatus = popup.locator('.lookup-anki-status');
    assert.equal(await popup.locator('.lookup-head-actions .lookup-anki').count(), 1);
    assert.ok((await ankiButton.boundingBox()).width <= 44, 'Anki is a compact header action');
    assert.equal(await ankiStatus.textContent(), '', 'Anki adds no permanent status text');
    const cards = [];
    let releaseFirstSave, firstSaveStarted;
    const firstSaveRequest = new Promise(resolve => { firstSaveStarted = resolve; });
    const firstSaveResponse = new Promise(resolve => { releaseFirstSave = resolve; });
    await page.route('**/api/anki/add', async route => {
      cards.push(route.request().postDataJSON());
      if (cards.length === 1) {
        firstSaveStarted();
        await firstSaveResponse;
        await route.fulfill({ status: 503, json: { error: '请在电脑上打开 Anki。' } });
      } else {
        await route.fulfill({ json: { status: cards.length === 2 ? 'added' : 'duplicate', deck: '英语学习::阅读生词' } });
      }
    });
    await ankiButton.tap();
    await firstSaveRequest;
    assert.equal(await ankiButton.getAttribute('aria-label'), '正在加入 Anki');
    await ankiButton.evaluate(button => button.click());
    releaseFirstSave();
    const waitAnkiState = async state => {
      try { await popup.locator(`.lookup-anki[data-state="${state}"]`).waitFor(); }
      catch (error) {
        console.error('Anki popup:', await popup.evaluate(el => ({ hidden: el.hidden, html: el.innerHTML })), cards);
        throw error;
      }
    };
    await waitAnkiState('error');
    assert.match(await ankiStatus.textContent(), /请在电脑上打开 Anki。/);
    assert.equal(cards.length, 1, 'tapping twice does not send concurrent saves');
    await ankiButton.tap();
    await waitAnkiState('added');
    assert.match(await ankiButton.getAttribute('title'), /英语学习 › 阅读生词/);
    const selectedVoice = await page.evaluate(() => window.readingListening.state.voice);
    assert.deepEqual(cards[1], { sessionId: 'lookup-isolated-test', word: 'Unexpected', sid: 'test-s1', voice: selectedVoice });
    await popup.locator('#lookup-close').tap();
    await word('Unexpected').press('Enter');
    await ankiButton.press('Enter');
    await popup.getByRole('button', { name: '已在 Anki 中', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await popup.isVisible(), false);
    assert.equal(await word('Unexpected').evaluate(el => el === document.activeElement), true, 'the keyboard returns to the original word');

    const phraseCard = selectionBar.locator('[data-selection-anki]');
    await selectWords('appear', 'board');
    await selectionBar.evaluate(el => el.addEventListener('touchstart', () => {
      window.getSelection().removeAllRanges();
    }, { once: true }));
    await phraseCard.tap();
    await phraseCard.getByText('已在 Anki 中').waitFor();
    assert.deepEqual(cards[3], { sessionId: 'lookup-isolated-test', word: 'appear on-board', sid: 'test-s1', voice: selectedVoice });
    await selectWords('Persuading', 'board');
    await phraseCard.waitFor({ state: 'hidden' });
    await page.locator('[data-mode="listening"]').click();
    await selectWords('Unexpected', 'words');
    await phraseCard.waitFor({ state: 'hidden' });

    assert.deepEqual(errors, []);
    console.log('PASS: pronunciation, playback and lookup modes, Anki cards, selection loop, saved marks, pencil input, cloze and sticky controls');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
