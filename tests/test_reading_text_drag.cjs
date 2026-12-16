const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const session = {
  id: 'text-editor-drag-test',
  title: '文本框拖动测试',
  level: 'CET-4',
  subtitle: 'test',
  paragraphs: [
    { label: 'P1', sentences: [{ sid: 'p1s1', html: 'First paragraph ongoing relationships test.' }] },
    { label: 'P2', sentences: [{ sid: 'p2s1', html: 'Second paragraph target anchor sentence.' }] }
  ],
  questions: [{ number: 1, prompt: 'Test?', options: ['A', 'B'], answerIndex: 0, hints: [] }],
  answers: {}
};

let strokes = [];
function sendJson(response, data) {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/api/session') return sendJson(response, session);
  if (url.pathname === '/api/listening-state') return sendJson(response, { state: {} });
  if (url.pathname === '/api/voices') return sendJson(response, { voices: [{ id: 'en-US-JennyNeural', label: 'Jenny' }] });
  if (url.pathname === '/api/reading-marks') return sendJson(response, { marks: [] });
  if (url.pathname === '/api/dictionary') return sendJson(response, { word: 'ongoing', phonetic: '', translation: 'adj. 进行中的', lemma: null, source: 'ECDICT' });
  if (url.pathname === '/api/reading-ink') {
    if (request.method === 'GET') return sendJson(response, { strokes });
    let raw = '';
    request.on('data', part => { raw += part; });
    request.on('end', () => {
      const data = JSON.parse(raw);
      if (data.action === 'add') strokes.push(data.stroke);
      if (data.action === 'delete') strokes = strokes.filter(s => !data.ids.includes(s.id));
      if (data.action === 'replace') {
        strokes = strokes.filter(s => !data.remove.includes(s.id));
        for (const s of data.strokes) if (!strokes.some(x => x.id === s.id)) strokes.push(s);
      }
      sendJson(response, { strokes });
    });
    return;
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
    await page.waitForFunction(() => window.readingListening?.inkLoaded);

    // Double-click P1 to open active text editor, type text, then drag handle down to P2.
    const p1Box = await page.locator('#p1s1').boundingBox();
    const p2Box = await page.locator('#p2s1').boundingBox();
    await page.mouse.dblclick(p1Box.x + 40, p1Box.y + 8);
    const wrap = page.locator('.ink-text-editor-wrap');
    const editor = page.locator('.ink-text-editor');
    const handle = page.locator('.ink-text-drag');
    await wrap.waitFor({ state: 'visible' });
    await handle.waitFor({ state: 'visible' });
    await editor.type('前进的；进行的');

    const beforeWrap = await wrap.boundingBox();
    const handleBox = await handle.boundingBox();
    const dx = 65;
    const dy = (p2Box.y - p1Box.y) + 4;
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2 + dx, handleBox.y + handleBox.height / 2 + dy, { steps: 5 });
    await page.mouse.up();

    const afterWrap = await wrap.boundingBox();
    assert.ok(Math.abs((afterWrap.x - beforeWrap.x) - dx) < 2, 'editor should move horizontally by drag delta');
    assert.ok(Math.abs((afterWrap.y - beforeWrap.y) - dy) < 2, 'editor should move vertically by drag delta');

    // Textarea keeps focus after dragging so typing continues seamlessly.
    await page.keyboard.type('！');
    assert.equal(await editor.inputValue(), '前进的；进行的！');

    // Commit with Enter and verify saved .ink-text-box stays at dragged position and re-anchors to P2.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.readingListening.inkStrokes.length === 1 && !document.querySelector('.ink-text-editor-wrap'));
    const savedBox = await page.locator('.ink-text-box').boundingBox();
    assert.ok(Math.abs(savedBox.x - afterWrap.x) < 4, 'saved box x matches dragged editor x');
    assert.ok(Math.abs(savedBox.y - afterWrap.y) < 4, 'saved box y matches dragged editor y');
    assert.equal(strokes[0].anchor, 'P2', 'moving across paragraphs re-anchors text note to destination paragraph');

    // Turn on Pencil text tool, reopen existing text box, drag again, and verify persistence.
    await page.locator('[data-toggle="pencil"]').click();
    await page.locator('[data-pencil-text]').click();
    await page.locator('.ink-text-box').click();
    await wrap.waitFor({ state: 'visible' });
    const h2 = await handle.boundingBox();
    await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
    await page.mouse.down();
    await page.mouse.move(h2.x + h2.width / 2 - 25, h2.y + h2.height / 2 - 12, { steps: 4 });
    await page.mouse.up();
    const afterSecondDrag = await wrap.boundingBox();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.ink-text-editor-wrap'));
    await page.evaluate(() => window.readingListening.inkQueue);
    const savedBox2 = await page.locator('.ink-text-box').boundingBox();
    assert.ok(Math.abs(savedBox2.x - afterSecondDrag.x) < 4, 're-edited box saves updated x');
    assert.ok(Math.abs(savedBox2.y - afterSecondDrag.y) < 4, 're-edited box saves updated y');

    console.log('PASS: active text annotation editor can be dragged smoothly and persists new position');
  } finally {
    await browser?.close();
    server.close();
  }
})();
