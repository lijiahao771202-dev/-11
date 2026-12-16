const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');

const project = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'backtranslation-history-ui-'));
fs.mkdirSync(path.join(temp, 'sets'));
fs.copyFileSync(path.join(project, 'current_session.json'), path.join(temp, 'session.json'));
const common = {level:'CET-4', source:{materialLabel:'隔离测试资料'}, questions:[
  {id:'q1', english:'Small habits can make a difference.', chinese:'小习惯可以带来改变。', hints:[], vocabulary:[]}
]};
for (const practice of [
  {id:'known', title:'四级真题回译 · 习惯与成长', createdAt:'2026-12-01T03:45:00Z'},
  {id:'imported', title:'四级真题回译 · 城市与环境', importedAt:'2026-12-02T16:30:00Z'},
  {id:'legacy', title:'早期回译练习'}
]) fs.writeFileSync(path.join(temp, 'sets', `${practice.id}.json`), JSON.stringify({...common, ...practice}));
const savedState = {stage:1, chineseText:'我的中文', englishText:'Small habits can make a difference.',
  updatedAt:'2026-12-04T01:00:00Z', gradeHistory:[
    {stage:1, submittedText:'我的中文', summary:'已记录。', gradedAt:'2026-12-02T03:00:00Z'},
    {stage:2, submittedText:'Small habits can make a difference.', sourceChinese:'我的中文', summary:'已记录。', gradedAt:'2026-12-03T03:00:00Z'}
  ]};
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
      fs.writeFileSync(path.join(temp, 'progress.json'), JSON.stringify({practices:{known:{q1:savedState}}}));
      fs.rmSync(path.join(temp, 'archive.json'), {force:true});
      const context = await browser.newContext({viewport:{width, height:width === 390 ? 844 : 1000}});
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${port}/#backtranslation`);
      await page.locator('#bt-content h2').waitFor();
      const sidebar = page.locator('#bt-sidebar-details'), heading = page.locator('#bt-sidebar-details > summary');
      assert.equal(await sidebar.evaluate(node => node.open), width > 900);
      if (width <= 900) await heading.click();
      const known = page.locator('[data-set-id="known"]');
      assert.match(await known.innerText(), /创建 2026\/12\/01/);
      assert.match(await known.innerText(), /最近练习 2026\/12\/04/);
      assert.match(await known.innerText(), /完成 2026\/12\/03/);
      assert.match(await page.locator('[data-set-id="imported"]').innerText(), /加入 2026\/12\/03/);
      assert.match(await page.locator('[data-set-id="legacy"]').innerText(), /创建日期未记录/);
      for (const button of await page.locator('.bt-record-delete').all())
        assert((await button.boundingBox()).height >= 44);
      await page.screenshot({path:`/tmp/backtranslation-history-${width}.png`, fullPage:true});
      const before = await page.locator('#bt-answer').boundingBox();
      await heading.click();
      await page.waitForFunction(() => document.querySelector('#bt-layout').dataset.sidebarOpen === 'false');
      if (width > 900) {
        const after = await page.locator('#bt-answer').boundingBox();
        assert(after.width > before.width + 180, 'collapsing desktop history must reclaim its width');
        assert.equal(await heading.getAttribute('aria-label'), '展开练习记录');
      }
      await page.reload();
      await page.locator('#bt-content h2').waitFor();
      assert.equal(await sidebar.evaluate(node => node.open), false, 'collapsed preference should survive refresh');
      await page.screenshot({path:`/tmp/backtranslation-history-collapsed-${width}.png`, fullPage:true});
      await heading.click();
      await page.locator('[data-set-id="imported"]').click();
      if (width <= 900) await heading.click();
      await page.locator('#bt-answer').fill('要保存的中文草稿');
      await page.locator('[data-delete-id="imported"]').click();
      await page.locator('#bt-set-count').filter({hasText:'2 组'}).waitFor();
      assert.equal(await page.locator('[data-set-id="imported"]').count(), 0);
      assert(await page.locator('#bt-record-message').getByText('撤销').isVisible());
      const archived = await (await page.request.get(`http://127.0.0.1:${port}/api/backtranslation/sets`)).json();
      assert.equal(archived.trash[0].id, 'imported');
      assert(archived.trash[0].deletedAt);
      await page.locator('#bt-record-message [data-restore-id="imported"]').click();
      await page.locator('#bt-set-count').filter({hasText:'3 组'}).waitFor();
      await page.locator('[data-set-id="imported"]').click();
      await page.waitForFunction(() => document.querySelector('#bt-answer')?.value === '要保存的中文草稿');
      if (width <= 900) await heading.click();
      await page.locator('[data-delete-id="known"]').click();
      await page.locator('#bt-set-count').filter({hasText:'2 组'}).waitFor();
      await page.locator('#bt-trash-details > summary').click();
      assert(await page.locator('#bt-trash').getByText('完成 2026/12/03').isVisible());
      await page.locator('#bt-trash [data-restore-id="known"]').click();
      await page.locator('#bt-set-count').filter({hasText:'3 组'}).waitFor();
      const restored = await (await page.request.get(`http://127.0.0.1:${port}/api/backtranslation/set?id=known`)).json();
      assert.deepEqual(restored.state.q1, savedState, 'archive and restore must preserve old attempts');
      const more = page.locator('.bt-more-actions > summary');
      await more.click();
      assert(await page.locator('[data-action="reset"]').isVisible());
      assert((await page.locator('[data-action="reset"]').boundingBox()).height >= 44);
      await more.click();
      if (width === 1280) {
        for (const id of ['known', 'imported', 'legacy']) {
          await page.locator(`[data-delete-id="${id}"]`).click();
          await page.locator(`[data-delete-id="${id}"]`).waitFor({state:'detached'});
          await page.waitForFunction(() => !document.querySelector('#bt-content').inert);
        }
        assert(await page.getByText('选择一组练习开始').isVisible());
        await page.locator('[data-open-history]').click();
        assert.equal(await sidebar.evaluate(node => node.open), true);
        if (!(await page.locator('#bt-trash-details').evaluate(node => node.open))) await page.locator('#bt-trash-details > summary').click();
        await page.locator('#bt-trash [data-restore-id="imported"]').click();
        await page.waitForFunction(() => document.querySelector('#bt-answer')?.value === '要保存的中文草稿');
      }
      assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS recoverable history UI ${width}px`);
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    fs.rmSync(temp, {recursive:true, force:true});
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
