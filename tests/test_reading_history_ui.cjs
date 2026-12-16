const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium, webkit } = require('playwright');

const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-history-ui-'));
const readings = path.join(tmp, 'readings');
fs.mkdirSync(readings);
function article(id, answer = {}) {
  return { id, title: id === 'current' ? '当前阅读' : '历史阅读', level: 'CET-4', subtitle: '测试文章',
    paragraphs: [{ label: 'P1', sentences: [{ sid: 's1', html: 'Reading helps us learn new ideas.' }] }],
    sentenceAnalysis: { s1: { translation: '阅读帮助我们学习新想法。',
      readingSteps: [{ en: 'Reading helps us', zh: '阅读帮助我们' }, { en: 'learn new ideas', zh: '学习新想法' }],
      grammar: [{ label: '主语', focus: 'Reading', body: 'Reading 是主语，表示阅读。' }] } },
    questions: [{ number: 46, prompt: 'What helps us learn?', options: ['A. Reading', 'B. Waiting'],
      answerIndex: 0, cat: 'reading', pill: 'detail', hints: [], explain: '原文提到阅读。' }],
    answers: answer, notes: [] };
}
const completed = { 0: { chosenIdx: 1, ok: false, guess: false, hintsUsed: 0 } };
const current = { ...article('current'), exam: { type: 'CET-4', year: 2024, month: 12, set: 1, passage: 1 } };
const old = { ...article('old', completed), exam: { type: 'CET-4', year: 2024, month: 6, set: 2, passage: 1 } };
const sampleRows = [old,
  { ...article('cet6'), title: '六级待练', exam: { type: 'CET-6', year: 2025, month: 6, set: 2 }, queued: true },
  { ...article('cet6-old', completed), title: '六级已完成', exam: { type: 'CET-6', year: 2025, month: 6, set: 3 }, completedAt: '2026-12-03T08:00:00+08:00' },
  { ...article('ielts'), title: '雅思阅读', level: 'IELTS Academic', queued: true },
  { ...article('other', completed), title: '其他文章', exam: { type: 'other' } }
];
current.addedAt = '2026-12-02T08:00:00+08:00';
sampleRows.forEach((row, index) => {row.addedAt = `2026-12-${String(index + 1).padStart(2, '0')}T09:00:00+08:00`;});
fs.writeFileSync(path.join(tmp, 'current.json'), JSON.stringify(current));
for (const data of sampleRows) fs.writeFileSync(path.join(readings, `${data.id}.json`), JSON.stringify(data));
fs.writeFileSync(path.join(tmp, 'events.jsonl'), JSON.stringify({ ts: '2026-12-03T23:00:00', path: '/finish', data: { mode: 'old', total: 1 } }) + '\n');
const code = `
import sys
from pathlib import Path
import reading_studio_local as s
import reading_listening as listening
root = Path(sys.argv[1])
s.SESSION_FILE = root / 'current.json'
s.HISTORY_DIR = root / 'history'
s.READINGS_DIR = root / 'readings'
s.EVENTS_FILE = root / 'events.jsonl'
s.INK_FILE = root / 'ink.json'
s.MARKS_FILE = root / 'marks.json'
listening.STATE_FILE = root / 'listening.json'
s.post_tracker = lambda *args: True
server = s.ReadingHTTPServer(('127.0.0.1', 0), s.Handler)
print(server.server_port, flush=True)
server.serve_forever()
`;
const server = spawn('python3', ['-c', code, tmp], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let serverErrors = '';
server.stderr.on('data', chunk => { serverErrors += chunk; });

(async () => {
  let browser;
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(chunk.toString().trim())));
      server.once('exit', code => reject(new Error(`server exited: ${code} ${serverErrors}`)));
    });
    browser = process.env.READING_BROWSER === 'webkit' ? await webkit.launch()
      : await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    page.setDefaultTimeout(7000);
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('#paragraph-P1 .listen-token');
    await page.route('**/api/history', async route => {
      const response = await route.fetch();
      const data = await response.json();
      for (const row of data.articles) delete row.isRead;
      await route.fulfill({response, json: data});
    });
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="old"] time').waitFor();
    assert.match(await page.locator('[data-article-id="old"] .history-read-tag').innerText(), /已读/,
      'completed articles stay read when an older running service omits the new read flag');
    await page.unroute('**/api/history');
    assert.equal(await page.locator('[data-history-id="old"] time').getAttribute('datetime'), '2026-12-03');
    assert.match(await page.locator('[data-history-id="current"]').innerText(), /未开始 · 0\/1/);
    const order = () => page.locator('[data-history-id]').evaluateAll(rows => rows.map(row => row.dataset.historyId));
    assert.equal(await page.locator('#history-sort').inputValue(), 'added', 'newly added is the default order');
    assert.equal((await order())[0], 'other', 'newest article comes first even if already completed');
    await page.locator('#history-sort').selectOption('pending');
    assert.deepEqual(new Set((await order()).slice(0, 3)), new Set(['current', 'cet6', 'ielts']), 'pending articles precede completed ones');
    await page.locator('#history-sort').selectOption('completed');
    assert.deepEqual((await order()).slice(0, 3), ['old', 'cet6-old', 'other'], 'completion sorting uses the time within a date and keeps unknown dates before unfinished work');
    await page.locator('#history-sort').selectOption('exam');
    assert.deepEqual((await order()).slice(0, 4), ['cet6', 'cet6-old', 'current', 'old'], 'exam sorting uses dates, set numbers and passage numbers');
    await page.locator('[data-exam="CET-6"]').click();
    assert.deepEqual(await order(), ['cet6', 'cet6-old']);
    assert.match(await page.locator('[data-history-id="cet6"]').innerText(), /2025 年 6 月 · 第 2 套/);
    await page.reload();
    await page.waitForSelector('#paragraph-P1 .listen-token');
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="cet6-old"]').waitFor();
    assert.equal(await page.locator('#history-sort').inputValue(), 'exam');
    assert.equal(await page.locator('[data-exam="CET-6"]').getAttribute('aria-pressed'), 'true');
    for (const [filter, ids] of [['IELTS', ['ielts']], ['other', ['other']], ['CET-4', ['current', 'old']]]) {
      await page.locator(`[data-exam="${filter}"]`).click();
      assert.deepEqual(await order(), ids);
    }
    await page.locator('[data-exam="all"]').click();
    await page.locator('#history-sort').selectOption('pending');
    await page.locator('[data-reading-status="unread"]').click();
    assert.deepEqual(new Set(await order()), new Set(['current','cet6','ielts']));
    await page.locator('[data-article-id="current"] .history-read-tag').click();
    await page.locator('[data-article-id="current"]').waitFor({state:'detached'});
    await page.locator('[data-reading-status="read"]').click();
    assert.match(await page.locator('[data-article-id="current"] .history-read-tag').innerText(), /已读/);
    await page.locator('[data-article-id="current"] .history-read-tag').click();
    await page.locator('[data-article-id="current"]').waitFor({state:'detached'});
    await page.locator('[data-reading-status="all"]').click();
    await page.locator('#history-new-category').click();
    await page.locator('#history-category-name').fill('精读复习');
    await page.locator('#history-category-form button[type="submit"]').click();
    await page.locator('#history-category-form').waitFor({state:'hidden'});
    const categoryId = await page.locator('#history-category option').filter({hasText:'精读复习'}).getAttribute('value');
    await page.locator('[data-article-id="current"] [data-history-action="manage"]').click();
    await page.locator(`[data-article-id="current"] [data-category-id="${categoryId}"]`).check();
    await page.locator('[data-article-id="current"] [data-history-action="save-categories"]').click();
    await page.locator('[data-article-id="current"] .history-category-tag').waitFor();
    await page.locator('#history-category').selectOption(categoryId);
    assert.deepEqual(await order(), ['current']);
    await page.reload();
    await page.waitForSelector('#paragraph-P1 .listen-token');
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="current"]').waitFor();
    assert.equal(await page.locator('#history-category').inputValue(), categoryId, 'custom category filter survives reload');
    assert.deepEqual(await order(), ['current']);
    await page.locator('#history-category').selectOption('all');
    await page.locator('[data-article-id="old"] [data-history-action="manage"]').click();
    await page.locator('[data-article-id="old"] [data-history-action="delete"]').click();
    await page.locator('[data-article-id="old"] [data-history-action="confirm-delete"]').click();
    await page.locator('[data-article-id="old"]').waitFor({state:'detached'});
    await page.locator('[data-reading-status="deleted"]').click();
    assert.deepEqual(await order(), ['old']);
    await page.locator('[data-article-id="old"] [data-history-action="restore"]').click();
    await page.locator('[data-article-id="old"]').waitFor({state:'detached'});
    await page.locator('[data-reading-status="all"]').click();
    assert.match(await page.locator('[data-history-id="old"]').innerText(), /1\/1/);
    assert.match(await page.locator('[data-article-id="old"] .history-read-tag').innerText(), /已读/);
    assert(await page.locator('[data-article-id="old"] .history-read-tag').isDisabled(), 'completed articles are automatically read');
    await page.locator('.history-panel').screenshot({path:'/tmp/reading-history-library-desktop.png'});
    for (const [width,height] of [[834,1112],[390,844]]) {
      await page.setViewportSize({width,height});
      const bounds = await page.locator('.history-panel').boundingBox();
      assert(bounds.x>=0 && bounds.x+bounds.width<=width && bounds.y+bounds.height<=height, 'history panel fits touch viewport');
      await page.locator('[data-reading-status="unread"]').tap();
      assert.deepEqual(new Set(await order()), new Set(['current','cet6','ielts']));
      await page.locator('[data-reading-status="all"]').tap();
      await page.locator('.history-panel').screenshot({path:`/tmp/reading-history-library-${width}.png`});
    }
    await page.setViewportSize({width:1280,height:800});
    await page.locator('#reading-history summary').click();

    const paragraph = page.locator('#paragraph-P1');
    const original = paragraph.locator('.para-text');
    const marker = original.getByRole('button', { name: '查看笔记' });
    const preview = page.locator('#reading-note-preview');
    const selectPhrase = () => original.evaluate(el => {
      const [first, last] = el.querySelectorAll('.listen-token');
      const range = document.createRange();
      range.setStart(first.firstChild, 0);
      range.setEnd(last.firstChild, last.firstChild.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    const addNote = async text => {
      await selectPhrase();
      await page.locator('#listen-selection').getByRole('button', { name: '记笔记' }).click();
      await page.getByLabel('笔记内容').fill(text);
      await page.getByRole('button', { name: '保存笔记', exact: true }).click();
      await marker.waitFor();
      await page.locator('.personal-notes').waitFor({ state: 'hidden' });
    };
    const note = 'Reading 在这里是主语。\n<保留为纯文本>';
    await addNote(note);
    assert.equal(await original.textContent(), 'Reading helps us learn new ideas.');
    const markBox = await marker.boundingBox(), wordBox = await original.locator('[data-token="helps"]').boundingBox();
    assert.ok(markBox.width <= 16 && Math.abs(markBox.x + markBox.width / 2 - wordBox.x - wordBox.width) <= 10,
      'the small note marker is placed just beside the annotated phrase');
    await marker.hover();
    await preview.waitFor();
    assert.equal(await preview.locator('.note-preview-entry p').textContent(), note);
    await paragraph.locator('.para-label').hover();
    await preview.waitFor({ state: 'hidden' });
    await original.locator('[data-token="Reading"]').hover();
    await preview.waitFor();
    assert.equal(await preview.getAttribute('role'), 'tooltip');
    await selectPhrase();
    await page.locator('#listen-selection').getByRole('button', { name: '清除标记' }).click();
    await original.locator('.reading-mark-line').waitFor({ state: 'detached' });
    await marker.waitFor();

    await page.locator('input[name="answer"]').first().check();
    await page.locator('#submit').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已保存'));
    assert.equal(await original.locator('.analysis-sent-trigger:visible').count(), 0, 'submitting an answer does not reveal analysis');
    await page.locator('#analysis-P1 > summary').click();
    const inlineAnalysis = original.locator('#s1 .analysis-sent-trigger:visible');
    await inlineAnalysis.first().waitFor();
    assert.equal(await inlineAnalysis.count(), 1, 'the original sentence has one sentence-level analysis control');
    await marker.waitFor();
    assert.equal(await original.textContent(), 'Reading helps us learn new ideas.', 'annotation controls do not change the selectable sentence');
    const acrossMarker = await original.evaluate(el => {
      const tokens = [...el.querySelectorAll('.listen-token')];
      const range = document.createRange();
      range.setStart(tokens[0].firstChild, 0);
      range.setEnd(tokens[4].firstChild, tokens[4].firstChild.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return getSelection().toString();
    });
    assert.equal(acrossMarker, 'Reading helps us learn new', 'selection across a marker contains only the original English');
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.screenshot({ path: '/tmp/reading-analysis-desktop.png' });
    await page.locator('[data-toggle="pencil"]').click();
    await page.evaluate(() => {
      const p = document.getElementById('paragraph-P1'), r = p.getBoundingClientRect();
      [[30, 20], [50, 25], [70, 20]].forEach((point, index) => p.dispatchEvent(new PointerEvent(index === 0 ? 'pointerdown' : index === 2 ? 'pointerup' : 'pointermove', {
        bubbles: true, cancelable: true, pointerId: 4, pointerType: 'pen', pressure: .6,
        buttons: index === 2 ? 0 : 1, clientX: r.left + point[0], clientY: r.top + point[1] })));
    });
    await page.evaluate(() => window.readingListening.inkQueue);
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="current"] time').waitFor();
    assert.match(await page.locator('[data-history-id="current"] time').getAttribute('datetime'), /^\d{4}-\d\d-\d\d$/);
    assert.match(await page.locator('[data-article-id="current"] .history-read-tag').innerText(), /已读/);
    await page.locator('[data-history-id="old"]').click();
    await page.waitForFunction(() => document.getElementById('title').textContent === '历史阅读');
    assert.match(await page.locator('#detail').innerText(), /再看一下原文/);
    await page.waitForFunction(() => window.readingListening?.inkLoaded);
    assert.equal(await page.locator('path[data-stroke-id]').count(), 0);
    assert.equal(await marker.count(), 0, 'a note belongs to its own article');
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="current"]').click();
    await page.waitForFunction(() => document.getElementById('title').textContent === '当前阅读');
    assert.match(await page.locator('#detail').innerText(), /答对了/);
    await page.waitForFunction(() => window.readingListening?.inkLoaded && document.querySelector('path[data-stroke-id]'));
    assert.equal(await page.locator('#analysis-P1').evaluate(el => el.open), false);
    assert.equal(await inlineAnalysis.count(), 0, 'reopening the article hides inline markers again');
    await page.setViewportSize({ width: 768, height: 1024 });
    await marker.tap();
    assert.equal(await preview.getAttribute('role'), 'dialog');
    assert.equal(await preview.locator('.note-preview-entry p').textContent(), note);
    await preview.getByRole('button', { name: '关闭笔记预览' }).tap();
    await preview.waitFor({ state: 'hidden' });
    await page.locator('[data-mode="listening"]').click();
    await paragraph.locator('[data-act="cloze"]').click();
    await marker.waitFor({ state: 'detached' });
    await page.locator('[data-mode="reading"]').click();
    await marker.waitFor();
    await page.locator('#analysis-P1 > summary').click();
    await inlineAnalysis.first().tap();
    const analysisCard = page.locator('#paragraph-P1 .analysis-card');
    let cardBox = await analysisCard.boundingBox();
    assert.ok(cardBox.x >= 0 && cardBox.x + cardBox.width <= 768, 'the explanation fits the iPad viewport horizontally');
    await page.screenshot({ path: '/tmp/reading-analysis-ipad.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.equal(fits, true, 'the bilingual layout must fit a narrow screen');
    await inlineAnalysis.first().tap();
    cardBox = await analysisCard.boundingBox();
    assert.ok(cardBox.x >= 0 && cardBox.x + cardBox.width <= 390, 'the explanation fits the phone viewport horizontally');
    await page.screenshot({ path: '/tmp/reading-analysis-phone.png' });
    await analysisCard.locator('[data-card-close]').click();

    await marker.tap();
    const deleteFromPreview = preview.getByRole('button', { name: '删除笔记', exact: true });
    assert.ok(await deleteFromPreview.isVisible(), 'an opened note can be deleted without entering edit mode');
    await deleteFromPreview.tap();
    await preview.waitFor({ state: 'hidden' });
    await marker.waitFor({ state: 'detached' });
    await addNote('删掉笔记后，划线要保留。');
    await page.locator('[data-personal-notes]').tap();
    const notes = page.locator('.personal-notes');
    await notes.locator('.personal-note-item').filter({ hasText: '删掉笔记后，划线要保留。' })
      .getByRole('button', { name: '删除笔记', exact: true }).tap();
    await notes.getByText(/还没有笔记/).waitFor();
    await marker.waitFor({ state: 'detached' });
    assert.ok(await original.locator('.reading-mark-line').first().isVisible(), 'deleting the note keeps the underline');
    await page.reload();
    await original.locator('.reading-mark-line').first().waitFor();
    await page.locator('[data-personal-notes]').tap();
    await notes.getByText(/还没有笔记/).waitFor();
    assert.equal(await marker.count(), 0, 'deleted notes stay deleted after reloading');

    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'ink.json'), 'utf8'));
    assert.equal(saved.sessions.current.length, 1);
    assert.equal(Object.keys(saved.sessions).length, 1);
    console.log('PASS: history, analysis, notes hover and tap, and deleting notes from the popup and list');
  } finally {
    if (browser) await browser.close();
    server.kill();
    await new Promise(resolve => server.once('close', resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error, serverErrors); process.exitCode = 1; });
