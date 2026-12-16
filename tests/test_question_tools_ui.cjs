const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium, webkit, devices } = require('playwright');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-questions-'));
const id = 'question-tools-test';
const options = ['A. Read more', 'B. Wait longer', 'C. Ask a friend', 'D. Take a walk'];
const optionsZh = ['多读书。', '再等一会儿。', '问问朋友。', '散散步。'];
const question = (number, prompt, translation = {}) => ({ number, prompt, options, ...translation,
  answerIndex: 0, cat: 'reading', pill: '细节题', explain: '原文提到阅读。', evidenceSid: 's1', hints: [{ title: '定位', body: '读第一段。' }] });
fs.writeFileSync(path.join(temp, 'session.json'), JSON.stringify({
  id, title: '题卡测试', level: 'CET-4', subtitle: '题目翻译与笔迹', answers: {}, notes: [],
  paragraphs: Array.from({ length: 12 }, (_, i) => ({ label: `P${i+1}`,
    sentences: [{ sid: `s${i+1}`, html: 'Reading helps us learn new words and understand how they fit into a sentence.' }] })),
  questions: [question(46, 'What helps us learn?'), question(47, 'What does the author suggest?', { promptZh: '作者建议做什么？', optionsZh }),
    question(48, 'What is the main idea?')]
}));
fs.writeFileSync(path.join(temp, 'translations.json'), JSON.stringify({ [id]: {
  'What helps us learn?': { promptZh: '什么能帮助我们学习？', options, optionsZh },
  'What is the main idea?': { options: [...options].reverse(), optionsZh },
} }));
const server = spawn('python3', ['-c', `
import sys
from pathlib import Path
import reading_studio_local as studio
import reading_listening as listening
root = Path(sys.argv[1])
studio.SESSION_FILE = root / 'session.json'
studio.INK_FILE = root / 'ink.json'
studio.MARKS_FILE = root / 'marks.json'
studio.HISTORY_DIR = root / 'history'
studio.READINGS_DIR = root / 'readings'
studio.EVENTS_FILE = root / 'events.jsonl'
studio.QUESTION_TRANSLATIONS_FILE = root / 'translations.json'
listening.STATE_FILE = root / 'listening.json'
studio.post_tracker = lambda *args: True
server = studio.ReadingHTTPServer(('127.0.0.1', 0), studio.Handler)
print(server.server_port, flush=True)
server.serve_forever()
`, temp], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
const serverClosed = new Promise(resolve => server.once('close', resolve));
const sketch = '.question-ink-layer path[data-stroke-id]';
const toggle = '[data-toggle="pencil"]';
const language = '.question-translation summary';
const text = '.question-translation p';
const choice = i => `.option:has(input[value="${i}"])`;
const picked = async (page, i) => assert.equal(await page.locator(`${choice(i)} input`).isChecked(), true);
const count = (page, n) => page.waitForFunction(({ sketch, n }) => document.querySelectorAll(sketch).length === n, { sketch, n });
const draw = async (page, target) => {
  const element = page.locator(target);
  await element.scrollIntoViewIfNeeded();
  const { x, y, height } = await element.boundingBox();
  await page.mouse.move(x + 24, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 67, y + height / 2 + 2, { steps: 5 });
  await page.mouse.up();
};
const translatedChoices = async page => {
  assert.deepEqual(await page.locator('.option-text > span:first-child').allTextContents(), options);
  assert.deepEqual(await page.locator('.option-translation:visible').allTextContents(), optionsZh);
};

(async () => {
  let desktopBrowser, tabletBrowser;
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(chunk.toString())));
      server.once('exit', code => reject(Error(`test server exited: ${code}`)));
      server.once('error', reject);
    });
    [desktopBrowser, tabletBrowser] = await Promise.all([
      chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] }),
      webkit.launch()
    ]);
    const desktop = await desktopBrowser.newPage({ viewport: { width: 1280, height: 800 } });
    const tablet = await tabletBrowser.newPage(devices['iPad (gen 7)']);
    await Promise.all([desktop, tablet].map(async page => {
      page.setDefaultTimeout(6000);
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => window.readingListening?.inkLoaded);
      assert.equal(await page.locator('.prompt').textContent(), 'What helps us learn?');
      assert.equal(await page.getByRole('button', { name: '涂鸦', exact: true }).count(), 1);
      assert.equal(await page.locator('.pencil-palette').count(), 1);
      assert.equal(await page.locator(text).isVisible(), false);
      assert.equal(await page.locator('.option-translation:visible').count(), 0);
    }));

    await desktop.locator(toggle).click();
    await draw(desktop, '#paragraph-P1 .para-text');
    await tablet.waitForFunction(() => document.querySelectorAll('.reading-ink-layer path[data-stroke-id]').length === 1);
    await desktop.locator(choice(0)).click();
    await draw(desktop, choice(1));
    await picked(desktop, 0);
    await count(tablet, 1);
    const pos = async () => desktop.locator(sketch).evaluate(el => el.getBBox().y);
    const previous = await pos();
    await desktop.locator(language).click();
    assert.equal(await desktop.locator(text).innerText(), '什么能帮助我们学习？');
    await translatedChoices(desktop);
    await desktop.waitForFunction(({ sketch, previous }) => document.querySelector(sketch).getBBox().y > previous + 15, { sketch, previous });
    await picked(desktop, 0);
    assert.match(await desktop.locator('#hint').innerText(), /0\/1/);
    const inkSaved = desktop.waitForResponse(response => response.url().endsWith('/api/reading-ink') && response.request().method() === 'POST');
    await draw(desktop, `${choice(2)} .option-translation`);
    const inkData = await (await inkSaved).json();
    const translatedStroke = inkData.strokes.find(stroke => stroke.anchorPart === 'option-translation-2');
    assert.ok(translatedStroke, 'writing on an option translation should stay attached to that Chinese line');
    await desktop.locator(language).click();
    assert.equal(await desktop.locator('.option-translation:visible').count(), 0);
    await desktop.waitForFunction(id => document.querySelector(`path[data-stroke-id="${id}"]`)?.getAttribute('d') === '', translatedStroke.id);
    await desktop.locator(language).click();
    await desktop.waitForFunction(id => document.querySelector(`path[data-stroke-id="${id}"]`)?.getAttribute('d')?.length > 0, translatedStroke.id);

    await tablet.locator('#question-paper').evaluate(el => el.scrollIntoView({ block: 'start' }));
    assert.ok(await tablet.evaluate(() => scrollY > 400), 'tablet should be scrolled past the article');
    const toolbar = await tablet.locator('#listening-toolbar').boundingBox();
    assert.ok(toolbar.y >= 0 && toolbar.y < 5, 'the shared tools stay in reach at the questions');
    await tablet.locator(toggle).tap();
    await tablet.locator(choice(0)).tap();
    await tablet.locator(`${choice(1)} input`).evaluate(input => {
      const r = input.getBoundingClientRect(), x = r.x + 5, y = r.y + 5;
      for (const [type, dx] of [['pointerdown', 0], ['pointermove', 10], ['pointerup', 30], ['click', 30]]) {
        input.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'pen',
          pointerId: 19, pressure: .6, buttons: type === 'pointerup' || type === 'click' ? 0 : 1, clientX: x + dx, clientY: y }));
      }
    });
    assert.equal(await tablet.locator(`${choice(1)} input`).isChecked(), false, 'a pen stroke must not select an option');
    await picked(tablet, 0);
    await tablet.locator(language).tap();
    assert.equal(await tablet.locator(text).isVisible(), true);
    await translatedChoices(tablet);
    await count(desktop, 3);
    await tablet.locator('[data-pencil-undo]').tap();
    await count(desktop, 2);
    await tablet.locator('[data-pencil-redo]').tap();
    await count(desktop, 3);
    await tablet.reload();
    await count(tablet, 3);
    assert.equal(await tablet.locator(text).isVisible(), false);
    assert.equal(await tablet.locator('.option-translation:visible').count(), 0);

    await desktop.getByRole('button', { name: '第 47 题' }).click();
    await count(desktop, 0);
    assert.equal(await desktop.locator(text).isVisible(), false);
    await desktop.locator(language).click();
    assert.equal(await desktop.locator(text).innerText(), '作者建议做什么？');
    await translatedChoices(desktop);
    await desktop.locator(choice(0)).click();
    await desktop.locator('#hint').click();
    assert.equal(await desktop.locator(text).isVisible(), true);
    await picked(desktop, 0);
    await desktop.getByRole('button', { name: '第 48 题' }).click();
    assert.equal(await desktop.locator(language).count(), 0);
    await desktop.getByRole('button', { name: '第 46 题' }).click();
    await count(desktop, 3);
    assert.equal(await desktop.locator(text).isVisible(), false);
    await desktop.locator(language).click();
    await desktop.locator(choice(0)).click();
    const saved = desktop.waitForResponse('**/api/answer');
    await desktop.getByRole('button', { name: '检查答案' }).click();
    assert.deepEqual((await (await saved).json()).answer, { chosenIdx: 0, ok: true, guess: false, hintsUsed: 0 });
    console.log('PASS: one sticky toolbar, passage and question ink, folded stem and choice translations, answer state, and two-way ink sync');
  } finally {
    await Promise.all([desktopBrowser?.close(), tabletBrowser?.close()]);
    server.kill();
    await serverClosed;
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
