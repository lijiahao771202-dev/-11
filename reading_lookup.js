/* Word lookup shared by the passage and its bilingual analysis. */
(() => {
  'use strict';

  const voice=()=>window.readingListening?.state.voice || 'en-US-JennyNeural';
  const cardIcon='<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 12h6m-3-3v6"/>';
  const checkIcon='<path d="m5 12 4 4L19 6"/>';
  const pendingCards=new Map();
  const cardKey=({sessionId,word})=>`${sessionId}:${word.toLowerCase().replaceAll('’',"'")}`;
  const pendingCard=payload=>pendingCards.get(cardKey(payload));

  function saveCard(payload) {
    const key=cardKey(payload);
    if(pendingCards.has(key))return pendingCards.get(key);
    const task=(async()=>{
      let response;
      try {
        response=await fetch('/api/anki/add',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,voice:voice()})
        });
      } catch {throw Error('无法连接阅读网站，请检查网络后重试。');}
      const data=await response.json().catch(()=>null);
      if(!response.ok || !['added','duplicate'].includes(data?.status)) {
        throw Error(data?.error || '无法加入 Anki，请确认电脑上的 Anki 已打开后重试。');
      }
      return data;
    })().finally(()=>pendingCards.delete(key));
    pendingCards.set(key,task);
    return task;
  }

  function mount(passage,sessionId) {
    const popup=document.createElement('div');
    popup.id='lookup-popover'; popup.className='lookup-popover'; popup.hidden=true;
    popup.setAttribute('role','dialog'); popup.setAttribute('aria-label','单词释义');
    popup.innerHTML='<div class="lookup-header"><div><strong class="lookup-term"></strong><span class="lookup-phonetic"></span></div><div class="lookup-head-actions"><button type="button" class="lookup-speak" aria-label="重听单词发音" title="重听单词发音"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12"/></svg></button><button type="button" id="lookup-close" class="lookup-close" aria-label="关闭查词">&#215;</button></div></div><div class="lookup-body" role="status" aria-live="polite"><div class="lookup-meaning"></div><div class="lookup-lemma" hidden></div></div><div class="lookup-source">词典：ECDICT <span class="lookup-speech-status" aria-live="polite"></span></div>';
    const addCard=document.createElement('button');
    addCard.type='button';addCard.className='lookup-anki';addCard.hidden=true;
    addCard.innerHTML=`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cardIcon}</svg>`;
    const cardSymbol=addCard.querySelector('svg');
    popup.querySelector('#lookup-close').before(addCard);
    const cardStatus=document.createElement('span');
    cardStatus.className='lookup-anki-status';cardStatus.setAttribute('role','status');
    popup.querySelector('.lookup-source').append(cardStatus);
    document.body.append(popup);
    const term=popup.querySelector('.lookup-term'),phonetic=popup.querySelector('.lookup-phonetic');
    const meaning=popup.querySelector('.lookup-meaning'),lemma=popup.querySelector('.lookup-lemma');
    let request=0,anchor=null,speechRequest=0,card=null;
    const speechAudio=new Audio();speechAudio.preload='none';

    function close(restoreFocus=false) {
      const word=anchor;
      request++; anchor=null; card=null; popup.hidden=true;
      if(restoreFocus)word?.focus({preventScroll:true});
    }
    window.ReadingLookup.close=close;
    function stop() {speechRequest++;speechAudio.pause();}
    window.ReadingLookup.stop=stop;
    function playSpeech(url,status,waiting,failure) {
      const current=++speechRequest;speechAudio.pause();status.textContent=waiting;
      speechAudio.onplaying=()=>{if(current===speechRequest)status.textContent='';};
      speechAudio.onerror=()=>{if(current===speechRequest)status.textContent=failure;};
      speechAudio.src=url;
      try {
        const playing=speechAudio.play();
        playing?.catch(()=>{if(current===speechRequest)status.textContent=failure;});
      } catch {if(current===speechRequest)status.textContent=failure;}
    }
    function speak(text) {
      const status=popup.querySelector('.lookup-speech-status');
      const url=`/api/pronunciation?word=${encodeURIComponent(text)}&voice=${encodeURIComponent(voice())}`;
      playSpeech(url,status,' · 正在准备发音…',' · 发音暂不可用，请点击重试');
    }
    window.ReadingLookup.previewVoice=()=>{
      const status=document.getElementById('voice-status');
      playSpeech(`/api/voice-preview?voice=${encodeURIComponent(voice())}`,status,'正在准备试听','试听暂不可用，请重试');
    };
    function position() {
      if(!anchor || popup.hidden) return;
      const rect=anchor.getBoundingClientRect(),reader=anchor.closest('.reader'),margin=8;
      if(rect.bottom<0 || rect.top>innerHeight || rect.right<0 || rect.left>innerWidth) {close();return;}
      if(reader && getComputedStyle(reader).overflowY!=='visible') {
        const clip=reader.getBoundingClientRect();
        if(rect.bottom<clip.top || rect.top>clip.bottom){close();return;}
      }
      const box=popup.getBoundingClientRect();
      const left=Math.max(margin,Math.min(rect.left,innerWidth-box.width-margin));
      const below=rect.bottom+margin,above=rect.top-box.height-margin;
      const top=Math.max(margin,Math.min(below+box.height<=innerHeight-margin?below:above,innerHeight-box.height-margin));
      popup.style.left=`${left}px`; popup.style.top=`${top}px`;
    }
    function lookupText(word) {
      const parts=[word.dataset.word];
      for(const direction of ['previousSibling','nextSibling']) {
        let current=word;
        while(current[direction]?.nodeType===Node.TEXT_NODE && current[direction].textContent==='-') {
          const next=current[direction][direction];
          if(next?.classList?.contains('cloze-gap')) return word.dataset.word;
          if(!next?.classList?.contains('lookup-word')) break;
          if(direction==='previousSibling') parts.unshift(next.dataset.word); else parts.push(next.dataset.word);
          current=next;
        }
      }
      return parts.join('-');
    }
    function setCardState(state='',detail='',audioPending=false) {
      addCard.dataset.state=state;
      const done=state==='added'||state==='duplicate';
      const label={saving:'正在加入 Anki',added:'已加入 Anki',duplicate:'已在 Anki 中'}[state] || '加入 Anki';
      addCard.setAttribute('aria-disabled',String(done||state==='saving'));
      addCard.setAttribute('aria-label',label);
      addCard.title=detail && done?`${label} · ${detail}`:label;
      cardSymbol.innerHTML=done?checkIcon:cardIcon;
      cardStatus.dataset.state=state;
      cardStatus.textContent=state==='error'?` · ${detail}`:done?` · ${label}${audioPending?'，发音待补':''}`:'';
      position();
    }
    async function watchCard(task,current) {
      setCardState('saving');
      try {
        const data=await task;
        if(current!==request) return;
        const deck=typeof data.deck==='string' ? `牌组：${data.deck.replaceAll('::',' › ')}` : '';
        setCardState(data.status,deck,data.status==='added' && data.audioAdded===false);
      } catch(error) {
        if(current===request)setCardState('error',error.message || '无法加入 Anki，请重试。');
      }
    }
    addCard.addEventListener('click',()=>{
      if(!card || popup.hidden || addCard.getAttribute('aria-disabled')!=='false' || window.readingListening?.mode==='listening')return;
      watchCard(saveCard(card),request);
    });
    async function show(word) {
      window.readingListening?.stopReadingSpeak?.();
      const current=++request,query=lookupText(word); anchor=word;
      term.textContent=query; phonetic.textContent=''; meaning.textContent='正在查询…';
      lemma.textContent=''; lemma.hidden=true;
      const sentence=word.closest('.sentence[id]');
      card=sessionId && sentence ? {sessionId,word:query,sid:sentence.id} : null;
      addCard.hidden=!card;popup.hidden=false;
      const pending=card && pendingCard(card);
      if(card && pending)watchCard(pending,current);else setCardState();
      speak(query);
      try {
        const response=await fetch(`/api/dictionary?word=${encodeURIComponent(query)}`);
        const data=await response.json();
        if(current!==request) return;
        if(!response.ok) throw Error(data.error || '查词暂不可用，请稍后重试');
        if(sessionId) {
          fetch('/api/reading-signal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,type:'lookup',word:query})}).catch(()=>{});
        }
        phonetic.textContent=data.phonetic ? `/${data.phonetic.replace(/^\/|\/$/g,'')}/` : '';
        meaning.textContent=data.translation || '暂无中文释义';
        if(data.lemma?.word) {
          lemma.textContent=`原形 ${data.lemma.word}${data.lemma.translation ? `\n${data.lemma.translation}` : ''}`;
          lemma.hidden=false;
        }
      } catch(error) {
        if(current!==request) return;
        meaning.textContent=error.message || '查词暂不可用，请稍后重试';
      }
      position();
    }
    function activate(event) {
      const word=event.target.closest('.lookup-word');
      if(window.readingListening?.mode==='listening')return;
      if(window.readingListening?.shouldSeekOnWordClick?.(word))return;
      if(!word || !passage.contains(word) || word.querySelector('input,.cloze-gap') || window.getSelection()?.toString().trim()) return;
      if(event.type==='keydown') {
        if(!['Enter',' '].includes(event.key)) return;
        event.preventDefault();
      }
      show(word);
      if(event.type==='keydown') {
        (addCard.hidden ? popup.querySelector('.lookup-speak') : addCard).focus({preventScroll:true});
      }
    }
    passage.addEventListener('click',activate);
    passage.addEventListener('keydown',activate);
    popup.querySelector('.lookup-speak').addEventListener('click',()=>speak(term.textContent));
    popup.querySelector('#lookup-close').addEventListener('click',()=>close(true));
    document.addEventListener('click',event=>{
      // The click may replace the icon path before it bubbles to the document.
      if(!event.composedPath().includes(popup) && !event.target.closest('.lookup-word')) close();
    });
    document.addEventListener('keydown',event=>{if(event.key==='Escape')close(popup.contains(document.activeElement));});
    document.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
  }

  window.ReadingLookup={mount,saveCard,pendingCard};
})();
