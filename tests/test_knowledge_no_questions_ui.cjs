const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-no-questions-'));
for (const dir of ['readings', 'courses/demo']) fs.mkdirSync(path.join(temp, dir), {recursive:true});
const lesson = {
  id:'knowledge-demo-001', title:'Knowledge without questions', knowledgeCourse:'demo',
  authorship:{assistant:'Codex',model:'GPT-6'},
  level:'知识课', subtitle:'一个真实问题', exam:{type:'other'},
  source:{kind:'original', materialLabel:'原创知识文章'}, answers:{}, notes:[], questions:[],
  paragraphs:[{label:'P1', sentences:[{sid:'s1',html:'Knowledge helps us understand the world.'}]}],
  sentenceAnalysis:{s1:{translation:'知识帮助我们理解世界。',
    readingSteps:[{en:'Knowledge helps us',zh:'知识帮助我们'},{en:'understand the world.',zh:'理解世界。'}],
    grammar:[{label:'主语',focus:'Knowledge',body:'Knowledge 是主语。'}]}}
};
const exam = {...lesson,id:'exam-001',title:'考试阅读',knowledgeCourse:undefined,level:'CET-4',exam:{type:'CET-4'},queued:true,
  questions:[{number:1,prompt:'What helps us?',options:['Reading','Waiting'],answerIndex:0,
    cat:'reading',pill:'detail',hints:[],explain:'Reading helps.',evidenceSid:'s1'}]};
const oldLesson = {...exam,id:'knowledge-demo-old',title:'旧知识文章',knowledgeCourse:'demo',level:'知识课',exam:{type:'other'},
  answers:{0:{chosenIdx:1,ok:false,guess:false,hintsUsed:0}}};
const nextLesson = {...lesson,id:'knowledge-demo-002',title:'Another knowledge article',queued:true};
fs.writeFileSync(path.join(temp,'session.json'), JSON.stringify(lesson));
fs.writeFileSync(path.join(temp,'readings',lesson.id+'.json'), JSON.stringify(lesson));
fs.writeFileSync(path.join(temp,'readings',exam.id+'.json'), JSON.stringify(exam));
fs.writeFileSync(path.join(temp,'readings',oldLesson.id+'.json'), JSON.stringify(oldLesson));
fs.writeFileSync(path.join(temp,'readings',nextLesson.id+'.json'), JSON.stringify(nextLesson));
fs.writeFileSync(path.join(temp,'courses/demo/PLAN.md'), '# 示例课程\n');
fs.writeFileSync(path.join(temp,'courses/demo/catalog.json'), JSON.stringify({name:'知识课',description:'测试',stages:[{
  title:'第一阶段',description:'测试',lessons:[{number:1,title:'第一篇',articleId:lesson.id},
    {number:2,title:'第二篇',articleId:nextLesson.id}, {number:3,title:'第三篇',articleId:'knowledge-demo-003'}]}]}));
const code = `
import sys
from pathlib import Path
import reading_studio_local as studio
import reading_listening as listening
root = Path(sys.argv[1])
studio.SESSION_FILE = root/'session.json'
studio.HISTORY_DIR = root/'history'
studio.READINGS_DIR = root/'readings'
studio.COURSES_DIR = root/'courses'
studio.EVENTS_FILE = root/'events.jsonl'
studio.INK_FILE = root/'ink.json'
studio.MARKS_FILE = root/'marks.json'
studio.KNOWLEDGE_FEEDBACK_FILE = root/'feedback.json'
listening.STATE_FILE = root/'listening.json'
studio.post_tracker = lambda *args: True
studio.recent_reading_vocab = lambda: {'available':False,'words':[],'activeCount':0,'graduatedCount':0}
server = studio.ReadingHTTPServer(('127.0.0.1', 0), studio.Handler)
print(server.server_port, flush=True)
server.serve_forever()
`;
const server = spawn('python3',['-c',code,temp],{cwd:root,stdio:['ignore','pipe','pipe']});
let errors='';
server.stderr.on('data',chunk=>{errors+=chunk;});
const closed=new Promise(resolve=>server.once('close',resolve));

(async()=>{
  let browser;
  try {
    const port=await new Promise((resolve,reject)=>{
      server.stdout.once('data',chunk=>resolve(Number(chunk.toString().trim())));
      server.once('exit',code=>reject(Error(`server exited ${code}: ${errors}`)));
    });
    browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:1280,height:800}});
    const page=await context.newPage();
    const pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    const url=`http://127.0.0.1:${port}/`;
    await page.goto(url);
    await page.waitForFunction(()=>window.readingListening?.inkLoaded);
    const readerTitle = lesson.title + ' · Codex（GPT-6）';
    await page.waitForFunction(title=>document.querySelector('#title')?.textContent===title,readerTitle);
    assert.equal(await page.locator('#title').innerText(),readerTitle);
    const feedback = page.locator('.knowledge-article-feedback');
    assert.equal(await feedback.getAttribute('open'),null);
    await feedback.locator(':scope > summary').click();
    await feedback.locator('fieldset').first().waitFor();
    assert.equal(await feedback.locator('fieldset').count(),10);
    assert.equal(await feedback.locator('fieldset:visible').count(),5);
    await feedback.locator('.knowledge-feedback-more summary').click();
    assert.equal(await feedback.locator('fieldset:visible').count(),10);
    await feedback.locator('[data-rating-dimension="insight"][data-rating-value="4"]').click();
    await feedback.locator('[data-rating-dimension="depth"][data-rating-value="2"]').click();
    await feedback.locator('[data-rating-dimension="english"][data-rating-value="4"]').click();
    await feedback.getByLabel('下一篇你希望怎样改进？').fill('多讲机制，英文表达清楚一点。');
    await feedback.getByLabel('将这条建议作为本学科长期偏好').check();
    await feedback.getByRole('button',{name:'保存反馈',exact:true}).click();
    await feedback.getByText(/已保存 ·/).waitFor();
    assert.equal(await feedback.locator('.knowledge-feedback-more').getAttribute('open'),null);
    assert.match(await feedback.locator('.knowledge-feedback-more summary').innerText(),/已评 1/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp,'feedback.json'))).articles[lesson.id].revision,1);
    await page.reload();
    await page.waitForFunction(()=>window.readingListening?.inkLoaded);
    assert.equal(await feedback.getAttribute('open'),null);
    await feedback.locator(':scope > summary').click();
    await feedback.getByText(/已保存 ·/).waitFor();
    assert.equal(await feedback.locator('[data-rating-dimension="english"][data-rating-value="4"]').getAttribute('aria-pressed'),'true');
    const other = await page.context().newPage();
    await other.goto(url);
    await other.locator('.knowledge-article-feedback > summary').click();
    await other.locator('.knowledge-article-feedback fieldset').first().waitFor();
    await feedback.getByLabel('下一篇你希望怎样改进？').fill('保留深度，增加一个贯穿全文的例子。');
    await feedback.getByRole('button',{name:'保存反馈',exact:true}).click();
    await feedback.getByText(/已保存 ·/).waitFor();
    await other.getByLabel('下一篇你希望怎样改进？').fill('另一个页面的旧草稿');
    await other.locator('.knowledge-article-feedback').getByRole('button',{name:'保存反馈',exact:true}).click();
    await other.getByText(/这篇反馈已在另一页面修改/).waitFor();
    assert.equal(await other.getByLabel('下一篇你希望怎样改进？').inputValue(),'另一个页面的旧草稿');
    await other.getByRole('button',{name:'载入最新反馈',exact:true}).click();
    await other.getByText(/本机旧草稿仍保留/).waitFor();
    assert.equal(await other.getByLabel('下一篇你希望怎样改进？').inputValue(),'保留深度，增加一个贯穿全文的例子。');
    await other.close();
    // The stale page draft is retained; saving a deliberate edit clears it for this browser.
    await feedback.getByRole('button',{name:'保存反馈',exact:true}).click();
    await feedback.getByText(/已保存 ·/).waitFor();
    const screenshots=path.join(root,'output/feedback-upgrade/verification');
    fs.mkdirSync(screenshots,{recursive:true});
    await feedback.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(screenshots,'desktop.png')});
    await page.setViewportSize({width:390,height:844});
    await feedback.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:path.join(screenshots,'mobile.png')});
    await page.setViewportSize({width:1280,height:800});
    await feedback.getByRole('button',{name:'撤回反馈',exact:true}).click();
    await feedback.getByText(/反馈已撤回/).waitFor();
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp,'feedback.json'))).articles[lesson.id].withdrawn,true);
    await feedback.locator('[data-rating-dimension="depth"][data-rating-value="4"]').click();
    await feedback.getByRole('button',{name:'保存反馈',exact:true}).click();
    await feedback.getByText(/已保存 ·/).waitFor();
    await feedback.locator(':scope > summary').click();
    assert.equal(await page.locator('#questions-section').isVisible(),false);
    assert.equal(await page.locator('[data-toggle="questions"]').isVisible(),false);
    assert.equal(await page.locator('#mobile-jump').isVisible(),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('reading-studio.questions-hidden.v1')),null);
    assert.doesNotMatch(await page.locator('#passage').innerText(),/undefined|0\/0/);
    assert.match(await page.locator('.source-info').textContent(),/段落编号用于阅读定位/);
    assert.doesNotMatch(await page.locator('.source-info').textContent(),/练习排版|提示/);
    await page.locator('#analysis-P1 summary').click();
    await page.locator('.an-translation:visible').waitFor();
    assert.equal(await page.locator('.an-translation:visible').innerText(),'知识帮助我们理解世界。');
    assert.equal(await page.locator('#paragraph-P1 .listen-token').count()>0,true);
    await page.locator('#paragraph-P1 .lookup-word').first().click();
    await page.locator('#lookup-popover:visible').waitFor();
    assert.match(await page.locator('#lookup-popover .lookup-term').innerText(),/Knowledge/i);
    await page.locator('#lookup-close').click();
    await page.locator('#paragraph-P1 .para-text').evaluate(el=>{
      const tokens=el.querySelectorAll('.listen-token');
      const range=document.createRange();
      range.setStart(tokens[0].firstChild,0);
      range.setEnd(tokens[1].firstChild,tokens[1].firstChild.length);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await page.locator('#listen-selection').getByRole('button',{name:'记笔记'}).click();
    await page.getByLabel('笔记内容').fill('这是一条测试笔记');
    await page.getByRole('button',{name:'保存笔记',exact:true}).click();
    await page.locator('#paragraph-P1').getByRole('button',{name:'查看笔记'}).waitFor();
    await page.locator('[data-mode="listening"]').click();
    assert.equal(await page.locator('[data-mode="listening"]').getAttribute('aria-pressed'),'true');
    await page.locator('[data-mode="reading"]').click();
    await page.locator('#reading-history summary').click();
    await page.locator(`[data-article-id="${lesson.id}"]`).waitFor();
    assert.doesNotMatch(await page.locator(`[data-history-id="${lesson.id}"]`).innerText(),/0\/0/);
    await page.locator(`[data-article-id="${lesson.id}"] .history-read-tag`).click();
    await page.waitForFunction(id=>document.querySelector(`[data-article-id="${id}"] .history-read-tag`)?.textContent.includes('已读'),lesson.id);
    assert.match(await page.locator(`[data-article-id="${lesson.id}"] .history-read-tag`).innerText(),/已读/);
    await page.reload();
    await page.waitForFunction(()=>window.readingListening?.inkLoaded);
    assert.equal(await page.locator('#questions-section').isVisible(),false);
    assert.equal(await page.locator('[data-toggle="questions"]').isVisible(),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('reading-studio.questions-hidden.v1')),null);
    await page.locator('#reading-history summary').click();
    assert.match(await page.locator(`[data-article-id="${lesson.id}"] .history-read-tag`).innerText(),/已读/);
    await page.locator(`[data-article-id="${lesson.id}"] .history-read-tag`).click();
    await page.waitForFunction(id=>document.querySelector(`[data-article-id="${id}"] .history-read-tag`)?.textContent.includes('未读'),lesson.id);
    assert.match(await page.locator(`[data-article-id="${lesson.id}"] .history-read-tag`).innerText(),/未读/);
    await page.goto(url+'#knowledge/demo');
    await page.locator('.knowledge-lesson-status').first().waitFor();
    assert.match(await page.locator('.knowledge-lesson-title').first().innerText(),/Codex（GPT-6）/);
    await page.locator('.knowledge-feedback-history summary').click();
    assert.match(await page.locator('.knowledge-feedback-entry').innerText(),/知识深度 · 深入/);
    assert.equal(await page.locator('.knowledge-lesson-status').first().innerText(),'待阅读');
    assert.equal(await page.locator('.knowledge-lesson-feedback').count(),2);
    assert.equal(await page.locator('.knowledge-lesson-feedback').first().innerText(),'已评价');
    const rateNext = page.locator(`.knowledge-lesson-feedback[data-feedback-article="${nextLesson.id}"]`);
    const beforeRating = fs.readFileSync(path.join(temp,'session.json'),'utf8');
    const beforeLibrary = fs.readFileSync(path.join(temp,'reading_library.json'),'utf8');
    await rateNext.click();
    const dialog = page.getByRole('dialog',{name:'评价文章'});
    await dialog.locator('fieldset').first().waitFor();
    assert.equal(await dialog.locator('fieldset:visible').count(),5);
    assert.match(await dialog.locator('header').innerText(),/第二篇/);
    assert.match(await dialog.locator('header').innerText(),/Codex（GPT-6）/);
    await dialog.getByLabel('下一篇你希望怎样改进？').fill('目录评价草稿');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await rateNext.evaluate(el=>el===document.activeElement),true);
    await rateNext.click();
    await dialog.getByText('已恢复本机未保存的草稿。').waitFor();
    assert.equal(await dialog.getByLabel('下一篇你希望怎样改进？').inputValue(),'目录评价草稿');
    await dialog.locator('.knowledge-feedback-more summary').click();
    assert.equal(await dialog.locator('fieldset:visible').count(),10);
    await dialog.locator('[data-rating-dimension="length"][data-rating-value="4"]').click();
    await dialog.locator('[data-rating-dimension="density"][data-rating-value="5"]').click();
    await dialog.locator('[data-rating-dimension="coherence"][data-rating-value="2"]').click();
    await dialog.getByRole('button',{name:'保存反馈',exact:true}).click();
    await dialog.getByText(/已保存 ·/).waitFor();
    assert.match(await dialog.locator('.knowledge-feedback-dialog-date').innerText(),/更新于 ·/);
    await page.waitForFunction(id=>document.querySelector(`.knowledge-lesson-feedback[data-feedback-article="${id}"]`)?.textContent==='已评价',nextLesson.id);
    assert.equal(fs.readFileSync(path.join(temp,'session.json'),'utf8'),beforeRating);
    assert.equal(fs.readFileSync(path.join(temp,'reading_library.json'),'utf8'),beforeLibrary);
    const savedNext=JSON.parse(fs.readFileSync(path.join(temp,'feedback.json'))).articles[nextLesson.id];
    assert.deepEqual(savedNext.ratings,{length:4,density:5,coherence:2});
    assert.match(await page.locator('.knowledge-feedback-history summary').innerText(),/2 篇/);
    await dialog.locator('.knowledge-feedback-more summary').click();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth),false);
    await page.screenshot({path:path.join(screenshots,'catalog-modal-mobile.png')});
    await page.setViewportSize({width:1280,height:800});
    await dialog.locator('.knowledge-feedback-more summary').click();
    await page.screenshot({path:path.join(screenshots,'catalog-modal-desktop.png')});
    await dialog.getByRole('button',{name:'关闭评价'}).click();
    await dialog.waitFor({state:'hidden'});
    await rateNext.click();
    await dialog.getByText(/已保存 ·/).waitFor();
    await dialog.getByRole('button',{name:'撤回反馈',exact:true}).click();
    await dialog.getByText(/反馈已撤回/).waitFor();
    await page.waitForFunction(id=>document.querySelector(`.knowledge-lesson-feedback[data-feedback-article="${id}"]`)?.textContent==='评价',nextLesson.id);
    await dialog.getByRole('button',{name:'关闭评价'}).click();
    await dialog.waitFor({state:'hidden'});
    await rateNext.click();
    await dialog.locator('fieldset').first().waitFor();
    await page.mouse.click(2,2);
    await dialog.waitFor({state:'hidden'});
    await rateNext.click();
    await dialog.locator('fieldset').first().waitFor();
    await page.locator('.knowledge-feedback-dialog .knowledge-feedback-body').evaluate(el=>{el.scrollTop=0;});
    await page.screenshot({path:path.join(screenshots,'catalog-modal-initial.png')});
    await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.knowledge-feedback-dialog .knowledge-feedback-choices button')).backgroundColor===getComputedStyle(document.querySelector('.knowledge-feedback-dialog')).backgroundColor);
    await page.screenshot({path:path.join(screenshots,'catalog-modal-dark.png')});
    await page.evaluate(()=>{delete document.documentElement.dataset.theme;});
    await dialog.getByRole('button',{name:'关闭评价'}).click();
    await dialog.waitFor({state:'hidden'});
    const complete=page.locator('.knowledge-completion input').first();
    await complete.check();
    await page.waitForFunction(()=>document.querySelector('.knowledge-lesson-status')?.textContent==='已完成');
    await complete.uncheck();
    await page.waitForFunction(()=>document.querySelector('.knowledge-lesson-status')?.textContent==='待阅读');
    await page.goto(url);
    await page.waitForFunction(()=>window.readingListening?.inkLoaded);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.locator('#mobile-jump').isVisible(),false);
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="knowledge-demo-old"]').click();
    await page.waitForFunction(()=>document.querySelector('#title')?.textContent==='旧知识文章 · Codex（GPT-6）');
    await page.locator('#questions-section').waitFor({state:'visible'});
    assert.match(await page.locator('#progress').innerText(),/1\s*\/\s*1/);
    assert.equal(await page.locator('input[name="answer"][value="1"]').isChecked(),true);
    assert.equal(await page.locator('[data-toggle="questions"]').isVisible(),true);
    await page.locator('#reading-history summary').click();
    await page.locator('[data-history-id="exam-001"]').click();
    await page.waitForFunction(()=>document.querySelector('#title')?.textContent==='考试阅读');
    await page.locator('#questions-section').waitFor({state:'visible'});
    assert.match(await page.locator('#progress').innerText(),/0\s*\/\s*1/);
    assert.equal(await page.locator('[data-toggle="questions"]').isVisible(),true);
    await page.locator('#reading-history summary').click();
    await page.locator(`[data-history-id="${lesson.id}"]`).click();
    await page.waitForFunction(title=>document.querySelector('#title')?.textContent===title,readerTitle);
    assert.equal(await page.locator('#questions-section').isVisible(),false);
    assert.equal(await page.locator('[data-toggle="questions"]').isVisible(),false);
    assert.equal(await page.locator('#mobile-jump').isVisible(),false);
    assert.deepEqual(pageErrors,[]);
    console.log('PASS: ten dimensions, catalogue modal, shared feedback, drafts, no article switch, dates, close, mobile; existing reader and history');
  } finally {
    await browser?.close();
    server.kill();
    await closed;
    fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
