/* Article practice shares the reader, neural voices and existing translation editor. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const tokenize=text=>[...text.matchAll(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g)];
  const names={backtranslation:'回译',dictation:'听写'};
  const cache=new Map(), pending=new Map(), inFlight=new Map(), blocked=new Set(), positions=new Map();
  const phoneticCache=new Map();
  const storageKey='article-practice.dictation.pending.v1';
  const linkingKey='article-practice.dictation.linking.v1';
  let showLinking=true;
  try{const saved=localStorage.getItem(linkingKey);if(saved==='false')showLinking=false;}catch{}
  let session=null, root=null, dictation=null, selected=null, index=0, scopeHistory=false;
  let epoch=0, timer=null, saving=null, busy=false, audioToken=0, audioURL='', loadingAudio=false;
  let readingPosition=null, activeMode='reading', audio=null, wordAudio=null, wordAudioToken=0, voices=[];
  let saveMessage='', saveError=false;
  let activeSlot=0, composing=false, ghostCandidate=null, ghostTimer=null, ghostSignature='', ghostVisible='';
  function rememberContext(){if(session)try{sessionStorage.setItem('article-practice.context.'+session.id,JSON.stringify({mode:activeMode,history:scopeHistory}));}catch{}}
  const keyFor=(id,qid)=>JSON.stringify([id,qid]);
  try {for(const [key,item] of JSON.parse(localStorage.getItem(storageKey)||'[]'))pending.set(key,item);}catch{}
  async function request(url,body) {
    const response=await fetch(url,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:true});
    const data=await response.json();
    if(!response.ok){const error=Error(data.error||'读取失败，请重试');error.status=response.status;throw error;}
    return data;
  }
  const mergePatch=(previous,next)=>({...(!next?.resetAttempt?previous:{}),...next});
  function persistPending(){try{const combined=new Map(inFlight);for(const [key,item] of pending){const old=combined.get(key);combined.set(key,old?{...old,patch:mergePatch(old.patch,item.patch)}:item);}localStorage.setItem(storageKey,JSON.stringify([...combined]));}catch{setStatus('本机暂存空间不可用，请保持页面打开并重试保存。',true);}}
  function setStatus(message,error=false) {
    saveMessage=message;saveError=error;
    const node=$('dt-save');if(!node)return;
    node.textContent=message;node.dataset.error=String(error);
    const retry=$('dt-retry');if(retry)retry.hidden=!error;
    const recover=$('dt-recover');if(recover)recover.hidden=!blocked.size;
  }
  function draft(q) {
    return selected.state[q.id] ||= {words:Array(tokenize(q.english).length).fill(''),showChinese:false,revealed:false,revision:0};
  }
  function applyLocal(state,patch,q) {
    const result={...state};
    if(result.revealed)result.answerViewed=true;
    if(result.showChinese)result.chineseViewed=true;
    if(patch.resetAttempt){
      Object.assign(result,{words:Array(tokenize(q.english).length).fill(''),revealed:false,answerViewed:false,
        chineseViewed:!!result.showChinese,hintLetters:Array(tokenize(q.english).length).fill(0),ghostShown:[],ghostAccepted:[],wordHints:[]});
      delete result.feedback;
    }
    Object.assign(result,patch);delete result.resetAttempt;
    if('words' in patch)delete result.feedback;
    if(result.revealed)result.answerViewed=true;
    if(result.showChinese)result.chineseViewed=true;
    return result;
  }
  function queue(patch) {
    if(!selected)return;
    patch={...patch};
    for(const key of ['ghostShown','ghostAccepted','wordHints'])if(key in patch)patch[key]=[...new Set(patch[key])].sort((a,b)=>a-b);
    const q=selected.questions[index],state=draft(q),key=keyFor(selected.id,q.id);
    const previous=pending.get(key);
    selected.state[q.id]=applyLocal(state,patch,q);
    pending.set(key,{practiceId:selected.id,questionId:q.id,revision:previous?.revision??state.revision??0,patch:mergePatch(previous?.patch,patch)});
    persistPending();setStatus('正在保存…');clearTimeout(timer);
    timer=setTimeout(()=>flush().catch(()=>{}),400);
  }
  function patchMatches(state,patch) {
    const expected={...patch};
    if(patch.resetAttempt){
      Object.assign(expected,{words:Array(state.words?.length||0).fill(''),revealed:false,answerViewed:false,
        chineseViewed:!!state.showChinese,hintLetters:Array(state.words?.length||0).fill(0),ghostShown:[],ghostAccepted:[],wordHints:[],...patch});
      delete expected.resetAttempt;
    }
    return Object.entries(expected).every(([key,value])=>JSON.stringify(state[key])===JSON.stringify(value));
  }
  async function saveDraft(item) {
    try{return await request('/api/dictation/progress',{practiceId:item.practiceId,questionId:item.questionId,revision:item.revision,...item.patch});}
    catch(error){
      // A lost response can leave a successful write looking like a conflict on retry.
      if(error.status===409){
        const remote=await request('/api/dictation/set?id='+encodeURIComponent(item.practiceId));
        const state=remote.state?.[item.questionId];
        if(state&&patchMatches(state,item.patch))return {state};
      }
      throw error;
    }
  }
  async function flush() {
    clearTimeout(timer);
    if(saving)return saving;
    saving=(async()=>{
      for(const [key] of pending) {
        if(blocked.has(key)){setStatus('其他页面更新过此题，请先处理草稿冲突。',true);throw Error('其他页面更新过此题，请先处理草稿冲突。');}
        const item=pending.get(key);pending.delete(key);inFlight.set(key,item);
        // Keep the in-flight draft on disk until the server confirms it.
        try {
          const result=await saveDraft(item);
          const next=pending.get(key);
          if(next)next.revision=result.state.revision;
          const practice=cache.get(item.practiceId);
          if(practice)practice.state[item.questionId]=applyLocal(result.state,next?.patch||{},practice.questions.find(q=>q.id===item.questionId));
          inFlight.delete(key);persistPending();
        } catch(error) {
          const next=pending.get(key);
          pending.set(key,{...item,patch:mergePatch(item.patch,next?.patch)});
          if(error.status===409)blocked.add(key);
          inFlight.delete(key);persistPending();setStatus(error.message+' 草稿已保留在本机。',true);
          throw error;
        }
      }
      setStatus('已保存');
    })();
    try{await saving;}finally{saving=null;}
  }
  function stopWordAudio() {
    wordAudioToken++;
    if(wordAudio)wordAudio.pause();
    dictation?.querySelectorAll('[data-phonetic-slot].is-speaking,[data-phonetic-slot].is-loading').forEach(el=>el.classList.remove('is-speaking','is-loading'));
  }
  function stopAudio() {
    audioToken++;loadingAudio=false;if(audio)audio.pause();
    stopWordAudio();
    const play=$('dt-play');if(play){play.textContent='播放本句';play.disabled=false;}
  }
  function speakPhoneticWord(button) {
    if(!selected||activeMode!=='dictation'||!wordAudio)return;
    const q=selected.questions[index];
    if(!q||!draft(q).revealed)return;
    const i=Number(button.dataset.phoneticSlot),match=tokenize(q.english)[i];
    if(!match)return;
    const word=match[0];
    stopAudio();
    const token=++wordAudioToken;
    const voice=window.readingListening?.state.voice||'en-US-JennyNeural';
    const url='/api/pronunciation?'+new URLSearchParams({word,voice});
    button.classList.add('is-loading');
    const clear=()=>{if(token===wordAudioToken)button.classList.remove('is-loading','is-speaking');};
    wordAudio.onplaying=()=>{if(token===wordAudioToken){button.classList.remove('is-loading');button.classList.add('is-speaking');const st=$('dt-audio-status');if(st)st.textContent='';}};
    wordAudio.onended=clear;
    wordAudio.onpause=clear;
    wordAudio.onerror=()=>{clear();if(token===wordAudioToken&&activeMode==='dictation'){const st=$('dt-audio-status');if(st)st.textContent='单词发音暂不可用，请点击音标重试。';}};
    wordAudio.src=url;
    wordAudio.playbackRate=Number(window.readingListening?.state.speed)||1;
    wordAudio.preservesPitch=true;
    try{const p=wordAudio.play();p?.catch(()=>{clear();if(token===wordAudioToken&&activeMode==='dictation'){const st=$('dt-audio-status');if(st)st.textContent='单词发音暂不可用，请点击音标重试。';}});}
    catch{clear();}
  }
  async function play() {
    if(!selected||busy||loadingAudio)return;
    if(!audio.paused){audio.pause();return;}
    const q=selected.questions[index],token=++audioToken;
    const voice=window.readingListening?.state.voice||'en-US-JennyNeural';
    const url='/api/article-practice/audio?'+new URLSearchParams({practiceId:selected.id,questionId:q.id,voice});
    try {
      loadingAudio=true;$('dt-play').textContent='正在准备配音…';$('dt-play').disabled=true;
      if(audioURL!==url) {
        const response=await fetch(url);
        if(!response.ok){const result=await response.json();throw Error(result.error||'配音暂不可用');}
        const blob=await response.blob();
        if(token!==audioToken)return;
        if(audio.src.startsWith('blob:'))URL.revokeObjectURL(audio.src);
        audio.src=URL.createObjectURL(blob);audioURL=url;
      }
      if(token!==audioToken)return;
      audio.playbackRate=Number(window.readingListening?.state.speed)||1;
      audio.preservesPitch=true;audio.loop=$('dt-loop')?.checked||false;
      if(audio.ended)audio.currentTime=0;
      await audio.play();
    } catch(error) {if(token===audioToken)$('dt-audio-status').textContent=error.message;}
    finally {if(token===audioToken){loadingAudio=false;syncPlay();}}
  }
  function restartAudio() {
    if(!selected||busy||loadingAudio)return;
    stopAudio();audio.currentTime=0;play();
  }
  function replayOnSpace(event) {
    if((event.code!=='Space'&&event.key!==' ')||event.defaultPrevented||event.isComposing||event.keyCode===229||composing
      ||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||activeMode!=='dictation'||!selected||busy
      ||!root||root.hidden||dictation.hidden||document.hidden
      ||(document.body.dataset.studyView&&document.body.dataset.studyView!=='reading'))return;
    const target=event.target instanceof Element?event.target:document.activeElement;
    if(!target||document.querySelector('dialog[open]')||target.closest('[role="dialog"]'))return;
    const slot=target.closest('#article-dictation [data-slot]');
    const playback=target.closest('#dt-play,[data-dt-restart]');
    if(!slot&&!playback&&(target.isContentEditable||target.closest('input,textarea,select,button,summary,a,[contenteditable],[role="textbox"],[role="combobox"],[role="slider"],[role="button"],[role="checkbox"],[role="switch"]')))return;
    event.preventDefault();
    if(!event.repeat)restartAudio();
  }
  function syncPlay(){const button=$('dt-play');if(button&&!loadingAudio){button.disabled=false;button.textContent=audio.paused?'播放本句':'暂停';}}
  function rememberIndex() {
    if(!selected)return;positions.set(selected.id,index);
    try{sessionStorage.setItem('article-practice.dt.index.'+selected.id,String(index));}catch{}
  }
  async function openSet(id) {
    const token=++epoch;stopAudio();clearGhost();
    try {
      await flush().catch(()=>{});
      const data=await request('/api/dictation/set?id='+encodeURIComponent(id));
      if(token!==epoch)return;
      data.state ||= {};
      for(const q of data.questions){
        const key=keyFor(data.id,q.id),local=pending.get(key);
        if(local){
          const state=data.state[q.id]||{};
          if(local.revision!==(state.revision||0)){
            if(patchMatches(state,local.patch)){
              pending.delete(key);blocked.delete(key);persistPending();setStatus('已保存');
            }else blocked.add(key);
          }
          data.state[q.id]=applyLocal(state,local.patch,q);
        }
      }
      cache.set(id,data);selected=data;
      let remembered=positions.get(id)||0;
      try{remembered=Number(sessionStorage.getItem('article-practice.dt.index.'+id))||remembered;}catch{}
      index=Math.min(data.questions.length-1,Math.max(0,remembered));activeSlot=0;render();
    } catch(error){if(token===epoch){setStatus(error.message,true);if(!selected)dictation.querySelector('.dt-content').innerHTML='<p role="alert">'+esc(error.message)+'</p>';}}
  }
  function render() {
    if(!selected)return;
    clearGhost();
    rememberIndex();
    const q=selected.questions[index],state=draft(q),matches=tokenize(q.english),typed=state.words||[];
    const checked=state.feedback&&JSON.stringify(state.feedback.words)===JSON.stringify(typed);
    const tokens=matches.map((match,i)=>{
      const end=match.index+match[0].length,next=matches[i+1]?.index??q.english.length;
      const punctuation=q.english.slice(end,next).trim();
      const mark=checked?(state.feedback.correct[i]?'correct':'different'):'';
      const size=Math.min(24,Math.max(6,(typed[i]||'').length+1,state.revealed?match[0].length+1:0));
      const review=state.revealed?'<span class="dt-word-review"><span class="dt-word-answer">'+esc(match[0])+'</span><span class="dt-phonetic-row"><button type="button" class="dt-word-phonetic" data-phonetic-slot="'+i+'" lang="en-fonipa" aria-label="播放第 '+(i+1)+' 个词发音">…</button><button type="button" class="dt-link-badge" data-link-slot="'+i+'" hidden></button></span><button type="button" class="dt-weak-tag" data-weak-slot="'+i+'" hidden></button></span>':'';
      return '<span class="dt-token"><span class="dt-word-stack"><span class="dt-word-wrap"><input class="dt-word" style="width:'+size+'ch" data-slot="'+i+'" type="text" aria-label="第 '+(i+1)+' 个词" aria-describedby="dt-input-help" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="100" '+(busy?'disabled ':'')+'value="'+esc(typed[i]||'')+'" data-given="'+!!state.wordHints?.includes(i)+'" data-result="'+mark+'"><span class="dt-ghost" aria-hidden="true"></span></span>'+review+'</span><span class="dt-punctuation" aria-hidden="true">'+esc(punctuation)+'</span></span>';
    });
    const chunks=alignedChunks(q,matches.length);
    const slots=state.showChinese&&chunks?chunks.map(chunk=>'<span class="dt-chunk"><span class="dt-chunk-words">'+tokens.slice(chunk.start,chunk.end).join('')+'</span><span class="dt-chunk-zh" lang="zh-Hans">'+esc(chunk.chinese)+'</span></span>').join(''):tokens.join('');
    const nav=selected.questions.map((item,i)=>'<button type="button" data-dt-question="'+i+'" aria-label="听写第 '+(i+1)+' 句" aria-pressed="'+(i===index)+'">'+(i+1)+'</button>').join('');
    const voice=window.readingListening?.state.voice||'en-US-JennyNeural';
    dictation.querySelector('.dt-content').innerHTML=
      '<div class="dt-topline"><nav class="dt-nav" aria-label="听写句子">'+nav+'</nav><div class="dt-meta-right"><p class="ap-provenance">基于本文 · AI 改写</p><span class="dt-counter">第 '+(index+1)+' / '+selected.questions.length+' 句</span></div></div>'+
      '<div class="dt-control-deck">'+
        '<div class="dt-player"><button type="button" class="ap-primary" id="dt-play">播放本句</button><button type="button" data-dt-restart aria-keyshortcuts="Space" title="空格：从头重播当前句">从头重播</button><label><input type="checkbox" id="dt-loop"'+(audio.loop?' checked':'')+'> 循环</label>'+
        '<label class="dt-speed-label">语速 <select id="dt-speed" aria-label="听写语速">'+[0.6,0.75,0.8,0.9,1,1.1,1.2,1.25,1.5].map(v=>'<option value="'+v+'"'+(v===(Number(window.readingListening?.state.speed)||1)?' selected':'')+'>'+v+'×</option>').join('')+'</select></label>'+
        '<details class="dt-options"><summary>声音</summary><label>AI 发音人 <select id="dt-voice" aria-label="听写发音人">'+(voices.length?voices:[{id:voice,label:'当前发音人'}]).map(v=>'<option value="'+esc(v.id)+'"'+(v.id===voice?' selected':'')+'>'+esc(v.label)+'</option>').join('')+'</select></label></details>'+
        '<p class="dt-audio-status" id="dt-audio-status" role="status">AI 朗读 · 播放的是本练习句</p></div>'+
        '<div class="dt-assist-controls"><label class="dt-chinese-toggle"><input type="checkbox" id="dt-chinese"'+(state.showChinese?' checked':'')+(busy?' disabled':'')+'> 中文分块提示</label>'+
        '<label class="dt-ghost-toggle"><input type="checkbox" id="dt-ghost-enabled"'+(state.ghostEnabled?' checked':'')+(busy?' disabled':'')+'> 幽灵输入</label>'+
        '<label class="dt-delay-label"'+(!state.ghostEnabled?' hidden':'')+'>出现时机 <select id="dt-ghost-delay" aria-label="幽灵提示等待时间" '+(busy?'disabled':'')+'>'+[[3000,'停顿 3 秒'],[5000,'停顿 5 秒'],[1500,'停顿 1.5 秒'],[0,'仅按 Tab']].map(([value,label])=>'<option value="'+value+'"'+(value===(state.ghostDelay??3000)?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
        '<span class="dt-word-help"><button type="button" data-dt-word-hint '+(busy?'disabled':'')+'>随机提示 '+(state.wordHintCount||2)+' 个词</button><select id="dt-word-hint-count" aria-label="每次提示词数" '+(busy?'disabled':'')+'>'+[1,2,3].map(n=>'<option value="'+n+'"'+(n===(state.wordHintCount||2)?' selected':'')+'>'+n+' 词</option>').join('')+'</select></span>'+
        '<button type="button" id="dt-accept-ghost" hidden>提示下一字母 · Tab</button></div>'+
      '</div>'+
      (state.revealed?'<div class="dt-review-bar"><p class="dt-review-caption">逐词对照 · 点音标可听发音'+(showLinking?' · <span class="dt-legend-mark">‿</span>连读 <span class="dt-legend-mark">⌒</span>叠音 <span class="dt-legend-mark">⌝</span>失爆 <span class="dt-legend-mark">弱</span>弱读（常见规则参考，随语速略有差异）':'')+'</p><label class="dt-linking-toggle"><input type="checkbox" id="dt-show-linking"'+(showLinking?' checked':'')+'> 连读与弱读</label></div><p class="dt-link-detail" id="dt-link-detail" role="status"></p>':'')+
      '<div class="dt-slots" role="group" aria-label="听音逐词填写" lang="en">'+slots+'</div>'+
      (state.showChinese&&!chunks?'<p class="dt-chinese" lang="zh-Hans">'+esc(q.chinese)+'</p>':'')+
      '<p class="dt-assist-note" id="dt-assist-note" role="status"></p>'+
      '<p class="dt-result" role="status">'+(checked?'与音频一致 '+state.feedback.correctCount+' / '+state.feedback.wordCount+' 词；已忽略大小写和标点。'+assistanceLabel(state.feedback):'')+'</p>'+
      '<div class="dt-actions"><button type="button" class="ap-primary" data-dt-check '+(busy?'disabled':'')+'>检查听写</button><button type="button" data-dt-answer '+(busy?'disabled':'')+'>'+(state.revealed?'收起答案':'查看答案')+'</button><button type="button" data-dt-clear '+(busy?'disabled':'')+'>重新填写</button></div>'+
      '<p class="dt-tip" id="dt-input-help">'+inputHelp(state)+'</p>'+
      (state.revealed?'<section class="dt-reference"><span>英文参考</span><p lang="en">'+esc(q.english)+'</p></section>':'')+
      '<div class="dt-footer-details"><details class="dt-source"><summary>练习来源与说明</summary><p>'+esc(selected.source.materialLabel)+' · '+esc(q.source.page)+' · '+esc(q.source.sid)+'</p><p>'+esc(q.learningFocus)+'</p><p>'+esc(q.adaptationReason)+'</p>'+(state.revealed?'<p>'+esc(q.explanation)+'</p>':'')+'</details>'+
      (state.checkHistory?.length?'<details class="dt-check-history"><summary>历次检查（'+state.checkHistory.length+'）</summary>'+[...state.checkHistory].reverse().map(item=>'<p><time>'+esc(new Date(item.checkedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))+'</time> · '+item.correctCount+'/'+item.wordCount+' 词'+esc(assistanceLabel(item))+'</p><p lang="en">'+esc(item.words.join(' '))+'</p>').join('')+'</details>':'')+'</div>';
    setStatus(saveMessage,saveError);syncPlay();refreshHints();syncGhost();
    if(state.revealed)showPhonetics(selected,q,matches);
  }
  function formatPhonetic(value) {
    const text=typeof value==='string'?value.trim().replace(/^[/\[]+|[/\]]+$/g,''):'';
    return text?'/'+text+'/':'';
  }
  function dictionaryPhonetic(word) {
    const key=word.toLowerCase().replace(/’/g,"'");
    if(!/^[a-z]+(?:['-][a-z]+)*$/.test(key))return Promise.resolve({missing:true});
    if(!phoneticCache.has(key)){
      phoneticCache.set(key,request('/api/dictionary?word='+encodeURIComponent(key)).then(data=>({
        ipa:data.word?.toLowerCase().replace(/’/g,"'")===key?formatPhonetic(data.phonetic):'',
        source:data.source||'本地词典'
      })).catch(error=>{
        if(error.status===404)return {missing:true};
        phoneticCache.delete(key);return {unavailable:true};
      }));
    }
    return phoneticCache.get(key);
  }
  function normalizeIpa(ipa) {
    if(!ipa)return '';
    const first=String(ipa).replace(/^[/\[]+|[/\]]+$/g,'').split(/[.,;]/)[0];
    return first.replace(/ә/g,'ə').replace(/[εє]/g,'ɛ').replace(/ɡ/g,'g').replace(/ɚ/g,'ər').replace(/ɝ/g,'ɜr').replace(/ɫ/g,'l').replace(/ɹ/g,'r').replace(/[ˈˌ':ː͡‿~\s()]/g,'').toLowerCase();
  }
  const VOWELS=new Set([...'iɪeɛæaɑɒɔoʊuʌəɜ']);
  const PLOSIVES=new Set(['p','b','t','d','k','g']);
  function firstPhone(norm) {
    if(!norm)return null;
    if(norm.startsWith('tʃ')||norm.startsWith('dʒ'))return {kind:'c',sound:norm.slice(0,2),affricate:true};
    const ch=norm[0];
    return {kind:VOWELS.has(ch)?'v':'c',sound:ch,affricate:false};
  }
  function lastPhone(norm,rawWord) {
    if(!norm)return null;
    const lower=String(rawWord||'').toLowerCase().replace(/’/g,"'");
    if(norm.endsWith('tʃ')||norm.endsWith('dʒ'))return {kind:'c',sound:norm.slice(-2),prevVowel:VOWELS.has(norm[norm.length-3]||'')};
    const ch=norm[norm.length-1];
    if(VOWELS.has(ch)){
      const tail2=norm.slice(-2);
      const rSpelling=/(?:r|re)$/.test(lower);
      let glide='';
      if(['eɪ','ei','aɪ','ai','ɔɪ','ɔi'].includes(tail2)||ch==='i'||ch==='ɪ')glide='j';
      else if(['oʊ','əu','ou','aʊ','au'].includes(tail2)||ch==='u'||ch==='ʊ')glide='w';
      return {kind:'v',sound:ch,glide,rLink:rSpelling};
    }
    return {kind:'c',sound:ch,prevVowel:VOWELS.has(norm[norm.length-2]||'')};
  }
  function weakFormFor(word,nextIsVowel,beforePause) {
    if(beforePause)return null;
    const w=word.toLowerCase().replace(/’/g,"'");
    const map={
      a:{ipa:'ə',note:'不定冠词 a 句中常弱读为 /ə/'},
      an:{ipa:'ən',note:'不定冠词 an 句中常弱读为 /ən/'},
      the:nextIsVowel?{ipa:'ði',prefix:'元前',note:'the 位于元音音素前常读 /ði/，并自然带出轻 /j/ 连向后词'}:{ipa:'ðə',note:'the 位于辅音前常弱读为 /ðə/'},
      to:nextIsVowel?{ipa:'tu',note:'to 位于元音前常读短 /tu/，并轻滑 /w/ 连向后词'}:{ipa:'tə',note:'to 位于辅音前常弱读为 /tə/'},
      of:{ipa:'əv',note:'介词 of 句中常弱读为 /əv/'},
      and:{ipa:'ən',note:'连词 and 句中常弱读为 /ən/ 或 /ənd/'},
      for:{ipa:'fər',note:'介词 for 句中常弱读为 /fər/'},
      from:{ipa:'frəm',note:'介词 from 句中常弱读为 /frəm/'},
      at:{ipa:'ət',note:'介词 at 句中常弱读为 /ət/'},
      as:{ipa:'əz',note:'功能词 as 句中常弱读为 /əz/'},
      than:{ipa:'ðən',note:'连词 than 句中常弱读为 /ðən/'},
      or:{ipa:'ər',note:'连词 or 句中常弱读为 /ər/'},
      but:{ipa:'bət',note:'连词 but 句中常弱读为 /bət/'},
      can:{ipa:'kən',note:'情态词 can 句中非重读时常弱读为 /kən/'},
      must:{ipa:'məst',note:'情态词 must 句中常弱读为 /məst/'},
      would:{ipa:'wəd',note:'情态词 would 句中常弱读为 /wəd/'},
      your:{ipa:'jər',note:'代词 your 句中常弱读为 /jər/'},
      you:{ipa:'jə',note:'代词 you 句中常弱读为 /jə/'},
    };
    return map[w]||null;
  }
  function applyConnectedSpeech(practice,q,matches,resolved) {
    if(selected!==practice||selected.questions[index]!==q||!draft(q).revealed||activeMode!=='dictation')return;
    const norms=matches.map((_,i)=>normalizeIpa(resolved[i]?.ipa||''));
    const weakList=matches.map((match,i)=>{
      const end=match.index+match[0].length,nextStart=matches[i+1]?.index??q.english.length;
      const gap=q.english.slice(end,nextStart);
      const beforePause=i===matches.length-1||/[,.;:!?—–()\[\]"“”]/.test(gap);
      const nextNorm=i+1<matches.length?norms[i+1]:'';
      const nextWord=i+1<matches.length?matches[i+1][0].toLowerCase():'';
      const nextFirst=nextWord==='a'||nextWord==='an'?{kind:'v'}:firstPhone(nextNorm);
      return weakFormFor(match[0],nextFirst?.kind==='v',beforePause);
    });
    const effNorms=norms.map((n,i)=>weakList[i]?weakList[i].ipa:n);
    matches.forEach((match,i)=>{
      const weakEl=dictation.querySelector('[data-weak-slot="'+i+'"]');
      const linkEl=dictation.querySelector('[data-link-slot="'+i+'"]');
      const weak=weakList[i];
      if(weakEl){
        const sameAsDict=weak&&norms[i]&&(norms[i]===weak.ipa||(weak.ipa==='ðə'&&norms[i]==='ðə')||(weak.ipa==='ən'&&norms[i]==='ən'));
        if(showLinking&&weak&&!sameAsDict){
          weakEl.hidden=false;
          weakEl.textContent=(weak.prefix||'弱')+' /'+weak.ipa+'/';
          weakEl.title=weak.note+'（点按查看）';
          weakEl.dataset.explain=match[0]+' · '+weak.note;
        }else{weakEl.hidden=true;weakEl.textContent='';}
      }
      if(!linkEl)return;
      if(!showLinking||i>=matches.length-1||!effNorms[i]||!effNorms[i+1]){linkEl.hidden=true;return;}
      const end=match.index+match[0].length,nextStart=matches[i+1].index;
      const gap=q.english.slice(end,nextStart);
      if(/[,.;:!?—–()\[\]"“”]/.test(gap)){linkEl.hidden=true;return;}
      const w1=match[0],w2=matches[i+1][0];
      const lp=lastPhone(effNorms[i],w1),fp=firstPhone(effNorms[i+1]);
      if(!lp||!fp){linkEl.hidden=true;return;}
      let sym='',type='',explain='';
      if(lp.kind==='c'&&fp.kind==='v'){
        sym='‿';type='cv';
        const flap=lp.sound==='t'&&(lp.prevVowel||effNorms[i].endsWith('rt'));
        explain=w1+' ‿ '+w2+' · 辅元连读：前词尾 /'+lp.sound+'/ 自然滑向后词首元音'+(flap?'（美音语速较快时 /t/ 常轻拍接近 /ɾ/）':'');
      }else if(lp.kind==='v'&&lp.rLink&&fp.kind==='v'){
        sym='‿';type='r';
        explain=w1+' ‿ '+w2+' · r 连读：词尾 r 音自然连向后词元音，丝滑过渡';
      }else if(lp.kind==='v'&&fp.kind==='v'&&lp.glide){
        sym=lp.glide==='j'?'‿ʲ':'‿ʷ';type='vv';
        explain=w1+' '+sym+' '+w2+' · 元元连读：两元音间自然带出轻滑音 /'+lp.glide+'/';
      }else if(lp.kind==='c'&&fp.kind==='c'&&lp.sound===fp.sound){
        sym='⌒';type='gem';
        explain=w1+' ⌒ '+w2+' · 同音叠合：相邻相同辅音 /'+lp.sound+'/ 合并只发一次，稍作停顿';
      }else if(lp.kind==='c'&&fp.kind==='c'&&PLOSIVES.has(lp.sound)&&(PLOSIVES.has(fp.sound)||fp.affricate)&&lp.sound!==fp.sound){
        sym='⌝';type='plosion';
        explain=w1+' ⌝ '+w2+' · 失去爆破：前词尾爆破音 /'+lp.sound+'/ 遇 /'+fp.sound+'/ 时只做口型不完全爆破';
      }
      if(sym){
        linkEl.hidden=false;linkEl.textContent=sym;linkEl.dataset.linkType=type;
        linkEl.title=explain;linkEl.dataset.explain=explain;
        linkEl.setAttribute('aria-label',explain);
      }else{linkEl.hidden=true;linkEl.textContent='';}
    });
  }
  function showPhonetics(practice,q,matches) {
    const resolved=Array(matches.length).fill(null);
    const tasks=[...dictation.querySelectorAll('[data-phonetic-slot]')].map(node=>{
      const i=Number(node.dataset.phoneticSlot),word=matches[i][0];
      const supplied=q.dictationPhonetics?.find(item=>item.index===i&&item.word===word);
      const result=supplied?Promise.resolve({ipa:formatPhonetic(supplied.ipa),source:supplied.source}):dictionaryPhonetic(word);
      return result.then(data=>{
        resolved[i]=data;
        if(!node.isConnected||selected!==practice||selected.questions[index]!==q||!draft(q).revealed||activeMode!=='dictation')return;
        node.textContent=data.ipa||(data.unavailable?'音标暂不可用':'暂无音标');
        node.lang=data.ipa?'en-fonipa':'zh-Hans';
        node.dataset.status=data.ipa?'ready':data.unavailable?'unavailable':'missing';
        node.title=data.ipa?'点击播放发音 · 词典参考音标 · '+data.source:data.unavailable?'点击播放发音 · 音标暂不可用，可收起答案重开重试':'点击播放发音 · 未收录该词形音标，不用原形音标代替';
      });
    });
    Promise.all(tasks).then(()=>applyConnectedSpeech(practice,q,matches,resolved));
  }
  function assistanceKinds(state={}) {
    const kinds=[];
    if((state.hintLetters||[]).some(n=>n>0))kinds.push('字母提示');
    if(state.ghostShown?.length)kinds.push(state.ghostAccepted?.length?'幽灵输入':'看过幽灵字母');
    if(state.wordHints?.length)kinds.push('给词提示');
    if(state.chineseViewed)kinds.push('中文提示');
    if(state.answerViewed)kinds.push('英文答案');
    return kinds;
  }
  function assistanceLabel(feedback) {
    const kinds=assistanceKinds(feedback.assistance);
    return kinds.length?'（用过'+kinds.join('、')+'）':feedback.assisted?'（已查看答案）':'';
  }
  function alignedChunks(q,total) {
    if(!Array.isArray(q.dictationChunks)||!q.dictationChunks.length)return null;
    let end=0;
    for(const chunk of q.dictationChunks){
      if(!chunk||!Number.isInteger(chunk.start)||!Number.isInteger(chunk.end)||chunk.start!==end||chunk.end<=end||chunk.end>total||typeof chunk.chinese!=='string'||!chunk.chinese.trim())return null;
      end=chunk.end;
    }
    return end===total?q.dictationChunks:null;
  }
  function inputHelp(state) {
    return '空格重播本句 · 词末 → 下一词 · 空词格退格回上一词'+(state.ghostEnabled?' · Tab 提示下一字母，再按 Tab 填入':' · Tab 也可换词');
  }
  function refreshHints() {
    if(!selected||!$('dt-assist-note'))return;
    const q=selected.questions[index],state=draft(q),matches=tokenize(q.english);
    activeSlot=Math.min(Math.max(0,activeSlot),matches.length-1);
    dictation.querySelectorAll('[data-slot]').forEach(input=>input.dataset.current=String(Number(input.dataset.slot)===activeSlot));
    const button=dictation.querySelector('[data-dt-word-hint]');
    if(button){button.textContent='随机提示 '+(state.wordHintCount||2)+' 个词';button.disabled=busy||!readWords().some(word=>!word.trim());}
    const kinds=assistanceKinds(state);$('dt-assist-note').textContent=kinds.length?'本次用过'+kinds.join('、')+'，检查时会保留记录。':'';
  }
  function giveWordHints() {
    if(!selected||busy)return;
    const q=selected.questions[index],state=draft(q),matches=tokenize(q.english),values=readWords();
    const order=values.map((_,i)=>(i+activeSlot)%values.length);
    const blanks=values.map((_,i)=>i).filter(i=>!values[i].trim()),chosen=[];
    while(blanks.length&&chosen.length<(state.wordHintCount||2)){
      chosen.push(blanks.splice(Math.floor(Math.random()*blanks.length),1)[0]);
    }
    if(!chosen.length)return;
    for(const i of chosen)values[i]=matches[i][0];
    queue({words:values,wordHints:[...(state.wordHints||[]),...chosen]});
    const next=order.find(i=>!values[i].trim())??activeSlot;
    render();selectWord(next);
  }
  function eraseGhost() {
    ghostCandidate=null;
    dictation?.querySelectorAll('.dt-word-wrap').forEach(wrap=>{
      wrap.classList.remove('has-ghost');wrap.querySelector('.dt-ghost').replaceChildren();
      const input=wrap.querySelector('input');input.style.width=Math.min(24,Math.max(6,input.value.length+1))+'ch';
    });
  }
  function clearGhost() {
    clearTimeout(ghostTimer);ghostTimer=null;ghostSignature='';ghostVisible='';eraseGhost();
    const button=$('dt-accept-ghost');if(button)button.hidden=true;
  }
  function ghostContext() {
    if(!selected||activeMode!=='dictation'||busy||composing||document.hidden)return null;
    const q=selected.questions[index],state=draft(q),input=document.activeElement;
    if(!state.ghostEnabled||!input?.matches?.('#article-dictation [data-slot]'))return null;
    const slot=Number(input.dataset.slot),word=tokenize(q.english)[slot][0],prefix=input.value;
    const fold=value=>value.toLowerCase().replace(/’/g,"'");
    if(!prefix||prefix.length>=word.length||!fold(word).startsWith(fold(prefix))||input.selectionStart!==prefix.length||input.selectionEnd!==prefix.length)return null;
    const key=keyFor(selected.id,q.id),delay=state.ghostDelay??3000;
    return {input,key,slot,word,prefix,delay,signature:JSON.stringify([key,slot,prefix,delay])};
  }
  function syncGhost(force=false) {
    const context=ghostContext();
    if(!context){clearGhost();return false;}
    if(context.signature!==ghostSignature){
      clearTimeout(ghostTimer);ghostTimer=null;ghostVisible='';ghostSignature=context.signature;
    }
    eraseGhost();
    const button=$('dt-accept-ghost');button.hidden=false;
    button.textContent='提示下一字母 · Tab';
    if(force){clearTimeout(ghostTimer);ghostTimer=null;ghostVisible=context.signature;}
    if(ghostVisible!==context.signature){
      if(!ghostTimer&&context.delay>0){
        const signature=context.signature;
        ghostTimer=setTimeout(()=>{
          ghostTimer=null;
          if(ghostContext()?.signature===signature)syncGhost(true);
        },context.delay);
      }
      return false;
    }
    const {input,prefix,word,slot}=context,wrap=input.closest('.dt-word-wrap'),ghost=wrap.querySelector('.dt-ghost');
    const spacer=document.createElement('span');spacer.className='dt-ghost-prefix';spacer.textContent=prefix;
    const suffix=document.createElement('span');suffix.className='dt-ghost-suffix';suffix.textContent=word[prefix.length];
    ghost.append(spacer,suffix);wrap.classList.add('has-ghost');input.style.width=Math.min(24,Math.max(6,prefix.length+2))+'ch';
    ghost.scrollLeft=input.scrollLeft;ghostCandidate=context;button.textContent='填入该字母 · Tab';
    const state=draft(selected.questions[index]);
    if(!(state.ghostShown||[]).includes(slot))queue({ghostShown:[...(state.ghostShown||[]),slot]});
    refreshHints();return true;
  }
  function acceptGhost() {
    const current=ghostContext(),candidate=ghostCandidate;
    if(!current||!candidate||current.signature!==candidate.signature)return false;
    const q=selected.questions[index],state=draft(q),values=readWords();
    values[candidate.slot]=candidate.prefix+candidate.word[candidate.prefix.length];
    queue({words:values,ghostAccepted:[...(state.ghostAccepted||[]),candidate.slot]});
    const input=candidate.input;input.value=values[candidate.slot];invalidateResult();clearGhost();
    if(input.value.length===candidate.word.length&&candidate.slot+1<values.length)selectWord(candidate.slot+1);
    else {input.focus();input.setSelectionRange(input.value.length,input.value.length);syncGhost();}
    refreshHints();return true;
  }
  function ghostAction() {
    return acceptGhost()||syncGhost(true);
  }
  function selectWord(i,end=false) {
    const input=dictation.querySelector('[data-slot="'+i+'"]');if(!input)return;
    input.focus();if(end)input.setSelectionRange(input.value.length,input.value.length);else input.select();
    syncGhost();
  }
  function readWords(){return [...dictation.querySelectorAll('[data-slot]')].map(input=>input.value);}
  function invalidateResult(){dictation.querySelectorAll('[data-result]').forEach(el=>el.dataset.result='');const result=dictation.querySelector('.dt-result');if(result)result.textContent='';}
  async function check() {
    if(busy||!selected)return;
    busy=true;const practice=selected,q=selected.questions[index];render();
    try {
      await flush();
      const result=await request('/api/dictation/check',{practiceId:practice.id,questionId:q.id,revision:practice.state[q.id]?.revision||0});
      practice.state[q.id]=result.state;
      if(practice===selected&&q===selected.questions[index])render();
      setStatus('检查已保存');
    } catch(error){if(error.status===409)blocked.add(keyFor(practice.id,q.id));setStatus(error.message,true);}
    finally{busy=false;dictation.querySelectorAll('[data-slot],.dt-actions button,#dt-chinese,#dt-ghost-enabled,#dt-ghost-delay,#dt-word-hint-count,[data-dt-word-hint]').forEach(node=>node.disabled=false);refreshHints();}
  }
  async function loadMode(mode) {
    if(mode==='backtranslation') {
      await window.Backtranslation.setScope(session.id,scopeHistory);return;
    }
    const token=++epoch;
    try {
      const data=await request('/api/backtranslation/sets');
      if(token!==epoch||activeMode!==mode)return;
      const sets=data.sets.filter(item=>item.articleId===session.id&&(item.modes||[]).includes('dictation'));
      const select=$('dt-set');select.replaceChildren();
      for(const item of sets)select.add(new Option(item.title,item.id));
      select.hidden=sets.length<2;
      if(!sets.length){selected=null;dictation.querySelector('.dt-content').innerHTML='<div class="ap-empty"><h2>本文还没有听写练习</h2><p>想练的时候再准备。点击「准备练习」，由 AI 根据本文和你的水平选句改写。</p></div>';return;}
      const id=sets.some(item=>item.id===selected?.id)?selected.id:sets[0].id;select.value=id;
      await openSet(id);
    } catch(error){setStatus(error.message,true);}
  }
  function onMode({detail:{mode,previous}}) {
    if(!root)return;
    const entering=Boolean(names[mode]),leaving=Boolean(names[previous]);
    activeMode=mode;stopAudio();clearGhost();
    rememberContext();
    if(entering&&!leaving)readingPosition={page:scrollY,reader:document.querySelector('.reader')?.scrollTop||0};
    root.hidden=!entering;$('backtranslation').hidden=mode!=='backtranslation';dictation.hidden=mode!=='dictation';
    if(entering){
      window.ReadingVisuals?.close?.();
      $('ap-title').textContent=names[mode];$('ap-history').hidden=mode!=='backtranslation';
      $('ap-history').textContent=scopeHistory?'返回本文练习':'全部练习记录';
      loadMode(mode).catch(error=>setStatus(error.message,true));
    } else if(leaving&&readingPosition){
      const saved=readingPosition;requestAnimationFrame(()=>{document.querySelector('.reader').scrollTop=saved.reader;scrollTo(0,saved.page);});
    }
    if(previous==='dictation')flush().catch(()=>{});
    if(previous==='backtranslation')window.Backtranslation.flush().catch(()=>{});
    window.readingListening?.syncToolbarHeight();
  }
  function requestDialog() {
    const dialog=$('ap-request-dialog');
    dialog.querySelector('[name="prepare-backtranslation"]').checked=activeMode==='backtranslation';
    dialog.querySelector('[name="prepare-dictation"]').checked=activeMode==='dictation';
    updateRequest();dialog.showModal();
  }
  function updateRequest() {
    const dialog=$('ap-request-dialog'),modes=['backtranslation','dictation'].filter(mode=>dialog.querySelector('[name="prepare-'+mode+'"]').checked);
    $('ap-copy-request').disabled=!modes.length;
    $('ap-request-text').value=modes.length?'请为当前文章「'+session.title+'」（articleId: '+session.id+'）准备'+modes.map(mode=>names[mode]).join('和')+'练习，每种先选 3 句。请先读项目 Skills 的文章练习流程、最新学习档案与记录，保留本文含义，根据我的水平选句或适度改写，标明出处和改写原因，导入现有网站，保留旧作答。只准备这次选择的模式。':'';
    $('ap-request-message').textContent='复制后发给 AI，准备完成后回到这里点「刷新练习」。';
  }
  function mount(data) {
    if(root||!window.readingListening)return;
    session=data;
    root=document.createElement('section');root.id='article-practice';root.className='article-practice';root.hidden=true;
    root.setAttribute('aria-label','本文语言练习');
    root.innerHTML='<div class="ap-heading"><div><div class="eyebrow">ARTICLE PRACTICE</div><h1 id="ap-title">回译</h1><p class="ap-article-title">'+esc(session.title)+'</p></div><div class="ap-tools"><button type="button" id="ap-history">全部练习记录</button><button type="button" id="ap-refresh">刷新练习</button><button type="button" id="ap-prepare">准备练习</button></div></div><div id="ap-translation"></div><section id="article-dictation" hidden><div class="dt-save-line"><select id="dt-set" aria-label="本文听写题组" hidden></select><span id="dt-save" role="status" aria-live="polite"></span><button type="button" id="dt-retry" hidden>重试保存</button><button type="button" id="dt-recover" hidden>处理草稿冲突</button></div><div class="dt-content"></div></section>';
    document.querySelector('main.layout').append(root);
    $('ap-translation').append($('backtranslation'));
    dictation=$('article-dictation');audio=new Audio();audio.preload='none';wordAudio=new Audio();wordAudio.preload='none';
    audio.addEventListener('play',syncPlay);audio.addEventListener('pause',syncPlay);audio.addEventListener('ended',syncPlay);
    audio.addEventListener('error',()=>{if(activeMode==='dictation')$('dt-audio-status').textContent='配音播放失败，请点击从头重播重试。';});
    const dialog=document.createElement('dialog');dialog.id='ap-request-dialog';dialog.className='ap-dialog';
    dialog.innerHTML='<form method="dialog"><button class="ap-dialog-close" aria-label="关闭">×</button></form><h2>为本文准备练习？</h2><p>回译和听写都由你选择，不会随文章自动生成。</p><div class="ap-request-options"><label><input type="checkbox" name="prepare-backtranslation"> 回译</label><label><input type="checkbox" name="prepare-dictation"> 听写</label></div><textarea id="ap-request-text" aria-label="发给 AI 的练习请求" readonly></textarea><p id="ap-request-message" role="status"></p><button type="button" class="ap-primary" id="ap-copy-request">复制请求</button>';
    document.body.append(dialog);
    dialog.addEventListener('change',updateRequest);
    $('ap-copy-request').addEventListener('click',async()=>{
      try {await navigator.clipboard.writeText($('ap-request-text').value);$('ap-request-message').textContent='已复制，发给 AI 即可。';}
      catch{$('ap-request-text').focus();$('ap-request-text').select();$('ap-request-message').textContent='请复制已选中的请求，再发给 AI。';}
    });
    $('ap-prepare').onclick=requestDialog;
    $('ap-refresh').onclick=async()=>{try{if(activeMode==='backtranslation')await window.Backtranslation.refresh();else await loadMode(activeMode);}catch(error){setStatus(error.message,true);}};
    $('ap-history').onclick=async()=>{scopeHistory=!scopeHistory;rememberContext();$('ap-history').textContent=scopeHistory?'返回本文练习':'全部练习记录';try{await window.Backtranslation.setScope(session.id,scopeHistory);if(scopeHistory)$('bt-sidebar-details').open=true;}catch(error){setStatus(error.message,true);}};
    $('dt-retry').onclick=()=>flush().catch(()=>{});
    $('dt-recover').onclick=()=>{
      const recovery=document.createElement('dialog');recovery.className='ap-dialog';
      const current=[...pending].filter(([key])=>blocked.has(key));
      recovery.innerHTML='<h2>本机草稿已保留</h2><p>其他页面更新过同一题。先复制需要保留的内容，再重新读取服务端记录。</p><textarea aria-label="冲突草稿" readonly>'+esc(current.map(([,item])=>item.practiceId+' / '+item.questionId+'\n'+(item.patch.words||[]).join(' ')).join('\n\n'))+'</textarea><button type="button" data-reload>保留副本并重新读取</button><button type="button" data-close>稍后处理</button>';
      document.body.append(recovery);recovery.showModal();recovery.querySelector('[data-close]').onclick=()=>{recovery.close();recovery.remove();};
      recovery.querySelector('[data-reload]').onclick=async()=>{try{localStorage.setItem(storageKey+'.recovery',JSON.stringify(current));for(const [key] of current){pending.delete(key);blocked.delete(key);}persistPending();recovery.close();recovery.remove();if(selected)await openSet(selected.id);setStatus('已重新读取；本机副本保留在此设备。');}catch(error){setStatus(error.message,true);}};
    };
    $('dt-set').onchange=event=>openSet(event.target.value);
    dictation.addEventListener('focusin',event=>{
      const slot=event.target.closest('[data-slot]');if(!slot)return;
      activeSlot=Number(slot.dataset.slot);refreshHints();syncGhost();
    });
    dictation.addEventListener('focusout',()=>{setTimeout(()=>{if(document.activeElement!==$('dt-accept-ghost'))syncGhost();},0);});
    dictation.addEventListener('compositionstart',()=>{composing=true;syncGhost();});
    dictation.addEventListener('compositionend',()=>{composing=false;syncGhost();});
    dictation.addEventListener('keyup',event=>{if(event.target.matches('[data-slot]'))syncGhost();});
    dictation.addEventListener('pointerdown',event=>{if(event.target.closest('#dt-accept-ghost'))event.preventDefault();});
    document.addEventListener('selectionchange',()=>{if(activeMode==='dictation'&&document.activeElement?.matches('#article-dictation [data-slot]'))syncGhost();});
    dictation.addEventListener('input',event=>{
      const slot=event.target.closest('[data-slot]');if(!slot)return;
      const values=readWords(),i=Number(slot.dataset.slot);
      if(/\s/.test(slot.value)&&!event.isComposing){
        const chunks=slot.value.trim().split(/\s+/);let target=i;
        for(const word of chunks){if(target>=values.length)break;values[target++]=word;}
        queue({words:values});render();selectWord(Math.min(target,values.length-1));
      }else {slot.style.width=Math.min(24,Math.max(6,slot.value.length+1))+'ch';queue({words:values});invalidateResult();syncGhost();}
      refreshHints();
    });
    dictation.addEventListener('keydown',event=>{
      const slot=event.target.closest('[data-slot]');if(!slot||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return;
      const i=Number(slot.dataset.slot);
      if(event.key==='Tab'&&!event.shiftKey&&ghostContext()){event.preventDefault();if(!event.repeat)ghostAction();return;}
      if(event.key==='Backspace'&&!slot.value&&i>0){event.preventDefault();selectWord(i-1,true);}
      if(event.key==='ArrowLeft'&&slot.selectionStart===0&&!event.shiftKey){event.preventDefault();selectWord(i-1,true);}
      if(event.key==='ArrowRight'&&slot.selectionStart===slot.value.length&&!event.shiftKey){event.preventDefault();selectWord(i+1);}
    });
    dictation.addEventListener('change',event=>{
      if(event.target.id==='dt-chinese'){queue({showChinese:event.target.checked});render();}
      if(event.target.id==='dt-show-linking'){showLinking=event.target.checked;try{localStorage.setItem(linkingKey,String(showLinking));}catch{}render();}
      if(event.target.id==='dt-ghost-enabled'){
        queue({ghostEnabled:event.target.checked});
        dictation.querySelector('.dt-delay-label').hidden=!event.target.checked;
        $('dt-input-help').textContent=inputHelp(draft(selected.questions[index]));
        const input=dictation.querySelector('[data-slot="'+activeSlot+'"]');
        input?.focus();if(input)input.setSelectionRange(input.value.length,input.value.length);syncGhost();
      }
      if(event.target.id==='dt-ghost-delay'){
        queue({ghostDelay:Number(event.target.value)});clearGhost();
        const input=dictation.querySelector('[data-slot="'+activeSlot+'"]');
        input?.focus();if(input)input.setSelectionRange(input.value.length,input.value.length);syncGhost();
      }
      if(event.target.id==='dt-word-hint-count'){queue({wordHintCount:Number(event.target.value)});refreshHints();}
      if(event.target.id==='dt-loop')audio.loop=event.target.checked;
      if(['dt-speed','dt-voice'].includes(event.target.id)){
        const player=window.readingListening,key=event.target.id==='dt-speed'?'speed':'voice';
        if(key==='voice'){stopAudio();audioURL='';}
        player.state[key]=key==='speed'?Number(event.target.value):event.target.value;
        player.syncSettings();player.persist();audio.playbackRate=Number(player.state.speed)||1;
      }
    });
    dictation.addEventListener('click',event=>{
      if(event.target.closest('#dt-play'))play();
      if(event.target.closest('[data-dt-restart]'))restartAudio();
      if(event.target.closest('[data-dt-check]'))check();
      if(event.target.closest('[data-dt-answer]')){queue({revealed:!draft(selected.questions[index]).revealed});render();}
      if(event.target.closest('[data-dt-clear]')){queue({resetAttempt:true});activeSlot=0;render();selectWord(0);}
      if(event.target.closest('[data-dt-word-hint]'))giveWordHints();
      if(event.target.closest('#dt-accept-ghost'))ghostAction();
      const phoneticBtn=event.target.closest('[data-phonetic-slot]');
      if(phoneticBtn){speakPhoneticWord(phoneticBtn);return;}
      const linkCue=event.target.closest('[data-link-slot],[data-weak-slot]');
      if(linkCue&&linkCue.dataset.explain){const detail=$('dt-link-detail');if(detail)detail.textContent=linkCue.dataset.explain;return;}
      const button=event.target.closest('[data-dt-question]');
      if(button&&!busy){stopAudio();index=Number(button.dataset.dtQuestion);activeSlot=0;composing=false;render();}
    });
    request('/api/voices').then(data=>{
      voices=data.voices||[];
      const select=$('dt-voice');
      if(select){const current=window.readingListening.state.voice;select.replaceChildren(...voices.map(voice=>new Option(voice.label,voice.id)));select.value=current;}
    }).catch(()=>{});
    if(window.articlePracticeLegacyRequested)openLegacy();
    else if(document.body.dataset.studyView==='reading'){
      try{const saved=JSON.parse(sessionStorage.getItem('article-practice.context.'+session.id)||'null');if(names[saved?.mode]){scopeHistory=!!saved.history;window.readingListening.setMode(saved.mode);}}catch{}
    }
  }
  function openLegacy() {
    if(!root)return;
    scopeHistory=true;window.articlePracticeLegacyRequested=false;
    if(location.hash==='#backtranslation')history.replaceState(null,'','#reading');
    if(window.readingListening.mode==='backtranslation')loadMode('backtranslation').catch(()=>{});
    else window.readingListening.setMode('backtranslation');
  }
  window.ArticlePractice={openLegacy,flush,prepareSwitch:async()=>{stopAudio();clearGhost();await flush();await window.Backtranslation?.flush();}};
  window.addEventListener('reading-session-ready',event=>mount(event.detail));
  window.addEventListener('reader-mode-change',onMode);
  document.addEventListener('keydown',replayOnSpace);
  window.addEventListener('study-view-change',event=>{if(event.detail.view!=='reading'){stopAudio();clearGhost();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearGhost();});
  window.addEventListener('pagehide',()=>{stopAudio();clearGhost();persistPending();flush().catch(()=>{});window.Backtranslation?.flush().catch(()=>{});});
  if(window.readingSessionForFeedback)mount(window.readingSessionForFeedback);
})();
