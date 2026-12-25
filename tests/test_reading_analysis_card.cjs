const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const session = {
  id: 'analysis-card-test',
  title: '整句极简分层解析测试',
  level: '博弈心理学',
  subtitle: 'test',
  paragraphs: [
    {
      label: 'P1',
      sentences: [
        { sid: 'p1s1', html: 'Imagine two rival coffee shops on the same street deciding at the same time whether to keep regular prices or cut prices sharply.' },
        { sid: 'p1s2', html: 'In terms of daily profits, both owners would earn more.' }
      ]
    },
    {
      label: 'P2',
      sentences: [
        { sid: 'p2s1', html: 'Legacy sentence without vocab or role fields.' }
      ]
    }
  ],
  sentenceAnalysis: {
    p1s1: {
      translation: '想象一下，同一条街上的两家竞争咖啡店在同一时间决定是维持原价还是大幅降价。',
      readingSteps: [
        { role: '主干 · 祈使句', en: 'Imagine two rival coffee shops', zh: '想象两家竞争的咖啡店' },
        { role: '地点定语', en: 'on the same street', zh: '在同一条街上' },
        { role: '现在分词后置定语', en: 'deciding at the same time', zh: '正在同时做决定' },
        { role: '宾语 · 选择结构', en: 'whether to keep regular prices or cut prices sharply', zh: '是维持原价还是大幅降价' }
      ],
      vocab: [
        { word: 'rival', pos: 'adj.', zh: '竞争的、敌对的', note: '此处修饰咖啡店' },
        { word: 'sharply', pos: 'adv.', zh: '大幅地、急剧地', note: '这里不是“锋利地”' }
      ],
      phrases: [
        { en: 'at the same time', zh: '同时', note: '点明双方同时出牌的前提' }
      ],
      grammar: [
        { label: '现在分词作后置定语', tag: '省略陷阱', focus: 'deciding at the same time', body: '名词后接 doing 作后置定语，不是谓语动词。' }
      ]
    },
    p1s2: {
      translation: '就每日利润而言，两位店主本会赚得更多。',
      readingSteps: [
        { role: '维度状语', en: 'In terms of daily profits', zh: '就每日利润而言' },
        { role: '主干', en: 'both owners would earn more', zh: '两位店主本会赚更多' }
      ],
      vocab: [],
      phrases: [
        { en: 'In terms of', zh: '就……而言', note: '高频信号词' }
      ],
      grammar: [
        { label: '高频信号词', tag: '重点复现', focus: 'In terms of daily profits', body: '直接译为“就……而言”。' }
      ]
    },
    p2s1: {
      translation: '旧格式句子，不含新字段也能正常渲染。',
      readingSteps: [{ en: 'Legacy sentence', zh: '旧格式句子' }],
      grammar: [{ label: '基础说明', focus: 'Legacy', body: '验证向后兼容。' }]
    }
  },
  questions: [{ number: 1, prompt: 'Test?', options: ['A', 'B'], answerIndex: 0, hints: [] }],
  answers: {}
};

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
  if (url.pathname === '/api/reading-ink') return sendJson(response, { strokes: [] });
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
    await page.waitForSelector('#paragraph-P1 .listen-token');

    assert.equal(await page.locator('.analysis-card').count(), 0);
    assert.equal(await page.locator('.analysis-sent-trigger').count(), 0);

    await page.locator('#analysis-P1 > summary').click();
    const card = page.locator('#paragraph-P1 .analysis-card');
    await card.waitFor({ state: 'visible' });
    const textBox = await page.locator('#paragraph-P1 .para-text').boundingBox();
    const cardBox = await card.boundingBox();
    assert.ok(cardBox.y >= textBox.y + textBox.height - 2, 'analysis panel sits cleanly below paragraph text');
    assert.equal(await page.locator('#paragraph-P1 .analysis-sent-trigger').count(), 2);
    assert.equal(await page.locator('#paragraph-P1 .analysis-segment').count(), 0, 'no inline underlines splitting sentences');
    assert.equal(await page.evaluate(() => document.getElementById('p1s1').textContent), session.paragraphs[0].sentences[0].html);

    assert.match(await card.locator('.an-translation').innerText(), /两家竞争咖啡店/);
    assert.match(await card.locator('.an-skeleton').innerText(), /主干 · 祈使句/);
    assert.match(await card.locator('.an-lex').innerText(), /rival/);
    assert.match(await card.locator('.an-lex').innerText(), /at the same time/);
    assert.match(await card.locator('.an-grammar').innerText(), /省略陷阱/);
    assert.equal(await page.locator('#p1s1.analysis-focused').count(), 1);

    await page.locator('#p1s2 .analysis-sent-trigger').click();
    assert.equal(await page.locator('#p1s2.analysis-focused').count(), 1);
    assert.equal(await page.locator('#p1s1.analysis-focused').count(), 0);
    assert.match(await card.locator('.an-grammar').innerText(), /重点复现/);

    await card.locator('[data-card-step="-1"]').click();
    assert.equal(await page.locator('#p1s1.analysis-focused').count(), 1);

    await page.locator('#analysis-P2 > summary').click();
    const card2 = page.locator('#paragraph-P2 .analysis-card');
    await card2.waitFor({ state: 'visible' });
    assert.match(await card2.locator('.an-translation').innerText(), /旧格式句子/);
    assert.equal(await card2.locator('.an-lex').count(), 0);
    assert.match(await card2.locator('.an-skeleton').innerText(), /片段 1/);

    await page.locator('[data-mode="listening"]').click();
    assert.equal(await card.isVisible(), false);
    assert.equal(await page.locator('.analysis-sent-trigger:visible').count(), 0);
    await page.locator('[data-mode="reading"]').click();
    await card.waitFor({ state: 'visible' });

    await card.locator('[data-card-close]').click();
    assert.equal(await page.locator('#paragraph-P1 .analysis-card').count(), 0);
    assert.equal(await page.locator('#analysis-P1').evaluate(el => el.open), false);

    // Right-side questions panel can be hidden and restored, persisting across reload.
    assert.equal(await page.locator('#questions-section').isVisible(), true);
    await page.locator('#questions-close').click();
    assert.equal(await page.locator('#questions-section').isVisible(), false);
    assert.equal(await page.locator('[data-toggle="questions"]').innerText(), '显示题目');
    await page.reload();
    await page.waitForSelector('#paragraph-P1 .listen-token');
    assert.equal(await page.locator('#questions-section').isVisible(), false, 'hidden questions state persists across reload');
    await page.locator('[data-toggle="questions"]').click();
    assert.equal(await page.locator('#questions-section').isVisible(), true);
    assert.equal(await page.locator('[data-toggle="questions"]').innerText(), '隐藏题目');

    // Theme menu offers 50 calibrated themes (25 light + 25 dark) and persists choice across reload.
    await page.locator('#theme-switcher > summary').click();
    assert.equal(await page.locator('#theme-switcher [data-theme-choice]').count(), 50);
    await page.locator('#theme-switcher [data-theme-choice="dusk"]').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dusk');
    assert.equal(await page.locator('#theme-active-name').innerText(), '暮蓝');
    await page.reload();
    await page.waitForSelector('#theme-active-name');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dusk');
    assert.equal(await page.locator('#theme-active-name').innerText(), '暮蓝');

    console.log('PASS: minimalist whole-sentence marginalia analysis panel, collapsible questions, and 7 themes');
  } finally {
    await browser?.close();
    server.close();
  }
})();
