const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const root = path.resolve(__dirname, '..');
const voice = 'en-US-JennyNeural';
const session = {
  id: 'shortcut-test', title: '快捷键测试', level: 'CET-4', subtitle: 'test',
  paragraphs: [
    { label: 'P1', sentences: [{ sid: 's1', html: 'That makes sense.' }, { sid: 's2', html: 'We practice all of the time.' }] },
    { label: 'P2', sentences: [{ sid: 's3', html: 'Third sentence.' }, { sid: 's4', html: 'Fourth sentence.' }] }
  ],
  questions: [{ number: 46, prompt: 'Test?', options: ['A', 'B'], answerIndex: 0, hints: [] }], answers: {}
};
const sound = Buffer.alloc(44 + 8000 * 2 * 12);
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
  if (url.pathname === '/api/listening') {
    const paragraph = session.paragraphs.find(item => item.label === url.searchParams.get('paragraph'));
    let offset = 0;
    const words = [], sentences = paragraph.sentences.map((item, index) => {
      const start = index * 4;
      for (const [wordIndex, match] of [...item.html.matchAll(/[A-Za-z]+/g)].entries()) {
        words.push({ sid: item.sid, charStart: offset + match.index, charEnd: offset + match.index + match[0].length,
          start: start + wordIndex, end: start + wordIndex + 0.8 });
      }
      offset += item.html.length + 1;
      return { sid: item.sid, start, end: start + 1.8 };
    });
    return sendJson(response, { voice, audioUrl: '/test-audio.wav', words, sentences });
  }
  if (url.pathname === '/test-audio.wav') {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0, end = range && range[2] ? Number(range[2]) : sound.length - 1;
    const headers = { 'Content-Type': 'audio/wav', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${sound.length}`;
    response.writeHead(range ? 206 : 200, headers);
    return response.end(sound.subarray(start, end + 1));
  }
  const files = {
    '/': ['reading_studio.html', 'text/html'], '/reading_listening.js': ['reading_listening.js', 'text/javascript'],
    '/reading_listening.css': ['reading_listening.css', 'text/css'], '/reading_lookup.js': ['reading_lookup.js', 'text/javascript'],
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
    const useWebKit = process.env.READING_BROWSER === 'webkit';
    browser = useWebKit ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true,
      executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage(useWebKit ? { ...devices['iPad (gen 7)'] } : {});
    page.setDefaultTimeout(6000);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('[data-mode="listening"]').click();
    const play = page.locator('#paragraph-P1 [data-act="play"]');
    await play.click();
    await page.waitForFunction(() => window.readingListening?.track && !window.readingListening.audio.paused);
    await play.focus();

    async function at(label, unit) {
      await page.waitForFunction(([p, u]) => window.readingListening.active === p && window.readingListening.unit === u &&
        !!window.readingListening.track && !window.readingListening.audio.paused, [label, unit]);
    }
    await page.keyboard.press('ArrowRight'); await at('P1', 1);
    await page.keyboard.press('ArrowLeft'); await at('P1', 0);
    await page.keyboard.press('ArrowRight'); await at('P1', 1);
    await page.keyboard.press('ArrowRight'); await at('P2', 0);
    await page.keyboard.press('ArrowLeft'); await at('P1', 1);
    await page.keyboard.press('ArrowRight'); await at('P2', 0);
    await page.keyboard.press('ArrowRight'); await at('P2', 1);
    await page.keyboard.press('ArrowRight'); await at('P2', 1);

    await page.locator('#paragraph-P2 [data-act="cloze"]').click();
    const blank = page.locator('#paragraph-P2 .inline-blank').first();
    await blank.fill('abcd');
    await blank.evaluate(el => el.setSelectionRange(2, 2));
    await page.keyboard.press('ArrowLeft');
    assert.equal(await blank.evaluate(el => el.selectionStart), 1, 'arrow keys must move the caret in cloze inputs');
    assert.deepEqual(await page.evaluate(() => [window.readingListening.active, window.readingListening.unit]), ['P2', 1]);

    const seek = page.locator('#paragraph-P2 .listen-seek');
    await page.evaluate(() => { window.readingListening.audio.pause(); window.readingListening.audio.currentTime = 5; });
    await seek.focus();
    const before = Number(await seek.inputValue());
    await page.keyboard.press('ArrowLeft');
    assert.ok(Number(await seek.inputValue()) < before, 'arrow keys must adjust the audio slider');
    assert.deepEqual(await page.evaluate(() => [window.readingListening.active, window.readingListening.unit]), ['P2', 1]);

    await page.locator('#paragraph-P2 [data-act="cloze"]').click();
    await page.evaluate(() => {
      const token = document.querySelector('#paragraph-P1 .listen-token');
      const range = document.createRange(); range.selectNodeContents(token);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.body.focus();
    });
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(await page.evaluate(() => [window.readingListening.active, window.readingListening.unit]), ['P2', 1], 'text selection keeps its arrow keys');
    await page.evaluate(() => window.getSelection().removeAllRanges());
    const modified = await page.evaluate(() => {
      const event = new KeyboardEvent('keydown', { code: 'ArrowLeft', key: 'ArrowLeft', ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event); return event.defaultPrevented;
    });
    assert.equal(modified, false, 'browser shortcuts must not be intercepted');
    await page.locator('[data-mode="reading"]').click();
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(await page.evaluate(() => [window.readingListening.active, window.readingListening.unit]), ['P2', 1], 'reading mode does not change playback');

    await page.locator('[data-mode="listening"]').click();
    await page.locator('#s2 .listen-token').first().click(); await at('P1', 1);
    const p1 = page.locator('#paragraph-P1');
    await p1.locator('[data-act="cloze"]').click();
    const kind = p1.getByRole('combobox', { name: 'P1 挖什么' });
    const scope = p1.getByRole('combobox', { name: 'P1 挖哪里' });
    const target = p1.getByRole('combobox', { name: 'P1 第几句' });
    assert.equal(await kind.count(), 1, 'cloze has a type selector');
    await kind.selectOption('phrase');
    await scope.selectOption('sentence');
    assert.equal(await target.inputValue(), 's2', 'sentence cloze starts at the currently playing sentence');
    assert.equal(await p1.locator('#s1').textContent(), 'That makes sense.');
    const phrase = p1.locator('#s2 .inline-blank');
    assert.equal(await phrase.count(), 1, 'a multiword phrase uses one input');
    assert.equal(await p1.locator('#s2').textContent(), 'We practice .', 'punctuation outside the blank stays visible');
    await phrase.fill(' ALL of  the time ');
    assert.equal(await page.locator('#cloze-hover-answer').isVisible(), false, 'answers are hidden by default');
    await p1.locator('[data-act="cloze-check"]').click();
    assert.equal(await phrase.getAttribute('aria-invalid'), 'false');
    await p1.locator('[data-act="cloze-answer"]').click();
    assert.equal(await p1.locator('.inline-answer:visible').textContent(), 'all of the time');
    await p1.locator('[data-act="cloze-answer"]').click();
    await p1.getByRole('checkbox', { name: 'P1 悬停显示答案' }).check();
    await phrase.focus();
    assert.equal(await page.locator('#cloze-hover-answer').textContent(), 'all of the time');
    await p1.getByRole('checkbox', { name: 'P1 悬停显示答案' }).uncheck();

    await play.focus(); await page.keyboard.press('ArrowLeft'); await at('P1', 0);
    assert.equal(await target.inputValue(), 's2', 'audio does not move a draft to another sentence');
    assert.equal(await phrase.inputValue(), ' ALL of  the time ');
    await scope.selectOption('paragraph');
    const density = p1.getByRole('slider', { name: 'P1 挖空比例' });
    await density.fill('100');
    assert.equal(await p1.locator('.inline-blank').count(), 2, '100% blanks both eligible phrases in paragraph scope');
    assert.equal(await phrase.inputValue(), ' ALL of  the time ');
    await scope.selectOption('sentence');
    await target.selectOption('s1');
    await p1.locator('#s1 .inline-blank').fill('make sense');
    await p1.locator('[data-act="cloze-check"]').click();
    assert.equal(await p1.locator('#s1 .inline-blank').getAttribute('aria-invalid'), 'true', 'cloze requires the original word form');
    await p1.locator('[data-act="cloze-retry"]').click();
    await kind.selectOption('focus');
    assert.equal(await p1.locator('#s1 .inline-blank').count(), 2);
    assert.equal((await p1.locator('#s1').textContent()).trimStart().startsWith('That '), true, 'focus mode leaves common function words visible');
    await kind.selectOption('phrase');
    await target.selectOption('s2');
    assert.equal(await phrase.inputValue(), ' ALL of  the time ', 'retry in a different sentence preserves this draft');
    await page.reload();
    await page.waitForSelector('#paragraph-P1 .listen-token');
    assert.equal(await p1.locator('.inline-blank').count(), 0, 'cloze does not auto-open on refresh');
    await page.locator('[data-mode="listening"]').click();
    await p1.locator('[data-act="cloze"]').click();
    assert.equal(await kind.inputValue(), 'phrase');
    assert.equal(await scope.inputValue(), 'sentence');
    assert.equal(await target.inputValue(), 's2');
    assert.equal(await density.inputValue(), '100');
    assert.equal(await phrase.inputValue(), ' ALL of  the time ');
    console.log('PASS: sentence shortcuts, cloze types and scope, phrase grading and saved drafts');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
