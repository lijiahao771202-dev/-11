const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const script = fs.readFileSync(path.join(__dirname, '..', 'backtranslation.js'), 'utf8');
const pageHtml = `<!doctype html><html><body>
  <nav class="study-navigation"><a href="#backtranslation" data-study-view="backtranslation">回译</a></nav>
  <main id="backtranslation" hidden>
    <span id="bt-status"></span><span id="bt-set-count"></span><p id="bt-overview"></p>
    <div id="bt-sets"></div><div id="bt-content"></div>
  </main><script src="/backtranslation.js"></script></body></html>`;

async function main() {
  const browser = await chromium.launch({headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    for (const width of [390, 820]) {
      const context = await browser.newContext({viewport: {width, height: 900}});
      const page = await context.newPage();
      const state = {q2:{stage:2, chineseText:'', englishText:'Old draft.'}};
      const practice = {id:'test', title:'题组', questions:[
        {id:'q1', english:'A rare word.', chinese:'一个生词。', hints:[], vocabulary:[{term:'rare', meaning:'少见的'}]},
        {id:'q2', english:'Another sentence.', chinese:'另一句。', hints:[]}
      ]};
      await page.route('http://example.test/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8', body:pageHtml});
        if (url.pathname === '/backtranslation.js') return route.fulfill({contentType:'application/javascript; charset=utf-8', body:script});
        if (url.pathname === '/api/backtranslation/sets') return route.fulfill({json:{sets:[{id:'test', title:'题组', questionCount:2}], stats:{}}});
        if (url.pathname === '/api/backtranslation/set') return route.fulfill({json:{...practice, state}});
        if (url.pathname === '/api/backtranslation/progress') {
          const data = route.request().postDataJSON();
          state[data.questionId] = {...(state[data.questionId] || {}), ...data};
          return route.fulfill({json:{state:state[data.questionId]}});
        }
        return route.fulfill({status:404, json:{error:'not found'}});
      });
      await page.goto('http://example.test/#backtranslation');
      const details = page.locator('.bt-vocabulary');
      await details.waitFor();
      assert.equal(await details.getAttribute('open'), null);
      assert.equal(await page.getByText('少见的').isVisible(), false);
      await details.locator('summary').click();
      assert.equal(await page.getByText('少见的').isVisible(), true);
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('#bt-grade-error').innerText(), '请先写下你的中文翻译。');
      assert.equal(await page.locator('.bt-prompt').innerText(), 'A rare word.');
      await page.locator('#bt-answer').fill('我写的中文');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('.bt-prompt').innerText(), '我写的中文');
      assert.equal(await details.getAttribute('open'), null);
      assert.equal(await page.getByText('少见的').isVisible(), false);
      await details.locator('summary').click();
      assert.equal(await page.getByText('少见的').isVisible(), true);
      await page.locator('#bt-answer').fill('My English draft.');
      await page.locator('[data-action="stage1"]').click();
      assert.equal(await page.locator('#bt-answer').inputValue(), '我写的中文');
      await page.locator('#bt-answer').fill('修改后的中文');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('.bt-prompt').innerText(), '修改后的中文');
      assert.equal(await page.locator('#bt-answer').inputValue(), 'My English draft.');
      await page.locator('[data-question="1"]').click();
      assert.equal(await page.locator('.bt-vocabulary').count(), 0);
      assert.equal(await page.locator('.bt-prompt').innerText(), 'Another sentence.');
      await page.locator('#bt-answer').fill('补写中文');
      await page.locator('[data-action="stage2"]').click();
      assert.equal(await page.locator('#bt-answer').inputValue(), 'Old draft.');
      await page.locator('[data-question="0"]').click();
      assert.equal(await details.getAttribute('open'), null);
      assert.equal(await page.locator('[data-action="grade"]').textContent(), '检查拼写');
      await page.getByText('已保存', {exact:true}).waitFor();
      await page.reload();
      await details.waitFor();
      assert.equal(await details.getAttribute('open'), null);
      assert.equal(await page.locator('.bt-prompt').innerText(), '修改后的中文');
      assert.equal(await page.locator('#bt-answer').inputValue(), 'My English draft.');
      await context.close();
      console.log(`PASS vocabulary UI ${width}px`);
    }
  } finally { await browser.close(); }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
