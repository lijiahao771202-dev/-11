const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium, webkit, devices } = require('playwright');

const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-ink-sync-'));
fs.writeFileSync(path.join(tmp, 'session.json'), JSON.stringify({
  id: 'ink-sync-test', title: '涂鸦同步测试', level: 'CET-4', answers: {},
  paragraphs: [{ label: 'P1', sentences: [{ sid: 's1', html: 'Reading helps us learn new ideas.' }] }],
  sentenceAnalysis: { s1: {
    translation: '阅读帮助我们学习新想法。',
    readingSteps: [{ en: 'Reading helps us', zh: '阅读帮助我们' }, { en: 'learn new ideas', zh: '学习新想法' }],
    grammar: [{ label: '主语', focus: 'Reading', body: 'Reading 是主语。' }]
  } },
  questions: [{ number: 46, prompt: 'Test?', options: ['A', 'B'], answerIndex: 0 }]
}));
const server = spawn('python3', ['-c', `
import sys
from pathlib import Path
import reading_studio_local as studio
import reading_listening as listening
root = Path(sys.argv[1])
studio.SESSION_FILE = root / 'session.json'
studio.INK_FILE = root / 'ink.json'
studio.MARKS_FILE = root / 'marks.json'
studio.ANALYSIS_EXTRA_FILE = root / 'analysis.json'
studio.HISTORY_DIR = root / 'history'
listening.STATE_FILE = root / 'listening.json'
server = studio.ReadingHTTPServer(('127.0.0.1', 0), studio.Handler)
print(server.server_port, flush=True)
server.serve_forever()
`, tmp], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
const serverClosed = new Promise(resolve => server.once('close', resolve));
const strokeSelector = '.reading-ink-layer path[data-stroke-id]';
const original = '#paragraph-P1 .para-text';
const waitForStrokes = (page, count) => page.waitForFunction(({ selector, count }) =>
  document.querySelectorAll(selector).length === count, { selector: strokeSelector, count });
const sameStrokes = async (a, b) => {
  const ids = page => page.locator(strokeSelector).evaluateAll(paths => paths.map(el => el.dataset.strokeId));
  assert.deepEqual(await ids(a), await ids(b));
};
const penStroke = (page, id, x) => page.locator(original).evaluate((el, { id, x }) => {
  const r = el.getBoundingClientRect();
  for (const [type, dx, dy] of [['pointerdown', 0, 14], ['pointermove', 20, 20], ['pointerup', 45, 15]]) {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'pen',
      pointerId: id, pressure: .5, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + x + dx, clientY: r.top + dy }));
  }
}, { id, x });
async function mouseStroke(page, x) {
  const r = await page.locator(original).boundingBox();
  await page.mouse.move(r.x + x, r.y + 15);
  await page.mouse.down();
  await page.mouse.move(r.x + x + 25, r.y + 22, { steps: 4 });
  await page.mouse.move(r.x + x + 45, r.y + 15, { steps: 4 });
  await page.mouse.up();
}

(async () => {
  let tabletBrowser, desktopBrowser;
  let releaseRead;
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(chunk.toString())));
      server.once('exit', code => reject(new Error(`test server exited: ${code}`)));
      server.once('error', reject);
    });
    tabletBrowser = await webkit.launch();
    desktopBrowser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const tablet = await tabletBrowser.newPage(devices['iPad (gen 7)']);
    const desktop = await desktopBrowser.newPage({ viewport: { width: 1280, height: 800 } });
    await Promise.all([tablet, desktop].map(async page => {
      page.setDefaultTimeout(5500);
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => window.readingListening?.inkLoaded);
    }));

    await tablet.locator('[data-toggle="pencil"]').tap();
    await tablet.locator('.paragraph-analysis > summary').tap();
    const analysisNumber = tablet.locator(original).getByRole('button', { name: '查看片段 2 的解析' });
    const explanation = tablet.locator('#analysis-popover');
    await analysisNumber.tap();
    assert.equal(await explanation.isVisible(), true, 'finger tap opens the numbered explanation with doodling enabled');
    assert.match(await explanation.innerText(), /学习新想法/);
    await analysisNumber.tap();
    assert.equal(await explanation.isVisible(), false, 'another tap closes the explanation');
    await analysisNumber.evaluate(el => el.dispatchEvent(new PointerEvent('click', {
      bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 9, detail: 1
    })));
    assert.equal(await explanation.isVisible(), false, 'the pen does not open the explanation');

    await penStroke(tablet, 10, 10);
    await waitForStrokes(desktop, 1);
    await sameStrokes(tablet, desktop);
    await tablet.locator('.pencil-options > summary').tap();
    await tablet.locator('[data-pencil-eraser-all]').tap();
    await penStroke(tablet, 11, 10);
    await waitForStrokes(desktop, 0);
    await tablet.locator('[data-pencil-undo]').tap();
    await waitForStrokes(desktop, 1);
    assert.ok(await desktop.locator('[data-pencil-undo]').isDisabled(), 'remotely added strokes are not added to the local undo stack');

    await desktop.locator('[data-toggle="pencil"]').click();
    await desktop.locator('.paragraph-analysis > summary').click();
    await desktop.locator(original).getByRole('button', { name: '查看片段 1 的解析' }).click();
    assert.equal(await desktop.locator('#analysis-popover').isVisible(), true, 'a mouse can click an explanation while doodling');
    await desktop.getByRole('button', { name: '关闭片段解析' }).click();
    await mouseStroke(desktop, 70);
    await waitForStrokes(tablet, 2);
    assert.ok(await tablet.locator('[data-pencil-redo]').isEnabled(), 'receiving desktop ink preserves the tablet redo stack');
    await tablet.locator('[data-pencil-redo]').tap();
    await waitForStrokes(desktop, 1);
    await sameStrokes(tablet, desktop);

    const held = new Promise(resolve => { releaseRead = resolve; });
    let captured;
    const gotOldSnapshot = new Promise(resolve => { captured = resolve; });
    const oldRead = desktop.waitForResponse(response => response.headers()['x-test-snapshot'] === 'old');
    await desktop.route('**/api/reading-ink?*', async route => {
      const response = await route.fetch({ headers: { ...route.request().headers(), 'if-none-match': '' } });
      captured();
      await held;
      await route.fulfill({ response, headers: { ...response.headers(), 'x-test-snapshot': 'old' } });
    }, { times: 1 });
    await gotOldSnapshot;
    await tablet.locator('[data-pencil-pen]').tap();
    await Promise.all([penStroke(tablet, 12, 130), mouseStroke(desktop, 180)]);
    await Promise.all([tablet, desktop].map(page => page.evaluate(() => window.readingListening.inkQueue)));
    const localId = await desktop.locator(strokeSelector).last().getAttribute('data-stroke-id');
    releaseRead();
    await oldRead;
    await desktop.waitForFunction(() => !window.readingListening.inkLoading);
    assert.ok(await desktop.locator(`path[data-stroke-id="${localId}"]`).count(), 'a delayed snapshot cannot remove the latest local stroke');
    await Promise.all([waitForStrokes(tablet, 3), waitForStrokes(desktop, 3)]);
    await sameStrokes(tablet, desktop);
    console.log('PASS: touch explanations, mouse drawing, two-way ink sync, erase/undo/redo, and concurrent saved strokes');
  } finally {
    releaseRead?.();
    await Promise.all([tabletBrowser?.close(), desktopBrowser?.close()]);
    server.kill();
    await serverClosed;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
