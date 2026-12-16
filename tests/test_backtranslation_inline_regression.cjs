const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');

// All writes go to this directory; the running learner website is never mutated.
const project = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'backtranslation-inline-regression-'));
fs.mkdirSync(path.join(temp, 'sets'));
fs.copyFileSync(path.join(project, 'current_session.json'), path.join(temp, 'session.json'));
const reference = 'As a student, I have learned so much.';
const submitted = 'As a student, I have learnd so much.';
const chineseReference = '作为学生，我学到了很多。';
const practice = {
  id:'inline-regression', title:'句内修订隔离测试', level:'其他',
  source:{kind:'test-fixture', materialLabel:'自动测试资料'},
  questions:[
    {id:'q1', english:reference, chinese:chineseReference, hints:[], vocabulary:[], explanation:'have learned 表示至今的学习收获。'},
    {id:'q2', english:'Regular practice can improve your skills.', chinese:'经常练习能够提升技能。', hints:[], vocabulary:[]}
  ]
};
fs.writeFileSync(path.join(temp, 'sets', `${practice.id}.json`), JSON.stringify(practice));

const serverCode = `
import sys
from pathlib import Path
import reading_studio_local as studio
import reading_listening as listening
root = Path(sys.argv[1])
studio.TRANSLATION_SETS_DIR = root / 'sets'
studio.TRANSLATION_PROGRESS_FILE = root / 'progress.json'
studio.TRANSLATION_ARCHIVE_FILE = root / 'archive.json'
studio.TRANSLATION_PRACTICE_FILE = root / 'absent.json'
studio.SESSION_FILE = root / 'session.json'
studio.INK_FILE = root / 'ink.json'
studio.MARKS_FILE = root / 'marks.json'
studio.HISTORY_DIR = root / 'history'
studio.READINGS_DIR = root / 'readings'
studio.EVENTS_FILE = root / 'events.jsonl'
listening.STATE_FILE = root / 'listening.json'
studio.post_tracker = lambda *args: True
server = studio.ReadingHTTPServer(('127.0.0.1', 0), studio.Handler)
print(server.server_port, flush=True)
server.serve_forever()
`;
const server = spawn('python3', ['-c', serverCode, temp], {cwd:project, stdio:['ignore','pipe','pipe']});
let stderr = '';
server.stderr.on('data', chunk => {stderr += chunk;});

async function originalIsNearby(page, expected) {
  const workbench = page.locator('.bt-workbench');
  assert.equal(await workbench.count(), 1, 'one answer workbench must contain input and comparison');
  const original = workbench.getByText(expected, {exact:true}).last();
  assert(await original.isVisible(), 'the revealed reference stays inside the answer workbench');
  const textarea = page.locator('#bt-answer');
  if (await textarea.isVisible()) {
    const input = await textarea.boundingBox(), source = await original.boundingBox();
    assert(source.y >= input.y + input.height - 2, 'reference belongs immediately below the written answer');
    assert(source.y - input.y - input.height <= 70, 'reference must not be separated by actions or a result card');
  }
}

async function main() {
  let browser;
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(String(chunk).trim())));
      server.once('error', reject);
      server.once('exit', code => reject(Error(`server exited ${code}: ${stderr}`)));
    });
    browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
    for (const width of process.env.BT_INLINE_ONLY_FALLBACK ? [] : [390, 820, 1280]) {
      fs.writeFileSync(path.join(temp, 'progress.json'), JSON.stringify({practices:{[practice.id]:{
        q2:{chineseText:'这是第二题自己的中文。', englishText:'I practise.', stage:2}
      }}}));
      const context = await browser.newContext({viewport:{width, height:width === 390 ? 844 : 1000}});
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}/#backtranslation`);
      await page.locator('#bt-content h2').waitFor();
      assert.equal(await page.evaluate(() => typeof window.BacktranslationCompare), 'object', 'real comparison script must load');

      // Chinese reference is manually revealed adjacent to the answer, not in a distant feedback card.
      assert(!(await page.getByText(chineseReference, {exact:true}).isVisible()));
      await page.locator('#bt-answer').fill('这是第一题自己写的中文。');
      await page.locator('[data-action="chinese"]').click();
      await originalIsNearby(page, chineseReference);
      await page.locator('[data-action="chinese"]').click();
      assert(!(await page.getByText(chineseReference, {exact:true}).isVisible()));
      await page.locator('[data-action="grade"]').click();
      await page.getByText(chineseReference, {exact:true}).waitFor();
      await originalIsNearby(page, chineseReference);
      assert.equal(await page.locator('#bt-feedback .bt-section.grade').count(), 0, 'Chinese checking reveals its nearby reference without the old feedback card');
      await page.screenshot({path:`/tmp/backtranslation-inline-chinese-${width}.png`, fullPage:true});
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('#bt-answer').inputValue(), '');
      assert(!(await page.locator('.bt-workbench').innerText()).includes(reference), 'new reverse stage hides the English reference');

      // Checking puts the comparison in the original answer area.
      await page.locator('#bt-answer').fill(submitted);
      await page.locator('[data-action="grade"]').click();
      await page.locator('[data-bt-compare-edit]').first().waitFor();
      assert.equal(await page.locator('#bt-feedback .bt-section.grade').count(), 0, 'English checking must never render the old list card');
      await originalIsNearby(page, reference);
      await page.screenshot({path:`/tmp/backtranslation-inline-checked-${width}.png`, fullPage:true});

      // Regression: edit-english previously restored the textarea PLUS the old result list.
      await page.locator('[data-action="edit-english"]').click();
      assert(await page.locator('#bt-answer').isVisible(), 'continue editing restores the writing field');
      assert.equal(await page.locator('#bt-answer').inputValue(), submitted);
      assert.equal(await page.locator('#bt-feedback .bt-section.grade').count(), 0, 'continue editing cannot fall back to old feedback');
      await originalIsNearby(page, reference);
      await page.screenshot({path:`/tmp/backtranslation-inline-editing-${width}.png`, fullPage:true});
      await page.locator('#bt-answer').fill('As a student, I have learned so much!');
      await originalIsNearby(page, reference);
      assert.equal(await page.locator('#bt-feedback .bt-section.grade').count(), 0);

      // A different unreviewed question cannot inherit a revealed original.
      await page.locator('[data-question="1"]').click();
      assert(!(await page.locator('#bt-content').innerText()).includes(practice.questions[1].english));
      assert(!(await page.locator('.bt-workbench').innerText()).includes(reference));
      assert.equal(await page.locator('#bt-answer').inputValue(), 'I practise.');

      // Editing the Chinese source starts a fresh reverse attempt without leaking the old English.
      await page.locator('[data-question="0"]').click();
      await page.locator('[data-action="stage1"]').click();
      await page.locator('#bt-answer').fill('修改后的第一题中文。');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('.bt-prompt').innerText(), '修改后的第一题中文。');
      assert.equal(await page.locator('#bt-answer').inputValue(), 'As a student, I have learned so much!');
      assert(!(await page.locator('.bt-workbench').innerText()).includes(reference));
      await page.getByText('已保存', {exact:true}).waitFor();
      const saved = JSON.parse(fs.readFileSync(path.join(temp, 'progress.json'), 'utf8')).practices[practice.id].q1;
      assert.equal(saved.gradeHistory.find(record => record.stage === 2).submittedText, submitted, 'original checked spelling remains in history');
      assert.equal(saved.englishText, 'As a student, I have learned so much!');
      assert.equal(saved.chineseText, '修改后的第一题中文。');
      assert.deepEqual(errors, []);
      assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      await context.close();
      console.log(`PASS original-position comparison regression ${width}px`);
    }

    // Losing the comparison module must leave a usable editor and nearby source,
    // then recover the inline markers without discarding the checked draft.
    fs.writeFileSync(path.join(temp, 'progress.json'), JSON.stringify({practices:{[practice.id]:{
      q1:{chineseText:'这是自己修改后的中文。', englishText:'', stage:2}
    }}}));
    const context = await browser.newContext({viewport:{width:1280, height:1000}});
    const page = await context.newPage(), errors = [];
    let blocked = true, blockedRequests = 0;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/backtranslation_compare.js*', route => {
      if (blocked) {
        blockedRequests += 1;
        return route.abort('failed');
      }
      return route.continue();
    });
    await page.goto(`http://127.0.0.1:${port}/#backtranslation`);
    await page.locator('#bt-content h2').waitFor();
    assert.equal(await page.evaluate(() => typeof window.BacktranslationCompare), 'undefined');
    await page.locator('#bt-answer').fill(submitted);
    await page.locator('[data-action="grade"]').click();
    await page.locator('[data-action="retry-comparison"]').waitFor();
    assert(blockedRequests > 0, 'initial comparison module requests must actually be blocked');
    assert(await page.locator('#bt-answer').isVisible(), 'module failure keeps the writing field usable');
    assert.equal(await page.locator('#bt-answer').inputValue(), submitted);
    await originalIsNearby(page, reference);
    assert.equal(await page.locator('.bt-section.grade').count(), 0, 'module failure cannot restore the old result card');
    assert.equal(await page.locator('[data-bt-compare-edit]').count(), 0);
    const fallbackTypography = await page.evaluate(() => {
      const input = getComputedStyle(document.querySelector('#bt-answer'));
      const original = getComputedStyle(document.querySelector('.bt-inline-reference p'));
      return {inputSize:input.fontSize, sourceSize:original.fontSize,
        inputLine:input.lineHeight, sourceLine:original.lineHeight};
    });
    assert.equal(fallbackTypography.sourceSize, fallbackTypography.inputSize, 'fallback source uses the same writing size');
    assert.equal(fallbackTypography.sourceLine, fallbackTypography.inputLine, 'fallback source uses the same line spacing');
    await page.screenshot({path:'/tmp/backtranslation-inline-module-missing-1280.png', fullPage:true});

    blocked = false;
    await page.locator('[data-action="retry-comparison"]').click();
    await page.locator('[data-bt-compare-edit]').first().waitFor();
    assert.equal(await page.evaluate(() => typeof window.BacktranslationCompare), 'object');
    assert.equal(await page.locator('#bt-answer').inputValue(), submitted, 'retry preserves the checked draft');
    assert(!(await page.locator('#bt-answer').isVisible()), 'retry restores the inline answer surface');
    await originalIsNearby(page, reference);
    assert.equal(await page.locator('.bt-section.grade').count(), 0);
    assert.equal(await page.locator('[data-action="retry-comparison"]').count(), 0);
    const saved = JSON.parse(fs.readFileSync(path.join(temp, 'progress.json'), 'utf8')).practices[practice.id].q1;
    assert.equal(saved.englishText, submitted);
    assert.equal(saved.gradeHistory.find(record => record.stage === 2).submittedText, submitted);
    assert.deepEqual(errors, []);
    await page.screenshot({path:'/tmp/backtranslation-inline-module-recovered-1280.png', fullPage:true});
    await context.close();
    console.log('PASS comparison module failure and retry preserve inline editing and draft');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    fs.rmSync(temp, {recursive:true, force:true});
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
