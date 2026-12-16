const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
const project=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'article-practice-ui-'));
fs.mkdirSync(path.join(temp,'sets'));
const article=JSON.parse(fs.readFileSync(path.join(project,'current_session.json')));
fs.writeFileSync(path.join(temp,'session.json'),JSON.stringify(article));
const source={kind:'article-adaptation',materialLabel:'Test article',path:'test.json',page:'P1',sid:'s1'};
const practice={id:'article-test',articleId:article.id,title:'本文语言练习',level:'其他',modes:['backtranslation','dictation'],source,
 questions:[{id:'q1',english:'Knowing the answer does not guarantee a win.',chinese:'知道答案并不能保证获胜。',dictationChunks:[{start:0,end:3,chinese:'知道答案'},{start:3,end:6,chinese:'并不能保证'},{start:6,end:8,chinese:'获胜'}],dictationPhonetics:[{index:5,word:'guarantee',ipa:'ˌɡærənˈtiː',source:'Checked fixture pronunciation'}],source,hints:['保留否定的范围'],vocabulary:[],explanation:'Does not guarantee is not the same as guarantees failure.',learningFocus:'否定保证',adaptationReason:'减去修辞，保留条件。'},
 {id:'q2',english:'People may think differently.',chinese:'人们可能想得不一样。',source,hints:[],explanation:'may preserves uncertainty.',learningFocus:'可能性',adaptationReason:'保持不确定性。'},
 {id:'q3',english:'As the same group plays more rounds and sees the results, its guesses tend to move closer to zero.',chinese:'随着同一组人进行更多轮游戏并看到结果，他们猜的数字往往会逐渐接近零。',source,hints:[],explanation:'As 表示随着，tend to 保留趋势。',learningFocus:'过程',adaptationReason:'用户报告的真实练习句。'}]};
fs.writeFileSync(path.join(temp,'sets/article-test.json'),JSON.stringify(practice));
// Reproduce the reported saved state, including the open answer reference.
fs.writeFileSync(path.join(temp,'dictation.json'),JSON.stringify({practices:{'article-test':{q3:{
 revision:1,ghostEnabled:true,ghostDelay:1500,showChinese:true,revealed:true,answerViewed:true,
 words:['As','t',...Array(17).fill('')]
}}}}));
fs.writeFileSync(path.join(temp,'sets/legacy-test.json'),JSON.stringify({...practice,id:'legacy-test',articleId:undefined,modes:undefined,title:'旧回译记录'}));
const code=`
import sys,json,wave
from pathlib import Path
import reading_studio_local as s
import reading_listening as l
r=Path(sys.argv[1])
for key,name in [('SESSION_FILE','session.json'),('TRANSLATION_SETS_DIR','sets'),('TRANSLATION_PROGRESS_FILE','translation.json'),('DICTATION_PROGRESS_FILE','dictation.json'),('TRANSLATION_ARCHIVE_FILE','archive.json'),('TRANSLATION_PRACTICE_FILE','absent.json'),('INK_FILE','ink.json'),('MARKS_FILE','marks.json'),('HISTORY_DIR','history'),('READINGS_DIR','readings'),('EVENTS_FILE','events.jsonl')]:setattr(s,key,r/name)
l.STATE_FILE=r/'listening.json'
s.post_tracker=lambda *a:True
with wave.open(str(r/'sample.wav'),'wb') as w:
 w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\\0\\0'*160000)
def speak(text,voice):
 with (r/'audio-requests.jsonl').open('a') as out:out.write(json.dumps({'text':text,'voice':voice})+'\\n')
 return r/'sample.wav'
s.ensure_utterance=speak
server=s.ReadingHTTPServer(('127.0.0.1',0),s.Handler)
print(server.server_port,flush=True);server.serve_forever()
`;
const server=spawn('python3',['-c',code,temp],{cwd:project,stdio:['ignore','pipe','pipe']});
let logs='';server.stderr.on('data',d=>logs+=d);
(async()=>{
 let browser;
 try{
  const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('exit',c=>reject(Error(c+logs)));});
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  for(const width of [1280,820,390]){
   const context=await browser.newContext({viewport:{width,height:950},hasTouch:width<1000});
   await context.addInitScript(()=>{
    const play=HTMLMediaElement.prototype.play;
    window.__dictationPlayTimes=[];
    HTMLMediaElement.prototype.play=function(...args){
     window.__dictationAudio=this;
     window.__dictationPlayTimes.push(this.currentTime);
     return play.apply(this,args);
    };
   });
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   let phoneticFailure=false;
   const phoneticRequests=[];
   await page.route('**/api/dictionary?*',async route=>{
    const word=new URL(route.request().url()).searchParams.get('word');phoneticRequests.push(word);
    if(word==='win'&&phoneticFailure){await route.fulfill({status:503,json:{error:'Fixture dictionary offline'}});return;}
    if(word==='differently'){
     await route.fulfill({json:{word,phonetic:'',source:'Fixture dictionary',lemma:{word:'different',phonetic:'ˈdɪfərənt'}}});return;
    }
    await route.continue();
   });
   await page.goto(`http://127.0.0.1:${port}/#reading`);
   await page.locator('[data-mode="dictation"]').waitFor();
   assert.equal(await page.locator('.study-navigation [data-study-view="backtranslation"]').count(),0);
   await page.locator('[data-mode="dictation"]').click();
   await page.locator('.dt-word').first().waitFor();
   if(width===1280){
    await page.locator('[data-dt-question="2"]').click();
    assert.equal(await page.locator('.dt-reference').count(),1);
    await page.locator('[data-slot="1"]').click();await page.locator('[data-slot="1"]').press('End');
    await page.locator('[data-slot="1"]').press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'1','open reference must not silently disable the enabled ghost and let Tab skip the word');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'h');
    assert.equal(await page.locator('[data-slot="1"]').inputValue(),'t');
    await page.locator('[data-slot="1"]').press('Tab');
    assert.equal(await page.locator('[data-slot="1"]').inputValue(),'th');
    await page.locator('.dt-ghost-suffix').waitFor();
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'e','hesitation also works with the open saved reference');
    await page.screenshot({path:path.join(project,'output/dictation-q3-ghost-fixed.png'),fullPage:true,animations:'disabled'});
    await page.locator('[data-slot="1"]').press('Tab');
    assert.equal(await page.locator('[data-slot="1"]').inputValue(),'the');
    await page.reload();await page.locator('.dt-word').first().waitFor();
    await page.locator('[data-slot="1"]').fill('t');await page.locator('[data-slot="1"]').press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'1','saved/reopened reference must not break Tab');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'h');
    console.log('PASS reported q3 open-reference regression');
   }
   // Return to first sentence when earlier viewport tests left a resume position.
   await page.locator('[data-dt-question="0"]').click();
   if(await page.locator('.dt-reference').count())await page.locator('[data-dt-answer]').click();
   await page.locator('[data-dt-clear]').click();
   if(width===1280){
    assert.equal(await page.locator('#dt-ghost-enabled').isChecked(),false);
    await page.locator('[data-slot="0"]').fill('K');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0);
    await page.locator('#dt-ghost-enabled').check();
    assert.equal(await page.locator('#dt-ghost-delay').inputValue(),'3000');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0,'no immediate answer on typing');
    const started=Date.now();await page.locator('.dt-ghost-suffix').waitFor();
    assert(Date.now()-started>=2700,'only a real hesitation reveals the next letter');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'n');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'K');
    assert.equal(await page.locator('.dt-ghost').first().getAttribute('aria-hidden'),'true');
    await page.locator('[data-slot="0"]').press('Tab');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kn','one acceptance adds exactly one letter');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'0');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0);
    await page.locator('[data-slot="0"]').press('Tab');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'o','Tab can summon a letter before the delay');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kn');
    await page.locator('[data-slot="0"]').press('Tab');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kno');
    await page.locator('#dt-ghost-delay').selectOption('0');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0,'manual mode never reveals immediately');
    await page.locator('[data-slot="0"]').press('Tab');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'w');
    await page.locator('[data-slot="0"]').dispatchEvent('compositionstart');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0);
    await page.locator('[data-slot="0"]').dispatchEvent('compositionend');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0);
    await page.locator('[data-slot="0"]').press('ArrowLeft');
    await page.locator('[data-slot="0"]').press('Tab');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kno','Tab in the middle keeps normal navigation');
    await page.locator('[data-slot="0"]').focus();await page.locator('[data-slot="0"]').press('End');
    await page.locator('[data-slot="0"]').press('Shift+Tab');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kno');
    await page.locator('[data-slot="1"]').fill('tx');
    await page.locator('[data-slot="1"]').press('Tab');
    assert.equal(await page.locator('.dt-ghost-suffix').count(),0);
    assert.equal(await page.locator('[data-slot="1"]').inputValue(),'tx','a wrong prefix never gets overwritten');
    await page.evaluate(()=>{window.__originalRandom=Math.random;Math.random=()=>.999999;});
    await page.locator('[data-slot="2"]').focus();await page.locator('[data-dt-word-hint]').click();
    assert.equal(await page.locator('[data-slot="7"]').inputValue(),'win','random sample can start at the end instead of the focused word');
    assert.equal(await page.locator('[data-slot="6"]').inputValue(),'a','the sample contains distinct blank positions');
    assert.equal(await page.locator('[data-slot="2"]').inputValue(),'','random hints need not fill the focused word');
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kno','word hints preserve partially typed answers');
    assert.equal(await page.locator('[data-slot="1"]').inputValue(),'tx','word hints preserve wrong answers too');
    assert.equal(await page.locator('input[data-given="true"]').count(),2);
    await page.locator('#dt-word-hint-count').selectOption('1');
    await page.evaluate(()=>{Math.random=()=>0;});
    await page.locator('[data-slot="4"]').focus();await page.locator('[data-dt-word-hint]').click();
    assert.equal(await page.locator('[data-slot="2"]').inputValue(),'answer','the sample can also select an earlier blank, independently of focus');
    assert.equal(await page.locator('[data-slot="4"]').inputValue(),'');
    await page.evaluate(()=>{Math.random=window.__originalRandom;delete window.__originalRandom;});
    await page.locator('#dt-word-hint-count').selectOption('2');
    await page.locator('#dt-chinese').check();
    await page.locator('[data-slot="0"]').fill('Knowing');await page.locator('[data-slot="1"]').fill('the');
    await page.locator('[data-slot="5"]').fill('gu');await page.locator('[data-slot="5"]').press('Tab');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'a','never expose the rest of the word');
    assert.equal(await page.locator('#dt-word-hint').count(),0,'there is no separate letter panel below');
    const alignment=await page.locator('[data-slot="5"]').evaluate(input=>{
     const ghost=input.parentElement.querySelector('.dt-ghost'),a=getComputedStyle(input),b=getComputedStyle(ghost),suffix=ghost.querySelector('.dt-ghost-suffix');
     const range=document.createRange();range.selectNodeContents(ghost.querySelector('.dt-ghost-prefix'));
     const prefixBox=range.getBoundingClientRect(),suffixBox=suffix.getBoundingClientRect();
     return {inputAlign:a.textAlign,ghostPosition:b.position,inputFont:a.font,ghostFont:b.font,
      offset:input.getBoundingClientRect().left-ghost.getBoundingClientRect().left,padding:[a.paddingLeft,b.paddingLeft],
      sameLine:Math.abs(prefixBox.top-suffixBox.top)<1,adjacent:Math.abs(prefixBox.right-suffixBox.left)<1};
    });
    assert.equal(alignment.inputAlign,'left');assert.equal(alignment.ghostPosition,'absolute');
    assert.equal(alignment.inputFont,alignment.ghostFont);assert.equal(alignment.offset,0);
    assert.equal(alignment.padding[0],alignment.padding[1]);assert(alignment.sameLine&&alignment.adjacent,'ghost letter must sit directly after the typed prefix');
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:path.join(project,'output/dictation-inline-hints.png'),fullPage:true,animations:'disabled'});
    const expected=['Knowing','the','answer','does','not','guarantee','a','win'];
    for(let i=0;i<expected.length;i++)await page.locator(`[data-slot="${i}"]`).fill(expected[i]);
    await page.locator('[data-dt-check]').click();await page.getByText(/与音频一致 8 \/ 8/).waitFor();
    const result=await page.locator('.dt-result').innerText();assert(result.includes('给词提示')&&result.includes('幽灵输入'));
    await page.reload();await page.locator('.dt-word').first().waitFor();
    assert.equal(await page.locator('#dt-ghost-enabled').isChecked(),true);assert.equal(await page.locator('#dt-ghost-delay').inputValue(),'0');
    const saved=JSON.parse(fs.readFileSync(path.join(temp,'dictation.json'),'utf8')).practices['article-test'].q1;
    assert.deepEqual(saved.wordHints,[2,6,7]);assert.deepEqual(saved.ghostAccepted,[0]);
    assert.deepEqual(saved.checkHistory.at(-1).assistance.wordHints,[2,6,7]);
    assert.equal(saved.checkHistory.at(-1).assisted,true);
    await page.locator('#dt-chinese').uncheck();await page.locator('[data-dt-clear]').click();
    assert.equal(await page.locator('#dt-assist-note').innerText(),'');
    await page.locator('#dt-ghost-enabled').uncheck();
   }else{
    await page.locator('[data-slot="0"]').fill('K');await page.locator('#dt-ghost-enabled').check();
    await page.locator('#dt-ghost-delay').selectOption('0');
    await page.locator('#dt-accept-ghost').tap();
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'K','first tap only summons a letter');
    assert.equal(await page.locator('.dt-ghost-suffix').innerText(),'n');
    await page.locator('#dt-accept-ghost').tap();
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Kn','touch accepts exactly one letter');
    await page.locator('#dt-ghost-enabled').uncheck();await page.locator('[data-dt-clear]').click();
    await page.locator('[data-dt-word-hint]').tap();
    const hinted=await page.locator('[data-slot]').evaluateAll(inputs=>inputs.map(input=>input.value));
    assert.equal(hinted.filter(Boolean).length,2);
    const target=['Knowing','the','answer','does','not','guarantee','a','win'];
    assert(hinted.every((word,i)=>!word||word===target[i]),'touch hints fill only the sampled target slots');
    await page.locator('[data-dt-clear]').click();
   }
   assert.equal(await page.locator('.reader').isVisible(),false);
   assert.equal(await page.locator('#analysis-dock').isVisible(),false);
   assert.equal(await page.locator('.dt-chinese').count(),0);
   assert.equal(await page.locator('.dt-reference').count(),0);
   assert.equal(await page.locator('.dt-word').count(),8);
   assert(!(await page.locator('#article-practice').innerText()).includes(practice.questions[0].english));
   await page.locator('#dt-chinese').check();
   assert.equal(await page.locator('.dt-chunk-zh').count(),3);
   assert.equal(await page.locator('.dt-chinese').count(),0,'no whole sentence above the slots');
   assert(await page.locator('.dt-chunk').evaluateAll(chunks=>chunks.every(chunk=>chunk.querySelector('.dt-chunk-zh').getBoundingClientRect().top>=chunk.querySelector('.dt-chunk-words').getBoundingClientRect().bottom)),'Chinese belongs beneath its own English chunk');
   await page.screenshot({path:path.join(project,`output/dictation-chunks-${width}.png`),fullPage:true});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.equal(await page.locator('.dt-reference').count(),0);
   await page.locator('#dt-chinese').uncheck();
   await page.locator('[data-slot="0"]').fill('Knowing');
   await page.locator('[data-slot="0"]').press('Space');
   assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'0','Space replays instead of moving focus');
   assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Knowing','Space must not insert whitespace or change the draft');
   await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
   await page.waitForFunction(()=>window.__dictationAudio.currentTime>0.2);
   const plays=await page.evaluate(()=>window.__dictationPlayTimes.length);
   await page.locator('[data-slot="0"]').press('Space');
   await page.waitForFunction(n=>window.__dictationPlayTimes.length===n+1,plays);
   assert.equal(await page.evaluate(()=>window.__dictationPlayTimes.at(-1)),0,'Space restarts an already-playing sentence from the beginning');
   await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
   await page.locator('#dt-play').click();
   await page.getByRole('button',{name:'播放本句',exact:true}).waitFor();
   await page.evaluate(()=>{window.__dictationAudio.currentTime=0.6;});
   await page.locator('[data-slot="0"]').press('Space');
   await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.__dictationPlayTimes.at(-1)),0,'Space restarts paused audio rather than resuming');
   await page.locator('#dt-play').focus();await page.keyboard.press('Space');
   await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.__dictationAudio.paused),false,'Space on the playback button must replay rather than toggle off');
   await page.evaluate(()=>document.activeElement.blur());
   const held=await page.evaluate(()=>window.__dictationPlayTimes.length);
   await page.keyboard.down('Space');await page.keyboard.down('Space');await page.keyboard.up('Space');
   await page.waitForFunction(n=>window.__dictationPlayTimes.length===n+1,held);
   assert.equal(await page.evaluate(()=>window.__dictationPlayTimes.length),held+1,'held Space triggers only one replay');
   await page.locator('[data-slot="0"]').focus();
   const exclusions=await page.locator('[data-slot="0"]').evaluate(input=>{
    const before=window.__dictationPlayTimes.length;
    const untouched=[{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{isComposing:true}].map(options=>{
     const key=new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true,...options});
     input.dispatchEvent(key);return !key.defaultPrevented;
    });
    return {untouched,unchanged:window.__dictationPlayTimes.length===before};
   });
   assert(exclusions.untouched.every(Boolean)&&exclusions.unchanged,'IME and system shortcuts keep their normal behavior');
   const beforeCheckbox=await page.evaluate(()=>window.__dictationPlayTimes.length);
   await page.locator('#dt-loop').focus();await page.keyboard.press('Space');
   assert.equal(await page.locator('#dt-loop').isChecked(),true,'checkbox retains native Space activation');
   assert.equal(await page.evaluate(()=>window.__dictationPlayTimes.length),beforeCheckbox);
   await page.locator('#dt-loop').uncheck();
   await page.locator('#ap-prepare').click();
   const beforeDialog=await page.evaluate(()=>window.__dictationPlayTimes.length);
   await page.locator('#ap-request-text').press('Space');
   assert.equal(await page.evaluate(()=>window.__dictationPlayTimes.length),beforeDialog,'Space inside the preparation dialog never replays the sentence');
   await page.getByRole('button',{name:'关闭',exact:true}).click();
   await page.locator('[data-slot="0"]').focus();await page.keyboard.press('Tab');
   assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'1','normal Tab still moves to the next word');
   await page.locator('[data-slot="1"]').press('Backspace');
   assert.equal(await page.evaluate(()=>document.activeElement.dataset.slot),'0');
   const typed=['Knowing','the','answer','does','not','guarantee','a','win'];
   for(let i=0;i<typed.length;i++)await page.locator(`[data-slot="${i}"]`).fill(typed[i]);
   await page.locator('[data-dt-check]').click();
   await page.getByText(/与音频一致 8 \/ 8/).waitFor();
   assert.equal(await page.locator('.dt-reference').count(),0,'checking must not reveal reference');
   assert.equal(await page.locator('.dt-word-phonetic').count(),0,'checking alone must not expose pronunciation hints');
   phoneticFailure=width===1280;
   await page.locator('[data-dt-answer]').click();
   assert.equal(await page.locator('.dt-word-answer').count(),8);
   if(phoneticFailure){
    await page.locator('[data-phonetic-slot="7"][data-status="unavailable"]').waitFor();
    assert.equal(await page.locator('.dt-word-answer').last().innerText(),'win','dictionary failure must not block answer comparison');
    await page.locator('[data-dt-answer]').click();phoneticFailure=false;
    await page.locator('[data-dt-answer]').click();
   }
   await page.waitForFunction(()=>document.querySelectorAll('.dt-word-phonetic[data-status="ready"]').length===8);
   assert.equal(await page.locator('[data-phonetic-slot="5"]').innerText(),'/ˌɡærənˈtiː/');
   assert(!phoneticRequests.includes('guarantee'),'reviewed metadata takes priority over dictionary lookup');
   assert.deepEqual(await page.locator('[data-slot]').evaluateAll(nodes=>nodes.map(node=>node.value)),typed,'hydration must not rewrite answers');
   assert(await page.locator('.dt-word-stack').evaluateAll(stacks=>stacks.every(stack=>{
    const input=stack.querySelector('input').getBoundingClientRect(),answer=stack.querySelector('.dt-word-answer').getBoundingClientRect(),phonetic=stack.querySelector('.dt-word-phonetic').getBoundingClientRect();
    return answer.top>=input.bottom&&phonetic.top>=answer.bottom;
   })),'the correct word and pronunciation sit directly beneath their own input');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.screenshot({path:path.join(project,`output/dictation-phonetics-${width}.png`),fullPage:true});
   await page.locator('[data-dt-answer]').click();
   assert.equal(await page.locator('.dt-word-phonetic').count(),0,'hiding answers also hides all phonetics');
   await page.locator('[data-slot="5"]').fill('garantee');
   await page.locator('[data-mode="backtranslation"]').click();
   await page.locator('[data-question="0"]').waitFor();
   await page.locator('[data-question="0"]').click();
   if(await page.locator('[data-action="stage1"]').count())await page.locator('[data-action="stage1"]').click();
   await page.locator('#bt-answer').fill('这是我修改过的中文 '+width);
   await page.locator('[data-action="stage2"]').click();
   assert.equal(await page.locator('.bt-prompt').innerText(),'这是我修改过的中文 '+width);
   assert.equal(await page.locator('.reader').isVisible(),false);
   await page.locator('#bt-answer').fill('Knowing the answer does not garantee a win.');
   await page.locator('[data-action="grade"]').click();
   await page.locator('.bt-compare-change').waitFor();
   await page.locator('[data-action="edit-english"]').click();
   assert.equal(await page.locator('.bt-inline-reference p').innerText(),practice.questions[0].english);
   await page.locator('[data-mode="dictation"]').click();
   await page.locator('[data-slot="5"]').waitFor();
   assert.equal(await page.locator('[data-slot="5"]').inputValue(),'garantee','dictation draft independent of translation');
   await page.locator('[data-dt-question="1"]').click();
   await page.locator('[data-slot="0"]').fill('People');
   await page.locator('[data-dt-answer]').click();
   await page.locator('[data-phonetic-slot="3"][data-status="missing"]').waitFor();
   assert.equal(await page.locator('[data-phonetic-slot="3"]').innerText(),'暂无音标','a missing surface form must never borrow the lemma pronunciation');
   await page.locator('[data-dt-answer]').click();
   await page.locator('#dt-loop').check();
   await page.locator('#dt-speed').selectOption('0.75');
   await page.locator('#dt-play').click();
   await page.getByRole('button',{name:'暂停',exact:true}).waitFor();
   const audioRequests=fs.readFileSync(path.join(temp,'audio-requests.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
   assert.equal(audioRequests.at(-1).text,'People may think differently.');
   assert.equal(await page.locator('#dt-speed').inputValue(),'0.75');
   await page.locator('[data-mode="reading"]').click();
   assert.equal(await page.locator('.reader').isVisible(),true);
   await page.locator('[data-mode="dictation"]').click();
   await page.locator('[data-slot="0"]').waitFor();
   assert.equal(await page.locator('[data-slot="0"]').inputValue(),'People');
   await page.locator('#ap-prepare').click();
   await page.locator('[name="prepare-backtranslation"]').check();
   assert((await page.locator('#ap-request-text').inputValue()).includes('回译和听写'));
   await page.getByRole('button',{name:'关闭',exact:true}).click();
   await page.reload();await page.locator('[data-mode="dictation"]').click();
   await page.locator('[data-slot="0"]').waitFor();
   assert.equal(await page.locator('[data-slot="0"]').inputValue(),'People');
   await page.locator('[data-dt-question="0"]').click();
   assert.equal(await page.locator('[data-slot="5"]').inputValue(),'garantee');
   await page.screenshot({path:path.join(project,`output/article-practice-${width}.png`),fullPage:true});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal page overflow');
   if(width===1280){
    await page.locator('#theme-switcher > summary').click();
    await page.locator('[data-theme-choice="obsidian"]').click();
    await page.waitForFunction(()=>getComputedStyle(document.body).color==='rgb(236, 238, 242)');
    await page.screenshot({path:path.join(project,'output/article-practice-dark.png'),fullPage:true,animations:'disabled'});
    // A second device modifies the same draft; the stale page must keep its local edit.
    const snapshot=await (await page.request.get(`http://127.0.0.1:${port}/api/dictation/set?id=article-test`)).json();
    const revision=snapshot.state.q1.revision;
    const remote=await page.request.post(`http://127.0.0.1:${port}/api/dictation/progress`,{headers:{Origin:`http://127.0.0.1:${port}`},data:{practiceId:'article-test',questionId:'q1',revision,words:['Remote','the','answer','does','not','guarantee','a','win']}});
    assert.equal(remote.status(),200);
    await page.locator('[data-slot="0"]').fill('Local');
    await page.locator('#dt-recover').waitFor();
    assert.equal(await page.locator('[data-slot="0"]').inputValue(),'Local');
    await page.locator('#dt-recover').click();
    assert((await page.getByRole('textbox',{name:'冲突草稿'}).inputValue()).includes('Local'));
    await page.locator('[data-reload]').click();
    await page.waitForFunction(()=>document.querySelector('[data-slot="0"]')?.value==='Remote');
    // Offline save failure recovers the exact words after reload instead of discarding them.
    await page.route('**/api/dictation/progress',route=>route.abort());
    await page.locator('[data-slot="0"]').fill('Offline');
    await page.locator('#dt-retry').waitFor();
    await page.reload();await page.locator('[data-mode="dictation"]').click();
    await page.waitForFunction(()=>document.querySelector('[data-slot="0"]')?.value==='Offline');
    await page.unrouteAll({behavior:'wait'});
    if(await page.locator('#dt-retry').isVisible())await page.locator('#dt-retry').click();
    await page.waitForFunction(()=>document.querySelector('#dt-save')?.textContent==='已保存');
    // Redo while a hint save is in flight; a network error must not revive old hints.
    let holdHint,enteredHint;
    const heldHint=new Promise(resolve=>holdHint=resolve),hintStarted=new Promise(resolve=>enteredHint=resolve);
    await page.locator('[data-dt-clear]').click();await page.waitForFunction(()=>document.querySelector('#dt-save')?.textContent==='已保存');
    await page.route('**/api/dictation/progress',async route=>{enteredHint();await heldHint;await route.abort();});
    await page.locator('[data-slot="2"]').focus();await page.locator('[data-dt-word-hint]').click();
    await hintStarted;
    await page.locator('[data-dt-clear]').click();
    holdHint();await page.locator('#dt-retry').waitFor();
    await page.unrouteAll({behavior:'wait'});await page.locator('#dt-retry').click();
    await page.waitForFunction(()=>document.querySelector('#dt-save')?.textContent==='已保存');
    const afterReset=JSON.parse(fs.readFileSync(path.join(temp,'dictation.json'),'utf8')).practices['article-test'].q1;
    assert.deepEqual(afterReset.wordHints,[],'redo must discard even unsaved word hints');
    assert(afterReset.words.every(word=>word===''));assert(afterReset.checkHistory.length>0);
    // A successful redo whose response is lost can be safely acknowledged on retry.
    await page.locator('[data-slot="0"]').fill('Try');
    await page.waitForFunction(()=>document.querySelector('#dt-save')?.textContent==='已保存');
    await page.route('**/api/dictation/progress',async route=>{await route.fetch();await route.abort();});
    await page.locator('[data-dt-clear]').click();await page.locator('#dt-retry').waitFor();
    await page.unrouteAll({behavior:'wait'});await page.locator('#dt-retry').click();
    await page.waitForFunction(()=>document.querySelector('#dt-save')?.textContent==='已保存');
    assert.equal(await page.locator('#dt-recover').isVisible(),false,'lost redo response must not cause a false conflict');
   }
   await page.locator('[data-mode="backtranslation"]').click();
   await page.locator('#ap-history').click();
   await page.locator('[data-set-id="legacy-test"]').waitFor();
   assert.deepEqual(errors,[]);
   await context.close();console.log('PASS article practice '+width+'px');
  }
  const emptyContext=await browser.newContext({viewport:{width:820,height:1000}});
  const empty=await emptyContext.newPage();
  await empty.route('**/api/backtranslation/sets',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({sets:[],trash:[],stats:{}})}));
  await empty.goto(`http://127.0.0.1:${port}/#reading`);
  await empty.locator('[data-mode="dictation"]').click();
  await empty.getByText('本文还没有听写练习',{exact:true}).waitFor();
  await empty.locator('[data-mode="backtranslation"]').click();
  await empty.getByText('本文还没有回译练习',{exact:true}).waitFor();
  assert.equal(fs.readdirSync(path.join(temp,'sets')).length,2,'empty modes must never generate sets automatically');
  await emptyContext.close();console.log('PASS optional empty modes do not generate exercises');
 }finally{if(browser)await browser.close();server.kill();fs.rmSync(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);console.error(logs.slice(-2500));process.exitCode=1;});
