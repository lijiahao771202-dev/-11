const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');

const project = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'backtranslation-e2e-'));
fs.mkdirSync(path.join(temp, 'sets'));
fs.copyFileSync(path.join(project, 'current_session.json'), path.join(temp, 'session.json'));
for (const width of [390, 820, 1280]) {
  const practice = {id:`test${width}`, title:'四级真题回译 · 理财与环境', level:'CET-4',
    source:{materialLabel:'2024年12月四级第2套', page:'原卷印刷页16，PDF第7页'},
    questions:[{id:'q1', english:'As a student, I have learned so much.', chinese:'作为学生，我学到了很多。',
      hints:['先说明自己的身份'], vocabulary:[{term:'learn', meaning:'学习；学会'}],
      source:{materialLabel:'2024年12月四级第2套', page:'原卷印刷页16，PDF第7页'}}]};
  fs.writeFileSync(path.join(temp, 'sets', `test${width}.json`), JSON.stringify(practice));
}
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
const server = spawn('python3', ['-c', serverCode, temp], {cwd: project, stdio:['ignore', 'pipe', 'pipe']});
let stderr = '';
server.stderr.on('data', chunk => { stderr += chunk; });

async function main() {
  let browser;
  try {
    const port = await new Promise((resolve, reject) => {
      server.stdout.once('data', chunk => resolve(Number(String(chunk).trim())));
      server.once('error', reject);
      server.once('exit', code => reject(Error(`server exited ${code}: ${stderr}`)));
    });
    browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
    for (const width of [390, 820, 1280]) {
      const context = await browser.newContext({viewport:{width, height:width === 390 ? 844 : 1000}});
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}/#backtranslation`);
      await page.locator('#bt-content h2').waitFor();
      if (width <= 900) {
        assert.equal(await page.locator('#bt-sidebar-details').getAttribute('open'), null);
        await page.locator('#bt-sidebar-details > summary').click();
      }
      await page.locator(`[data-set-id="test${width}"]`).click();
      await page.getByText('As a student, I have learned so much.').waitFor();
      if (width <= 900) assert.equal(await page.locator('#bt-sidebar-details').getAttribute('open'), null);
      assert.equal(await page.locator('.bt-source').getAttribute('open'), null);
      assert.equal(await page.locator('.bt-vocabulary').getAttribute('open'), null);
      assert.equal(await page.locator('[data-action="stage2"]').getAttribute('class'), 'bt-primary');
      for (const button of await page.locator('.bt-actions button:visible, .bt-actions summary, .bt-question-nav button').all())
        assert((await button.boundingBox()).height >= 44, 'controls should be at least 44px high');
      await page.screenshot({path:`/tmp/backtranslation-design-${width}.png`, fullPage:true});
      await page.locator('.bt-source summary').click();
      assert(await page.getByText('2024年12月四级第2套 · 原卷印刷页16，PDF第7页').isVisible());
      await page.locator('.bt-vocabulary summary').click();
      assert(await page.getByText('学习；学会').isVisible());
      await page.locator('[data-action="stage2"]').click();
      assert(await page.getByText('请先写下你的中文翻译。').isVisible());
      await page.locator('#bt-answer').fill('这是我自己的中文');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('.bt-prompt').innerText(), '这是我自己的中文');
      assert.equal(await page.locator('[data-action="grade"]').innerText(), '检查拼写');
      assert.equal(await page.locator('[data-action="grade"]').getAttribute('class'), 'bt-primary');
      assert(!(await page.getByText('As a student, I have learned so much.').isVisible()));
      await page.locator('#bt-answer').fill('As a student, I have learnd so much.');
      await page.locator('[data-action="grade"]').click();
      await page.locator('.bt-compare-change').waitFor();
      assert.equal(await page.locator('.bt-compare-reference p').innerText(), 'As a student, I have learned so much.');
      assert.equal(await page.locator('#bt-answer').isVisible(), false, 'checked answer appears once as inline revision');
      assert.equal(await page.locator('.bt-compare-old').innerText(), 'learnd');
      assert.equal(await page.locator('.bt-compare-suggestion').innerText(), 'learned');
      await page.screenshot({path:`/tmp/backtranslation-checked-${width}.png`, fullPage:true});
      await page.locator('.bt-compare-change').click();
      assert.equal(await page.locator('#bt-answer').inputValue(), 'As a student, I have learned so much.');
      assert.equal(await page.locator('.bt-compare-change').count(), 0);
      assert(await page.getByText('词语与原句一致，已忽略大小写和标点。').isVisible());
      await page.locator('[data-action="edit-english"]').click();
      assert(await page.locator('#bt-answer').isVisible());
      await page.locator('.bt-history summary').click();
      assert(await page.getByText('当时的中文：这是我自己的中文').isVisible());
      assert(await page.getByText('你的答案：As a student, I have learnd so much.').isVisible(), 'history preserves original submitted spelling');
      await page.locator('[data-action="stage1"]').click();
      await page.locator('#bt-answer').fill('修改后的中文');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('.bt-prompt').innerText(), '修改后的中文');
      assert.equal(await page.locator('#bt-answer').inputValue(), 'As a student, I have learned so much.');
      assert.equal(await page.locator('#bt-feedback').innerText(), '');
      await page.getByText('已保存', {exact:true}).waitFor();
      await page.reload();
      await page.getByText('修改后的中文').waitFor();
      assert.equal(await page.locator('#bt-answer').inputValue(), 'As a student, I have learned so much.');
      assert.equal(await page.locator('.bt-vocabulary').getAttribute('open'), null);
      assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS real offline backtranslation ${width}px`);
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    fs.rmSync(temp, {recursive:true, force:true});
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
