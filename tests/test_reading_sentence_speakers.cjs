const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const voice = 'en-US-JennyNeural';
const session = {
  id: 'sentence-speaker-test',
  title: '句子小喇叭测试',
  level: 'CET-4',
  subtitle: 'test',
  paragraphs: [
    {
      label: 'P1',
      sentences: [
        { sid: 'p1s1', html: 'First sentence for reading.' },
        { sid: 'p1s2', html: 'Second sentence with another clause.' }
      ]
    },
    {
      label: 'P2',
      sentences: [
        { sid: 'p2s1', html: 'Third sentence in paragraph two.' }
      ]
    }
  ],
  sentenceAnalysis: {
    p1s1: {
      translation: '第一句用于阅读。',
      readingSteps: [
        { en: 'First sentence', zh: '第一句' },
        { en: 'for reading.', zh: '用于阅读。' }
      ],
      grammar: [{ label: '结构', focus: 'First sentence', body: '主语部分。' }]
    },
    p1s2: {
      translation: '第二句带有另一个分句。',
      readingSteps: [{ en: 'Second sentence with another clause.', zh: '整句分块' }],
      grammar: [{ label: '结构', focus: 'another clause', body: '名词短语。' }]
    }
  },
  questions: [{ number: 1, prompt: 'Test?', options: ['A. One', 'B. Two'], answerIndex: 0, hints: [] }],
  answers: {}
};

const sound = Buffer.alloc(44 + 8000 * 2 * 10);
sound.write('RIFF', 0); sound.writeUInt32LE(sound.length - 8, 4); sound.write('WAVEfmt ', 8);
sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
sound.writeUInt32LE(8000, 24); sound.writeUInt32LE(16000, 28); sound.writeUInt16LE(2, 32);
sound.writeUInt16LE(16, 34); sound.write('data', 36); sound.writeUInt32LE(sound.length - 44, 40);

function sendJson(response, data) {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/session') return sendJson(response, session);
  if (url.pathname === '/api/listening-state') return sendJson(response, { state: {} });
  if (url.pathname === '/api/voices') return sendJson(response, { voices: [{ id: voice, label: 'Jenny' }] });
  if (url.pathname === '/api/reading-marks') return sendJson(response, { marks: [] });
  if (url.pathname === '/api/reading-ink') return sendJson(response, { strokes: [] });
  if (url.pathname === '/api/dictionary') return sendJson(response, { word: 'First', phonetic: '', translation: '第一', lemma: null, source: 'ECDICT' });
  if (url.pathname === '/api/pronunciation' || url.pathname === '/api/voice-preview' || url.pathname === '/test-audio.wav') {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0, end = range && range[2] ? Number(range[2]) : sound.length - 1;
    const headers = { 'Content-Type': 'audio/wav', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${sound.length}`;
    response.writeHead(range ? 206 : 200, headers);
    return response.end(sound.subarray(start, end + 1));
  }
  if (url.pathname === '/api/listening') {
    const paragraph = session.paragraphs.find(item => item.label === url.searchParams.get('paragraph'));
    let offset = 0;
    const words = [], sentences = paragraph.sentences.map((item, index) => {
      const start = index * 2.5;
      for (const [wordIndex, match] of [...item.html.matchAll(/[A-Za-z]+/g)].entries()) {
        words.push({
          sid: item.sid,
          charStart: offset + match.index,
          charEnd: offset + match.index + match[0].length,
          start: start + wordIndex * 0.3,
          end: start + wordIndex * 0.3 + 0.25
        });
      }
      offset += item.html.length + 1;
      return { sid: item.sid, start, end: start + 1.2 };
    });
    return sendJson(response, { voice, audioUrl: '/test-audio.wav', words, sentences });
  }
  const files = {
    '/': ['reading_studio.html', 'text/html'],
    '/reading_listening.js': ['reading_listening.js', 'text/javascript'],
    '/reading_listening.css': ['reading_listening.css', 'text/css'],
    '/reading_lookup.js': ['reading_lookup.js', 'text/javascript'],
    '/reading_lookup.css': ['reading_lookup.css', 'text/css']
  };
  const file = files[url.pathname];
  if (!file) return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` });
  fs.createReadStream(path.join(root, file[0])).pipe(response);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      args: ['--no-sandbox']
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => !!window.readingListening);

    const p1Toggle = page.locator('#paragraph-P1 [data-para-speak-toggle="P1"]');
    const p2Toggle = page.locator('#paragraph-P2 [data-para-speak-toggle="P2"]');
    const p1AnalysisSummary = page.locator('#paragraph-P1 .paragraph-analysis > summary');
    await p1Toggle.waitFor({ state: 'visible' });
    assert.equal(await p1Toggle.getAttribute('aria-pressed'), 'false');

    // Verify the speaker toggle sits directly below the analysis button in .para-rail.
    const railBoxes = await Promise.all([p1AnalysisSummary.boundingBox(), p1Toggle.boundingBox()]);
    assert.ok(railBoxes[1].y > railBoxes[0].y, 'speaker toggle should sit below analysis button');
    assert.ok(Math.abs(railBoxes[1].x - railBoxes[0].x) < 4, 'speaker toggle should align with analysis button');

    const p1Speak1 = page.locator('#p1s1 .sentence-speak');
    const p1Speak2 = page.locator('#p1s2 .sentence-speak');
    const p2Speak1 = page.locator('#p2s1 .sentence-speak');
    const speedSelect = page.locator('[data-setting="speed"]');
    assert.equal(await p1Speak1.isVisible(), false, 'sentence speakers stay hidden until toggled on');
    assert.equal(await speedSelect.isVisible(), false, 'speed control stays hidden in plain reading mode');

    // Turn on P1 speakers; P2 remains off, and speed control becomes available in reading mode.
    await p1Toggle.click();
    assert.equal(await p1Toggle.getAttribute('aria-pressed'), 'true');
    assert.equal(await p1Speak1.isVisible(), true);
    assert.equal(await p1Speak2.isVisible(), true);
    assert.equal(await p2Speak1.isVisible(), false);
    assert.equal(await speedSelect.isVisible(), true, 'speed control appears when sentence speakers are enabled');

    await speedSelect.selectOption('0.9');
    assert.equal(await page.evaluate(() => window.readingListening.audio.playbackRate), 0.9);

    // Open inline analysis on P1 and verify sentence badge + panel render cleanly alongside speaker buttons.
    await p1AnalysisSummary.click();
    await page.waitForSelector('#paragraph-P1 .analysis-card');
    assert.equal(await page.locator('#p1s1 .analysis-sent-trigger').isVisible(), true);
    assert.equal(await page.evaluate(() => document.getElementById('p1s1').textContent), 'First sentence for reading.');

    // Click sentence 2 speaker: plays audio, updates button state, does not open lookup or add click-to-listen.
    await p1Speak2.click();
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === 'p1s2' && !window.readingListening.audio.paused);
    assert.equal(await p1Speak2.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#lookup-popover').isHidden(), true);
    assert.equal(await page.locator('#passage.click-to-listen').count(), 0);
    assert.equal(await page.locator('#passage.reading-click-to-seek').count(), 1);

    // While playing in reading mode, clicking a word jumps playback to that word's timestamp without opening lookup.
    await page.locator('#p1s2 .listen-token', { hasText: 'clause' }).click();
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === 'p1s2' && window.readingListening.audio.currentTime >= 3.5);
    assert.equal(await page.locator('#lookup-popover').isHidden(), true);

    // Clicking a word in another sentence jumps to that sentence and plays from that word.
    await page.locator('#p1s1 .listen-token', { hasText: 'reading' }).click();
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === 'p1s1' && !window.readingListening.audio.paused && window.readingListening.audio.currentTime >= 0.8);
    assert.equal(await p1Speak1.getAttribute('aria-pressed'), 'true');
    assert.equal(await p1Speak2.getAttribute('aria-pressed'), 'false');

    // Clicking the same speaker stops playback immediately; afterwards clicking a word opens lookup as normal.
    await p1Speak1.click();
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === '' && window.readingListening.audio.paused);
    assert.equal(await p1Speak1.getAttribute('aria-pressed'), 'false');
    await page.locator('#p1s1 .lookup-word', { hasText: 'First' }).click();
    await page.locator('#lookup-popover').waitFor({ state: 'visible' });
    await page.locator('#lookup-close').click();

    // Clicking sentence 1 speaker plays and stops automatically at sentence end (~1.2s).
    await p1Speak1.click();
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === 'p1s1' && !window.readingListening.audio.paused);
    await page.waitForFunction(() => window.readingListening.readingSpeakSid === '' && window.readingListening.audio.paused, null, { timeout: 5000 });
    assert.equal(await p1Speak1.getAttribute('aria-pressed'), 'false');

    // Selecting across sentences does not include speaker button artifacts.
    const selectedText = await page.evaluate(() => {
      const s1 = document.getElementById('p1s1').querySelector('.listen-token');
      const s2 = [...document.getElementById('p1s2').querySelectorAll('.listen-token')].at(-1);
      const range = document.createRange();
      range.setStart(s1.firstChild, 0);
      range.setEnd(s2.firstChild, s2.firstChild.length);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return sel.toString();
    });
    assert.equal(selectedText, 'First sentence for reading. Second sentence with another clause');

    // Switching to listening mode hides toggles and sentence speakers; switching back restores them.
    await page.locator('[data-mode="listening"]').click();
    assert.equal(await p1Toggle.isVisible(), false);
    assert.equal(await p1Speak1.isVisible(), false);
    await page.locator('[data-mode="reading"]').click();
    assert.equal(await p1Toggle.isVisible(), true);
    assert.equal(await p1Speak1.isVisible(), true);

    // Turning off P1 toggle hides P1 speakers again and hides reading-mode speed control.
    await p1Toggle.click();
    assert.equal(await p1Toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(await p1Speak1.isVisible(), false);
    assert.equal(await speedSelect.isVisible(), false);

    console.log('PASS: reading-mode paragraph speaker toggle and per-sentence playback');
  } finally {
    await browser?.close();
    server.close();
  }
})();
