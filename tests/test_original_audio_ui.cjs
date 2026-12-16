const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const lesson = JSON.parse(fs.readFileSync(path.join(root, 'readings/bc-a2-changing-a-meeting-time.json')));
const sound = Buffer.alloc(44 + 8000 * 2 * 20);
sound.write('RIFF', 0);sound.writeUInt32LE(sound.length-8,4);sound.write('WAVEfmt ',8);
sound.writeUInt32LE(16,16);sound.writeUInt16LE(1,20);sound.writeUInt16LE(1,22);
sound.writeUInt32LE(8000,24);sound.writeUInt32LE(16000,28);sound.writeUInt16LE(2,32);
sound.writeUInt16LE(16,34);sound.write('data',36);sound.writeUInt32LE(sound.length-44,40);
const saves=[],errors=[];
const json=(res,data)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='POST'){
    let body='';for await(const chunk of req)body+=chunk;
    if(url.pathname==='/api/listening-state')saves.push(JSON.parse(body));
    return json(res,{ok:true});
  }
  if(url.pathname==='/api/session')return json(res,lesson);
  if(url.pathname==='/api/listening-state')return json(res,{state:{positions:{P1:3}}});
  if(url.pathname==='/api/voices')return json(res,{voices:[{id:'en-US-JennyNeural',label:'Jenny'}]});
  if(url.pathname==='/api/reading-marks')return json(res,{marks:[]});
  if(url.pathname==='/api/reading-ink')return json(res,{strokes:[]});
  if(url.pathname==='/api/listening')return json(res,{kind:'original-recording',voice:null,words:[],sentences:[],audioUrl:'/test.wav'});
  if(url.pathname==='/test.wav'){
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
    const start=range?Number(range[1]):0,end=range&&range[2]?Number(range[2]):sound.length-1;
    const headers={'Content-Type':'audio/wav','Content-Length':end-start+1,'Accept-Ranges':'bytes'};
    if(range)headers['Content-Range']=`bytes ${start}-${end}/${sound.length}`;
    res.writeHead(range?206:200,headers);return res.end(sound.subarray(start,end+1));
  }
  const name=url.pathname==='/'?'reading_studio.html':url.pathname.slice(1);
  if(!/^[a-z_]+\.(?:js|css|html)$/.test(name)||!fs.existsSync(path.join(root,name)))return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html'});
  fs.createReadStream(path.join(root,name)).pipe(res);
});
(async()=>{
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(()=>window.readingListening?.originalRecording);
    assert.equal(await page.locator('body').getAttribute('data-reader-mode'),'listening');
    assert.equal(await page.locator('.ai-label').innerText(),'原站录音');
    assert.equal(await page.locator('.para-text').isVisible(),false);
    for(const selector of ['.voice-control','[data-toggle=ktv]','.sentence-controls','[data-act=favorite]','#listen-favorites'])assert.equal(await page.locator(selector).isVisible(),false,selector);
    await page.locator('[data-act=play]').click();
    await page.waitForFunction(()=>window.readingListening.track?.kind==='original-recording'&&!window.readingListening.audio.paused);
    assert.ok(await page.evaluate(()=>window.readingListening.audio.currentTime)>=3,'restores playback position');
    await page.locator('[data-setting=speed]').selectOption('0.75');
    assert.equal(await page.evaluate(()=>window.readingListening.audio.playbackRate),0.75);
    await page.locator('[data-act=play]').click();
    await page.locator('.listen-seek').fill('7');
    assert.ok(Math.abs(await page.evaluate(()=>window.readingListening.audio.currentTime)-7)<0.15);
    await page.locator('.listen-more > summary').click();
    await page.locator('[data-act=set-a]').click();
    await page.locator('.listen-seek').fill('9');
    await page.locator('[data-act=set-b]').click();
    assert.deepEqual(await page.evaluate(()=>{const ab=window.readingListening.ab;return [ab.a,ab.b,ab.enabled];}),[7,9,true]);
    await page.waitForFunction(()=>!window.readingListening.audio.paused);
    await page.evaluate(()=>{window.readingListening.audio.currentTime=9.2;window.readingListening.reachedEnd();});
    assert.ok(await page.evaluate(()=>window.readingListening.audio.currentTime)<8,'A-B actually loops');
    await page.locator('[data-mode=reading]').click();
    assert.equal(await page.evaluate(()=>window.readingListening.audio.paused),true);
    assert.equal(await page.locator('.para-text').isVisible(),true);
    assert.equal(await page.locator('.listening-player').isVisible(),false);
    assert.equal(await page.locator('.dialogue-turn').count(),16);
    assert.equal(await page.locator('.analysis-trigger').count(),0);
    await page.locator('.paragraph-analysis > summary').click();
    await page.locator('.analysis-trigger').first().waitFor();
    await page.locator('[data-mode=listening]').click();
    assert.equal(await page.locator('.para-text').isVisible(),false);
    assert.equal(await page.locator('.analysis-trigger:visible').count(),0);
    assert.deepEqual(errors,[]);
    await page.waitForTimeout(550);
    assert.ok(saves.some(x=>x.sessionId===lesson.id&&x.state.positions.P1>=7));
    console.log('PASS: original recording mode, hidden transcript, playback, speed, seek, A-B loop, position save, reading analysis, TTS controls hidden');
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
