/* One shared player: paragraph narration, timed text, and optional listening practice. */
(() => {
  'use strict';
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const time = value => { value = Math.max(0, Math.floor(value || 0)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`; };
  const tokens = text => [...text.matchAll(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g)].map(m => ({text:m[0], start:m.index, end:m.index+m[0].length}));
  const normalize = text => (text || '').normalize('NFKC').toLowerCase().replace(/’/g,"'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];
  const plain = value => { const node = document.createElement('span'); node.innerHTML = value; return node.textContent; };
  const clozeKinds=['random','focus','phrase'],clozeScopes=['paragraph','sentence'];
  const markColors={important:'重点',difficult:'难句',question:'疑问',green:'绿色',teal:'青色',purple:'紫色',orange:'橙色',pink:'粉色'};
  const markClasses=Object.keys(markColors).map(color=>`mark-${color}`);
  const inkSyncInterval=1500;
  const functionWords=new Set(`a an the this that these those i you he she it we they me him her us them my your his its our their
    mine yours hers ours theirs myself yourself himself herself itself ourselves themselves who whom whose which what when where why how
    am is are was were be being been do does did done have has had having can could will would may might must shall should
    in on at by for from of to over under up down into out off with without through as and or but nor if than so then yet
    some any each every all no not none other one both either neither more most much many such there here also even very too just only`.split(/\s+/));
  const contentWord=word=>/^[a-z]{2}/.test(word) && !functionWords.has(word) && !/(?:n't|'[msd]|'re|'ve|'ll)$/.test(word);
  const commonPhrases=/^(?:all (?:of )?the time|at a time|day in and day out|(?:end|ends|ended|ending) up|(?:make|makes|made|making) sense|wouldn't it|(?:get|gets|got|getting) off track|interested in|happen(?:s|ed)? to|more than a little|(?:packed|charged|filled) with|(?:take|takes|took|taking) place|in place|(?:grow|grows|grew|grown) out of|(?:stick|sticks|stuck|sticking) to|(?:go|goes|went) hand in hand|in spite of|in terms of|even though|at least|as well as)$/;
  const clozeAnchor=token=>token.closest('.lookup-word') || token;

  function clozeHints(analysis) {
    const hints=new Map();
    const add=(text,priority)=>{
      if(typeof text!=='string')return;
      const words=normalize(text),key=words.join(' ');
      if(words.length && words.length<=6)hints.set(key,Math.max(priority,hints.get(key)||0));
    };
    for(const point of Array.isArray(analysis?.grammar)?analysis.grammar:[]) {
      if(!point)continue;
      add(point.focus,3);
      // Older articles describe a phrase in prose rather than storing a separate focus field.
      const fragments=`${point.label||''}；${point.body||''}`.matchAll(/[a-z0-9]+(?:['’][a-z0-9]+)*(?:[ \t-]+[a-z0-9]+(?:['’][a-z0-9]+)*)*/gi);
      for(const match of fragments)add(match[0],1);
    }
    for(const step of Array.isArray(analysis?.readingSteps)?analysis.readingSteps:[])add(step?.en,1);
    return hints;
  }
  const defaultVoice='en-US-JennyNeural';
  const defaults = () => ({version:1, updatedAt:0, voice:defaultVoice, speed:1, highlight:'word', autoScroll:false, pencilColor:'important', inkColor:'ink', inkWidth:2.5, penColor:'ink', penWidth:2.5, markerColor:'important', markerWidth:4, textColor:'ink', textWidth:1.5, inkVisible:true, inkSnap:true,
    flow:'paragraph', gap:3, favorites:[], positions:{}, positionWords:{}, positionVoices:{}, cloze:{}, activeParagraph:''});

  function icon(name) {
    const paths={play:'<path d="m9 5 11 7-11 7Z"/>',pause:'<path d="M8 5v14M16 5v14"/>',
      headphones:'<path d="M4 14v-3a8 8 0 0 1 16 0v3M4 12H3v8h4v-8Zm16 0h1v8h-4v-8Z"/>',
      sliders:'<path d="M4 7h5m4 0h7M4 17h9m4 0h3M9 4v6m4 4v6"/>',
      cloze:'<path d="M7 5H4v14h3M17 5h3v14h-3M9 16h6"/>',
      more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
      pencil:'<path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4.8 15.2 4 20Z"/>',
      eraser:'<path d="m20 20-8.5.01L4 12.5a2 2 0 0 1 0-2.8l5.7-5.7a2 2 0 0 1 2.8 0L20 11.5a2 2 0 0 1 0 2.8l-5.7 5.7M7 8l9 9"/>',
      undo:'<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2"/>',
      redo:'<path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h2"/>',
      lasso:'<path d="M8 18c-4-1-5-4-4-7 1-4 4-6 8-6 4 0 8 2 8 6 0 3-2 5-6 6-3 1-7 1-7 3 0 1 2 2 4 1"/>',
      marker:'<path d="m15 4 5 5-9 9-5 1 1-5 8-10ZM4 21h16"/>',
      text:'<path d="M5 19 12 5l7 14M7.5 14h9"/>',
      volume:'<path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12"/>',
      previous:'<path d="m14 6-6 6 6 6M5 6v12"/>',next:'<path d="m10 6 6 6-6 6M19 6v12"/>',
      note:'<path d="M5 4h14v12h-6l-5 4v-4H5zM8.5 8h7m-7 4h5"/>',
      anki:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 12h6m-3-3v6"/>',
      check:'<path d="m5 12 4 4L19 6"/>',
      trash:'<path d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/>',
      move:'<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
      panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
      immersive:'<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
      bookmark:'<path d="M6 4h12v17l-6-4-6 4Z"/>',eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'};
    return `<svg class="ui-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.play}</svg>`;
  }

  class ListeningStudio {
    constructor(session) {
      this.session=session; this.paragraphs=new Map(session.paragraphs.map(p=>[p.label,p]));
      this.originalRecording=!!session.originalAudio;
      this.originalVideo=this.originalRecording && session.originalAudio.mediaType==='video';
      this.sourcePage=this.originalVideo;
      this.cache=new Map(); this.audio=new Audio(); this.audio.preload='metadata';
      this.audio.id='reading-audio'; this.audio.hidden=true; document.body.append(this.audio);
      this.key=`english-listening:${session.id}`; this.state=defaults();
      try { Object.assign(this.state,JSON.parse(localStorage.getItem(this.key)||'{}')); } catch {}
      this.panels=new Map(); this.active=''; this.track=null; this.request=0; this.timer=null;
      this.segmentEnd=null; this.ab=null; this.unit=0; this.nextStart=null; this.lastSaved=0; this.touched=false;
      this.boundaryTimer=null;
      this.punctuationUnits=[];this.punctuationUnit=0;
      this.saveQueue=Promise.resolve(); this.lastWord=null; this.lastSid=null;
      this.readingSpeakSid=''; this.readingSpeakLoadingSid=''; this.readingSpeakToken=0;
      this.marks=[];this.mode='reading';this.modeClozes=[];this.modeBlinds=[];this.pencilMode=false;this.markQueue=Promise.resolve();
      this.inkStrokes=[];this.inkLoaded=false;this.inkTool='pen';this.lastDrawTool='pen';this.shiftPencil=null;this.shiftReleasePending=false;this.cmdEraser=null;this.cmdReleasePending=false;this.inkPending=[];this.inkQueue=Promise.resolve();this.inkUndo=[];this.inkRedo=[];
      this.inkEpoch=0;this.inkTag='';this.inkSyncError=false;
      this.state.cloze ||= {}; this.state.positionWords ||= {}; this.state.positionVoices ||= {};
      this.setup(); this.syncSettings(); this.restoreState(); this.loadVoices();
      if(this.originalRecording) {
        this.setMode('listening');
        for(const [label] of this.paragraphs)this.setBlind(label,true);
      }
      this.markQueue=this.loadMarks();
      this.inkQueue=this.loadInk();
      this.wireInkSync();
    }

    setup() {
      this.setupToolbar();
      this.setupPersonalNotes();
      this.setupClozePeek();
      for(const p of this.paragraphs.values()) {
        const node=document.getElementById(`paragraph-${p.label}`);
        if(!node) continue;
        const content=node.lastElementChild; content.classList.add('para-content');
        let offset=0;
        for(const sentence of p.sentences) {
          const el=document.getElementById(sentence.sid); if(!el) continue;
          const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT); const textNodes=[];
          while(walker.nextNode()) textNodes.push(walker.currentNode);
          let local=0;
          for(const textNode of textNodes) {
            const text=textNode.textContent, parts=tokens(text); const fragment=document.createDocumentFragment();
            let cursor=0;
            for(const part of parts) {
              fragment.append(document.createTextNode(text.slice(cursor,part.start)));
              const span=document.createElement('span'); span.className='listen-token'; span.textContent=part.text;
              span.dataset.start=offset+local+part.start; span.dataset.end=offset+local+part.end;
              span.dataset.sid=sentence.sid; span.dataset.token=part.text; fragment.append(span); cursor=part.end;
            }
            fragment.append(document.createTextNode(text.slice(cursor))); textNode.replaceWith(fragment); local+=text.length;
          }
          if(!this.originalRecording) {
            const speakBtn=document.createElement('button');
            speakBtn.type='button'; speakBtn.className='sentence-speak';
            speakBtn.dataset.sentenceSpeak=sentence.sid;
            speakBtn.setAttribute('aria-pressed','false');
            speakBtn.setAttribute('aria-label','朗读本句');
            speakBtn.title='朗读本句（再次点击停止）';
            speakBtn.innerHTML=icon('volume');
            el.prepend(speakBtn);
          }
          offset+=plain(sentence.html).length+1;
        }
        const mask=document.createElement('div'); mask.className='listen-blind-mask';
        mask.innerHTML=`${esc(p.label)} 原文已隐藏，可先听再核对。<div class="listen-actions"><button class="btn" data-act="reveal-sentence">只揭示当前句</button><button class="btn" data-act="show-text">${this.originalRecording?'查看对话原文':'显示本段原文'}</button></div><p class="blind-reveal hidden"></p>`;
        content.prepend(mask);
        const panel=document.createElement('section'); panel.className='listening-player'; panel.dataset.paragraph=p.label;
        panel.setAttribute('aria-label',`${p.label} 听力播放器`);
        panel.innerHTML=this.playerMarkup(p.label);
        if(this.originalRecording)content.prepend(panel);else content.querySelector('.para-text').after(panel);
        this.panels.set(p.label,panel);
        panel.addEventListener('click',event=>this.handleAction(event,p.label));
        mask.addEventListener('click',event=>this.handleAction(event,p.label));
        panel.addEventListener('change',event=>this.handleChange(event,p.label));
        panel.querySelector('.listen-seek').addEventListener('input',event=> {
          if(this.active!==p.label || !this.track) return;
          this.cancelWait(); this.segmentEnd=null; this.nextStart=null;
          this.audio.currentTime=Number(event.target.value); this.unit=this.sentenceIndex(this.audio.currentTime);
          const max=Number(event.target.max)||1;
          event.target.style.setProperty('--seek-pct',`${Math.max(0,Math.min(100,(this.audio.currentTime/max)*100))}%`);
          this.punctuationUnit=this.punctuationIndex(this.audio.currentTime);
          this.updateHighlight(); this.remember();
        });
        panel.querySelector('.cloze-density').addEventListener('input',event=>{
          this.clozeDraft(p.label).percentage=Number(event.target.value);
          this.renderCloze(p.label); this.persist();
        });
        const original=content.querySelector('.para-text');
        const seek=event=> {
          if(this.originalRecording)return;
          if(event.target.closest('input,.cloze-gap,.sentence-speak,.analysis-trigger,.note-marker') || window.getSelection()?.toString().trim()) return;
          const word=event.target.closest('.listen-token') || event.target.closest('.lookup-word')?.querySelector('.listen-token');
          if(!word || !original.contains(word)) return;
          if(event.type==='keydown' && !['Enter',' '].includes(event.key)) return;
          if(this.mode==='listening') {
            event.preventDefault(); event.stopPropagation(); this.seekWord(p.label,Number(word.dataset.start));
            return;
          }
          if(this.shouldSeekOnWordClick(word)) {
            event.preventDefault(); event.stopPropagation();
            this.seekReadingWord(p.label,word.dataset.sid,Number(word.dataset.start));
          }
        };
        original.addEventListener('click',seek); original.addEventListener('keydown',seek);
        if(!this.originalRecording) {
          node.addEventListener('click',event=>{
            const toggleBtn=event.target.closest('[data-para-speak-toggle]');
            if(toggleBtn) {
              event.preventDefault();
              this.toggleParagraphSpeakers(p.label);
              return;
            }
            const speakBtn=event.target.closest('[data-sentence-speak]');
            if(speakBtn) {
              event.preventDefault(); event.stopPropagation();
              this.toggleSentenceSpeak(p.label,speakBtn.dataset.sentenceSpeak);
            }
          });
        }
      }
      const favorites=document.createElement('details'); favorites.id='listen-favorites';
      favorites.innerHTML='<summary>听不清收藏（0）</summary><div class="listen-favorite-list"></div>';
      document.getElementById('passage').after(favorites); this.renderFavorites();
      favorites.addEventListener('click',event=> {
        const button=event.target.closest('[data-sid]'); if(!button) return;
        const sid=button.dataset.sid, p=[...this.paragraphs.values()].find(p=>p.sentences.some(s=>s.sid===sid));
        if(!p) return;
        if(button.dataset.action==='remove') this.toggleFavorite(p.label,sid);
        else this.playSentence(p.label,sid,button.dataset.action==='repeat');
      });
      this.audio.addEventListener('play',()=>{
        window.ReadingLookup?.close?.();window.ReadingLookup?.stop?.();
        this.updateControls();this.frame();this.scheduleBoundary();
      });
      this.audio.addEventListener('playing',()=>this.frame());
      this.audio.addEventListener('pause',()=>{
        const fromReadingSpeak=!!(this.readingSpeakSid && !this.readingSpeakLoadingSid);
        if(fromReadingSpeak){this.readingSpeakSid='';this.clearHighlight();this.updateSentenceSpeakButtons();}
        this.scheduleBoundary();this.updateControls();
        if(!fromReadingSpeak && this.mode==='listening')this.remember();
      });
      this.audio.addEventListener('seeked',()=>this.scheduleBoundary());
      this.audio.addEventListener('ratechange',()=>this.scheduleBoundary());
      this.audio.addEventListener('timeupdate',()=>{if(!this.audio.paused)this.reachedEnd();this.updateControls();if(!this.readingSpeakSid && this.mode==='listening' && Date.now()-this.lastSaved>2000)this.remember();});
      this.audio.addEventListener('ended',()=>{
        this.reachedEnd(true);
        if(this.readingSpeakSid){this.readingSpeakSid='';this.clearHighlight();this.updateSentenceSpeakButtons();}
      });
      this.audio.addEventListener('error',()=>{
        if(this.active) this.message(this.active,'音频加载失败，请再点一次播放。');
      });
      const isLeftShift=event=>event.code==='ShiftLeft' || (event.key==='Shift' && event.location===1);
      const isMetaKey=event=>event.key==='Meta' || event.code==='MetaLeft' || event.code==='MetaRight';
      document.addEventListener('keydown',event=> {
        if(document.body.dataset.studyView && document.body.dataset.studyView!=='reading')return;
        if(['backtranslation','dictation'].includes(this.mode))return;
        if(this.noteDialog?.open || event.defaultPrevented) return;
        const target=event.target;
        const activeEl=target instanceof Element?target:document.activeElement;
        const textEditable=activeEl instanceof Element && (activeEl.isContentEditable || !!activeEl.closest('input:not([type="radio"]):not([type="checkbox"]),textarea,select,[contenteditable]:not([contenteditable="false"])'));
        if(isMetaKey(event)) {
          if(this.pencilMode && !event.repeat && !event.ctrlKey && !event.altKey && !event.shiftKey && !textEditable && !this.activeTextEditor) {
            if(!this.cmdEraser && this.inkTool!=='eraser' && this.inkTool!=='erase-stroke') {
              this.cmdReleasePending=false;
              this.cmdEraser={prevTool:this.inkTool};
              this.inkTool='eraser';
              this.setTextPopover(false);
              this.syncPencilSettings();
            }
          }
          return;
        }
        if(this.cmdEraser && !this.activeInk && !this.mouseStrokePending) {
          this.exitCmdEraser?.();
        }
        if(isLeftShift(event)) {
          if(!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !textEditable && !this.activeTextEditor && !this.pencilMode) {
            const prevTool=['pen','highlighter','eraser','erase-stroke'].includes(this.inkTool)?null:this.inkTool;
            if(prevTool)this.inkTool=this.lastDrawTool||'pen';
            this.shiftReleasePending=false;
            this.shiftPencil={prevTool};
            this.pencilMode=true;
            this.setTextPopover(false);
            window.getSelection()?.removeAllRanges();
            this.clearSelection?.();
            this.syncPencilSettings();
          }
          return;
        }
        if(this.shiftPencil && (event.ctrlKey || event.metaKey || event.altKey) && !this.activeInk && !this.mouseStrokePending) {
          this.exitShiftPencil?.();
        }
        const editable=!(target instanceof Element) || target.isContentEditable || !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role=slider],[role=spinbutton],[role=combobox],[role=listbox],[role=menu],[role=menubar],[role=radiogroup],[role=tablist],[role=grid],[role=tree],[role=treegrid]');
        if(this.pencilMode && !editable) {
          if((event.ctrlKey || event.metaKey) && !event.altKey) {
            if(event.code==='KeyZ' && !event.shiftKey){event.preventDefault();this.undoInk();return;}
            if((event.code==='KeyZ' && event.shiftKey) || (event.code==='KeyY' && !event.shiftKey)){event.preventDefault();this.redoInk();return;}
          }
          if(event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const colorMap={Digit1:'ink',Digit2:'important',Digit3:'difficult',Digit4:'question',Digit5:'green',Digit6:'purple'};
            if(colorMap[event.code]){event.preventDefault();this.selectInkColor(colorMap[event.code]);return;}
          }
          if(!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            if(event.code==='Escape') {
              const settings=this.toolbar.querySelector('.ink-settings');
              if(settings?.open){settings.open=false;return;}
              if(document.getElementById('lookup-popover')?.hidden!==false && !document.querySelector('.analysis-popover:not([hidden])') && !document.querySelector('.reading-note-preview:not([hidden])') && !window.getSelection()?.toString().trim()) {
                this.pencilMode=false;this.syncPencilSettings();return;
              }
            }
            const toolMap={KeyP:'pen',KeyH:'highlighter',KeyT:'text',KeyA:'text',KeyE:'eraser',KeyL:'lasso'};
            if(toolMap[event.code]){event.preventDefault();this.selectInkTool(toolMap[event.code]);return;}
          }
        }
        if(this.mode!=='listening' || !this.active || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || editable) return;
        if(event.code==='Space' && !target.closest('button,summary,[role=button]')) { event.preventDefault(); this.toggle(this.active); }
        if(!this.originalRecording && ['ArrowLeft','ArrowRight'].includes(event.code) && !window.getSelection()?.toString().trim()) {
          event.preventDefault(); this.stepSentence(event.code==='ArrowLeft'?-1:1,this.active);
        }
      });
      this.wireSelection();
      this.wirePencil();
      this.setupNotePreview();
      const resizeMarks=()=>{cancelAnimationFrame(this.markFrame);this.markFrame=requestAnimationFrame(()=>{this.syncToolbarHeight();this.renderMarkLines();this.renderInk();});};
      window.addEventListener('resize',resizeMarks);
      window.visualViewport?.addEventListener('resize',resizeMarks);
      window.addEventListener('orientationchange',()=>{setTimeout(resizeMarks,180);setTimeout(resizeMarks,420);});
      if(window.ResizeObserver) {
        this.markResizeObserver=new ResizeObserver(resizeMarks);
        this.markResizeObserver.observe(this.toolbar);
        document.querySelectorAll('.para-content > .para-text').forEach(node=>this.markResizeObserver.observe(node));
        this.markResizeObserver.observe(document.getElementById('passage'));
        document.querySelectorAll('#passage .para').forEach(node=>this.markResizeObserver.observe(node));
        if(this.questionPaper)this.markResizeObserver.observe(this.questionPaper);
      }
      document.fonts?.ready.then(resizeMarks).catch(()=>{});
      window.addEventListener('pagehide',()=>{
        this.remember(false); const body=JSON.stringify({sessionId:this.session.id,state:this.state});
        navigator.sendBeacon('/api/listening-state',new Blob([body],{type:'application/json'}));
      });
      document.addEventListener('visibilitychange',()=>{if(document.hidden)this.remember();});
      document.addEventListener('click',event=>{
        document.querySelectorAll('.global-more[open],.listen-more[open]').forEach(menu=>{
          if(!menu.contains(event.target))menu.open=false;
        });
      });
    }

    setupToolbar() {
      const toolbar=document.createElement('div');toolbar.className='listening-toolbar';toolbar.id='listening-toolbar';
      document.body.dataset.readerMode=this.mode;
      document.body.dataset.audioKind=this.originalRecording?'original-recording':'ai-narration';
      document.body.dataset.mediaPlayback=this.sourcePage?'source-page':'inline';
      toolbar.innerHTML=`<div class="toolbar-main"><div class="reader-modes" role="group" aria-label="阅读模式">
        <button data-mode="reading" aria-pressed="true">阅读</button><button data-mode="listening" aria-pressed="false">听力</button><button data-mode="backtranslation" aria-pressed="false">回译</button><button data-mode="dictation" aria-pressed="false">听写</button></div>
        <span class="toolbar-heading listening-tool">${icon('headphones')}<span class="ai-label">${this.originalVideo?'原站视频':this.originalRecording?'原站录音':'AI 朗读'}</span></span>
        <label class="speed-control listening-tool" title="调节朗读语速"><span class="sr-only">播放语速</span><select data-setting="speed" aria-label="播放语速" title="调节朗读语速">${[0.6,0.75,0.8,0.9,1,1.1,1.2,1.25,1.5].map(v=>`<option value="${v}">${v}×</option>`).join('')}</select></label>
        <div class="voice-control listening-tool"><label><span class="sr-only">发音人</span><select data-setting="voice" aria-label="发音人"><option value="${defaultVoice}">Jenny · 美音女声</option></select></label><button type="button" data-preview-voice aria-label="试听发音人" title="试听发音人">${icon('volume')}</button></div>
        <button class="tool-chip listening-tool" data-toggle="ktv" aria-pressed="true">KTV 跟随</button>
        <button type="button" class="tool-chip pencil-toggle" data-toggle="pencil" aria-pressed="false" title="在原文和答题区涂鸦（可按住左 Shift 临时画线）">${icon('pencil')} 涂鸦</button>
        <button class="tool-chip" data-personal-notes aria-haspopup="dialog">我的笔记<span data-personal-note-count hidden></span></button>
        <button type="button" class="tool-chip" data-toggle="questions" aria-pressed="true" title="隐藏右侧题目，专注阅读">${icon('panel')}<span>隐藏题目</span></button>
        <button type="button" class="tool-chip" data-toggle="immersive" aria-pressed="false" title="沉浸阅读：隐藏顶部导航与标题，最大化正文与解析空间">${icon('immersive')}<span>沉浸</span></button>
        <div class="pencil-palette hidden" role="group" aria-label="涂鸦工具">
          <div class="pencil-group" role="group" aria-label="画笔颜色">${[['ink','黑色','1'],['important','黄色','2'],['difficult','蓝色','3'],['question','红色','4'],['green','绿色','5'],['purple','紫色','6']].map(([color,name,num])=>`<button class="pen-color ${color}" data-pencil-color="${color}" aria-label="${name}画笔 (Shift+${num})" title="${name}画笔 (Shift+${num})" aria-pressed="false"></button>`).join('')}</div>
          <span class="pencil-sep" aria-hidden="true"></span>
          <div class="pencil-group ink-widths" role="group" aria-label="笔宽">${[['1.5','细'],['2.5','中'],['4','粗']].map(([w,name])=>`<button class="pen-width" data-pencil-width="${w}" aria-label="${name}笔宽" title="${name}笔宽" aria-pressed="false"><i></i></button>`).join('')}</div>
          <span class="pencil-sep" aria-hidden="true"></span>
          <div class="pencil-group" role="group" aria-label="书写工具">${[['pen','画笔 (P)','pencil'],['marker','荧光笔 (H)','marker']].map(([name,label,symbol])=>`<button class="pen-tool" data-pencil-${name} aria-label="${label}" title="${label}" aria-pressed="false">${icon(symbol)}</button>`).join('')}<span class="pencil-text-wrap"><button class="pen-tool" data-pencil-text aria-label="文本批注 (A / T)" title="文本批注 · 双击页面即可输入（点击此处调颜色和字号）" aria-pressed="false" aria-expanded="false">${icon('text')}</button><div class="text-style-popover hidden" role="group" aria-label="文本颜色与字号"><div class="text-style-colors">${[['ink','黑色','1'],['important','黄色','2'],['difficult','蓝色','3'],['question','红色','4'],['green','绿色','5'],['purple','紫色','6']].map(([color,name,num])=>`<button type="button" class="pen-color ${color}" data-text-color="${color}" aria-label="${name}文字 (Shift+${num})" title="${name}文字 (Shift+${num})" aria-pressed="false"></button>`).join('')}</div><div class="text-style-sizes">${[['1.2','11'],['1.5','13'],['2.5','15'],['4','18'],['6','22']].map(([w,px])=>`<button type="button" class="text-size-btn" data-text-size="${w}" aria-label="字号 ${px}px" title="字号 ${px}px" aria-pressed="false">${px}</button>`).join('')}</div></div></span>${[['eraser','局部橡皮擦 (E / 长按 ⌘)','eraser'],['lasso','套索选中原文 (L)','lasso']].map(([name,label,symbol])=>`<button class="pen-tool" data-pencil-${name} aria-label="${label}" title="${label}" aria-pressed="false">${icon(symbol)}</button>`).join('')}</div>
          <span class="pencil-sep" aria-hidden="true"></span>
          <div class="pencil-group" role="group" aria-label="历史与清理">${[['undo','撤销 (⌘Z)','undo'],['redo','重做 (⇧⌘Z)','redo'],['visibility','隐藏笔迹','eye'],['clear','清空当前页笔迹','trash']].map(([name,label,symbol])=>`<button class="pen-tool" data-pencil-${name} aria-label="${label}" title="${label}"${['undo','redo'].includes(name)?' disabled':name==='visibility'?' aria-pressed="false"':''}>${icon(symbol)}</button>`).join('')}</div>
          <details class="pencil-options ink-settings"><summary title="更多画笔设置" aria-label="画笔设置">${icon('sliders')}</summary><div class="pencil-options-panel"><button type="button" data-pencil-eraser-all>整笔橡皮擦</button><label class="ink-snap-option"><input type="checkbox" data-setting="inkSnap"><span>停顿自动拉直 / 画圆</span></label><p class="listen-tip">按住左 Shift 临时画线 · Shift+1–6 换色 · 长按 ⌘ 临时橡皮 · 双击输入文字 · P 钢笔 · H 荧光 · A 文本 · E 橡皮</p></div></details>
        </div>
        <details class="global-more listening-tool"><summary aria-label="更多听读设置">${icon('sliders')}<span>更多</span></summary><div class="global-settings">
          <label><span>播放方式</span><select data-setting="flow" aria-label="播放方式"><option value="paragraph">整段连续</option><option value="punctuation">标点一停 · 手动继续</option><option value="pause">一句一停 · 手动继续</option><option value="gap">一句一停 · 自动继续</option><option value="repeat">单句循环</option></select></label>
          <label><span>跟读停顿</span><select data-setting="gap" aria-label="跟读停顿">${[0,2,3,5,8].map(v=>`<option value="${v}">${v} 秒</option>`).join('')}</select></label>
          <label><span>高亮方式</span><select data-setting="highlight" aria-label="高亮方式"><option value="word">逐词</option><option value="sentence">整句</option><option value="off">关闭</option></select></label>
          <label><span>自动滚动</span><input type="checkbox" data-setting="autoScroll" aria-label="跟随当前句滚动"></label>
          <p class="listen-tip">空格暂停 / 继续　·　← → 切句</p>
          <p class="listen-tip" id="listening-save-status"></p>
        </div></details><span class="voice-status listening-tool" id="voice-status" role="status"></span><span class="mark-save-status" id="mark-save-status" role="status"></span><span class="ink-status" role="status"><span></span><button class="hidden" data-ink-retry>重试</button></span></div>`;
      this.toolbar=toolbar;
      if(this.originalRecording) {
        toolbar.querySelectorAll('.global-settings > label').forEach(el=>el.hidden=true);
        toolbar.querySelector('.global-settings .listen-tip').textContent='空格暂停 / 继续 · 在播放器「更多」中设置 A–B 循环';
      }
      document.querySelector('main.layout').prepend(toolbar);
      window.ReadingQuestions?.sync?.();
      window.ReadingImmersive?.sync?.();
      this.syncToolbarHeight();
      toolbar.addEventListener('click',event=>this.handlePencilControl(event));
      toolbar.addEventListener('change',event=>this.handleChange(event,''));
      toolbar.addEventListener('click',event=>{
        const mode=event.target.closest('[data-mode]');if(mode){this.setMode(mode.dataset.mode);return;}
        if(event.target.closest('[data-personal-notes]')){this.showPersonalNotes();return;}
        if(event.target.closest('[data-toggle="questions"]')){window.ReadingQuestions?.toggle?.();return;}
        if(event.target.closest('[data-toggle="immersive"]')){window.ReadingImmersive?.toggle?.();return;}
        if(event.target.closest('[data-preview-voice]')) {
          this.cancelWait();this.audio.pause();window.ReadingLookup?.previewVoice?.();return;
        }
        if(!event.target.closest('[data-toggle="ktv"]'))return;
        this.state.highlight=this.state.highlight==='off'?'word':'off';
        this.syncSettings();this.persist();
      });
    }

    syncToolbarHeight() {
      const tbH=this.toolbar?.offsetHeight||0;
      document.documentElement.style.setProperty('--reading-toolbar-height',`${tbH}px`);
      if(window.innerWidth>850) {
        const immersive=document.body.classList.contains('immersive-mode');
        const headerH=immersive?0:(document.querySelector('header.top')?.offsetHeight||0);
        const pad=immersive?12:16;
        // Pure offset above .reader (header + toolbar + grid gap), letting CSS 100dvh adapt live on iPad Safari/PWA.
        const topOffset=Math.min(300, Math.max(immersive?52:110, Math.round(headerH+tbH+pad)));
        document.documentElement.style.setProperty('--reader-top-offset',`${topOffset}px`);
      } else {
        document.documentElement.style.removeProperty('--reader-top-offset');
      }
    }

    setTextPopover(open) {
      const pop=this.toolbar?.querySelector('.text-style-popover');
      const btn=this.toolbar?.querySelector('[data-pencil-text]');
      if(!pop || !btn)return;
      pop.classList.toggle('hidden',!open);
      btn.setAttribute('aria-expanded',String(!!open));
    }

    selectInkColor(chosen) {
      if(!['ink','important','difficult','question','green','purple'].includes(chosen))return;
      if(this.cmdEraser) {
        this.cmdEraser.prevTool=['pen','highlighter','text'].includes(this.cmdEraser.prevTool)?this.cmdEraser.prevTool:(this.lastDrawTool||'pen');
      } else if(!['pen','highlighter','text'].includes(this.inkTool)) {
        this.inkTool=this.lastDrawTool||'pen';
      }
      this.state.inkColor=chosen;
      const targetTool=this.cmdEraser?this.cmdEraser.prevTool:this.inkTool;
      if(targetTool==='highlighter')this.state.markerColor=chosen;
      else if(targetTool==='text')this.state.textColor=chosen;
      else this.state.penColor=chosen;
      this.syncActiveTextEditorStyle?.();
      this.syncPencilSettings();
      this.persist();
    }

    selectInkTool(tool,showTextMenu=false) {
      if(this.cmdEraser){this.cmdEraser=null;this.cmdReleasePending=false;}
      if(tool!=='text'){this.commitActiveTextEditor?.();this.setTextPopover(false);}
      this.inkTool=tool;
      if(tool==='pen' || tool==='highlighter')this.lastDrawTool=tool;
      if(tool==='pen') {
        this.state.inkColor=this.state.penColor||'ink';
        this.state.inkWidth=this.state.penWidth||2.5;
      } else if(tool==='highlighter') {
        this.state.inkColor=this.state.markerColor||'important';
        this.state.inkWidth=this.state.markerWidth||4;
      } else if(tool==='text') {
        this.state.inkColor=this.state.textColor||'ink';
        this.state.inkWidth=this.state.textWidth||1.5;
        this.setTextPopover(showTextMenu);
      }
      this.syncPencilSettings();
    }

    handlePencilControl(event) {
      const control=name=>event.target.closest(`[data-pencil-${name}]`);
      if(event.target.closest('[data-toggle="pencil"]')) {
        if(this.cmdEraser){this.exitCmdEraser?.();}
        if(this.shiftPencil){this.shiftPencil=null;this.shiftReleasePending=false;}
        else this.pencilMode=!this.pencilMode;
        if(!this.pencilMode){this.toolbar.querySelector('.ink-settings').open=false;this.setTextPopover(false);this.commitActiveTextEditor?.();}
        if(this.pencilMode && this.inkTool==='lasso')this.selectInkTool('pen');
        else this.syncPencilSettings();
        window.getSelection()?.removeAllRanges();return;
      }
      const textColorBtn=event.target.closest('[data-text-color]');
      if(textColorBtn) {
        const chosen=textColorBtn.dataset.textColor;
        this.inkTool='text';this.state.inkColor=chosen;this.state.textColor=chosen;
        this.syncActiveTextEditorStyle?.();this.syncPencilSettings();this.persist();return;
      }
      const textSizeBtn=event.target.closest('[data-text-size]');
      if(textSizeBtn) {
        const chosen=Number(textSizeBtn.dataset.textSize);
        this.inkTool='text';this.state.inkWidth=chosen;this.state.textWidth=chosen;
        this.syncActiveTextEditorStyle?.();this.syncPencilSettings();this.persist();return;
      }
      const color=control('color'),width=control('width');
      if(color){
        this.selectInkColor(color.dataset.pencilColor);return;
      }
      if(width){
        const chosen=Number(width.dataset.pencilWidth);
        this.state.inkWidth=chosen;
        if(this.inkTool==='highlighter')this.state.markerWidth=chosen;
        else if(this.inkTool==='text')this.state.textWidth=chosen;
        else this.state.penWidth=chosen;
        this.syncActiveTextEditorStyle?.();
        this.syncPencilSettings();this.persist();return;
      }
      if(control('text')) {
        const pop=this.toolbar.querySelector('.text-style-popover');
        const open=this.inkTool!=='text'?true:pop?.classList.contains('hidden');
        this.selectInkTool('text',open);this.persist();return;
      }
      for(const [name,tool] of [['pen','pen'],['marker','highlighter'],['eraser','eraser'],['eraser-all','erase-stroke'],['lasso','lasso']]) {
        if(control(name)) {if(name==='eraser-all')this.toolbar.querySelector('.ink-settings').open=false;this.selectInkTool(tool);this.persist();return;}
      }
      if(control('undo')){this.undoInk();return;}
      if(control('redo')){this.redoInk();return;}
      if(control('visibility')){this.state.inkVisible=this.state.inkVisible===false;this.renderInk();this.syncPencilSettings();this.persist();return;}
      if(control('clear')){this.clearVisibleInk();return;}
      if(event.target.closest('[data-ink-retry]'))this.inkLoaded?this.flushInk():this.loadInk();
    }

    setMode(mode) {
      if(!['reading','listening','backtranslation','dictation'].includes(mode) || this.mode===mode)return;
      const previous=this.mode;
      this.mode=mode;document.body.dataset.readerMode=mode;
      this.closeNotePreview();
      window.ReadingLookup?.close?.();window.ReadingLookup?.stop?.();
      document.querySelectorAll('#listening-toolbar [data-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.mode===mode)));
      if(mode!=='listening') {
        this.request++;this.cancelWait();this.audio.pause();window.ReadingLookup?.stop?.();this.ab=null;this.segmentEnd=null;this.nextStart=null;
        this.stopReadingSpeak();
        if(mode!=='reading') {
          this.commitActiveTextEditor?.();this.pencilMode=false;this.shiftPencil=null;this.cmdEraser=null;this.syncPencilSettings();
        }
        if(this.loading)this.message(this.loading,'');this.loading='';
        if(previous==='listening'){this.modeClozes=[];this.modeBlinds=[];}
        for(const [label] of this.paragraphs) {
          const node=document.getElementById(`paragraph-${label}`);if(!node)continue;
          if(node.classList.contains('has-cloze')){this.modeClozes.push(label);this.toggleCloze(label);}
          if(node.classList.contains('is-blind')){this.modeBlinds.push(label);this.setBlind(label,false);}
        }
        window.ReadingAnalysis?.refresh();
        document.querySelectorAll('.global-more[open],.listen-more[open]').forEach(menu=>{menu.open=false;});
      } else {
        this.stopReadingSpeak();
        window.ReadingAnalysis?.refresh();
        for(const label of this.modeClozes)this.toggleCloze(label);
        for(const label of this.modeBlinds)this.setBlind(label,true);
        this.modeClozes=[];this.modeBlinds=[];
      }
      this.updateControls();this.renderMarkLines();this.renderInk();
      window.dispatchEvent(new CustomEvent('reader-mode-change',{detail:{mode,previous}}));
    }

    sourceVideoMarkup() {
      const media=this.session.originalAudio;
      const url=new URL(this.session.source.url);
      if(url.protocol!=='https:')return '<p>视频来源地址无效。</p>';
      return `<div class="original-source-card"><div class="original-audio-caption"><strong>官方情景视频</strong><span>${media.durationSeconds?time(media.durationSeconds):'原站观看'}</span></div>
        <a class="source-video-preview" href="${esc(url.href)}" target="_blank" rel="noopener" aria-label="在原站观看官方视频（新标签页）">
          ${media.poster?`<img src="${esc(media.poster)}" alt="They meet · 官方视频封面" loading="lazy">`:''}
          <span class="source-video-cta">${icon('play')} 在原站看视频 ↗</span></a>
        <p class="listen-tip">本集限制跨站播放，请在原站看视频，再回这里答题。原文和中英解析可手动展开；播放进度由原站管理。</p></div>`;
    }

    playerMarkup(label) {
      return `${this.sourcePage?this.sourceVideoMarkup():this.originalRecording?'<div class="original-audio-caption"><strong>原站完整录音</strong><span>先听，再看原文作核对</span></div>':''}<div class="listen-bar"><button class="listen-play" data-act="play" aria-label="${esc(label)} 播放">${icon('play')}<span>播放</span></button>
        <input class="listen-seek" type="range" min="0" max="1" step="0.01" value="0" disabled aria-label="${esc(label)} 播放进度">
        <span class="listen-time">0:00</span><button class="cloze-toggle" data-act="cloze" aria-pressed="false">${icon('cloze')}<span>挖空</span></button>
        <details class="listen-more"><summary aria-label="${esc(label)} 更多操作">${icon('more')}</summary><div class="listen-more-content">
          <div class="sentence-controls"><button class="btn" data-act="previous" aria-label="${esc(label)} 上一句">${icon('previous')}</button><button class="btn" data-act="sentence">播放当前句</button><button class="btn" data-act="next" aria-label="${esc(label)} 下一句">${icon('next')}</button></div>
          <button class="menu-action" data-act="favorite">${icon('bookmark')}<span>收藏听不清的句子</span></button>
          <button class="menu-action" data-act="blind">${icon('eye')}<span>隐藏原文 · 盲听</span></button>
          <div class="ab-section"><div class="ab-heading">选段循环<span class="ab-status">未设置</span></div><div class="ab-buttons"><button class="btn" data-act="set-a">设起点 A</button><button class="btn" data-act="set-b">设终点 B</button><button class="btn" data-act="clear-ab">清除</button></div></div>
        </div></details></div>
        <div class="listen-message" role="status"></div>
        ${this.originalRecording?'<p class="listen-tip original-audio-tip">原音在线播放 · 支持调速、进度定位与 A–B 循环；暂无逐词时间轴。</p>':''}
        <div class="cloze-controls hidden">
          <div class="cloze-pickers">
            <label class="cloze-picker"><span>挖什么</span><select data-cloze-setting="kind" aria-label="${esc(label)} 挖什么"><option value="random">随机</option><option value="focus">重点词</option><option value="phrase">整组短语</option></select></label>
            <label class="cloze-picker"><span>挖哪里</span><select data-cloze-setting="scope" aria-label="${esc(label)} 挖哪里"><option value="paragraph">当前段</option><option value="sentence">当前句</option></select></label>
            <label class="cloze-picker cloze-target hidden"><span>句子</span><select data-cloze-setting="targetSid" aria-label="${esc(label)} 第几句">${this.paragraphs.get(label).sentences.map((s,i)=>`<option value="${esc(s.sid)}">第 ${i+1} 句</option>`).join('')}</select></label>
          </div>
          <div class="cloze-options"><label class="density-label">比例 <output>30%</output><input class="cloze-density" type="range" min="10" max="100" step="10" value="30" aria-label="${esc(label)} 挖空比例"></label><span class="cloze-count" role="status"></span></div>
          <div class="cloze-tools"><button class="btn primary" data-act="cloze-check">检查</button><button class="text-action" data-act="cloze-shuffle">换空</button><button class="text-action" data-act="cloze-retry">重填</button><button class="text-action hidden" data-act="cloze-answer">查看答案</button><label class="cloze-hover-option"><input class="cloze-hover-toggle" type="checkbox" aria-label="${esc(label)} 悬停显示答案"><span>悬停显示答案</span></label></div>
          <p class="cloze-feedback hidden" role="status"></p>
        </div>`;
    }

    async restoreState() {
      try {
        const response=await fetch(`/api/listening-state?sessionId=${encodeURIComponent(this.session.id)}`);
        if(!response.ok) return;
        const {state}=await response.json();
        if(!this.touched && (state.updatedAt||0) >= (this.state.updatedAt||0)) {
          this.state=Object.assign(defaults(),state); this.state.cloze ||= {};
          this.state.positionWords ||= {};this.state.positionVoices ||= {};this.syncSettings();this.renderFavorites();
        }
        this.updateControls();
      } catch {}
    }

    async loadVoices() {
      try {
        const response=await fetch('/api/voices');if(!response.ok)throw Error('voices');
        const {voices}=await response.json();
        if(!Array.isArray(voices) || !voices.length)throw Error('voices');
        const select=document.querySelector('[data-setting="voice"]');
        const groups=['多语言','英语'].map(label=>{
          const group=document.createElement('optgroup');group.label=label;return group;
        });
        for(const voice of voices) {
          const option=document.createElement('option');option.value=voice.id;option.textContent=voice.label;
          const multilingual=voice.multilingual ?? voice.id.endsWith('MultilingualNeural');
          groups[multilingual ? 0 : 1].appendChild(option);
        }
        select.replaceChildren(...groups.filter(group=>group.childElementCount));
        if(!voices.some(voice=>voice.id===this.state.voice))this.state.voice=defaultVoice;
        this.syncSettings();
      } catch {document.getElementById('voice-status').textContent='发音人列表暂不可用';}
    }

    syncSettings() {
      for(const el of document.querySelectorAll('#listening-toolbar [data-setting]')) {
        const value=this.state[el.dataset.setting];
        if(el.type==='checkbox') el.checked=!!value; else el.value=String(value);
      }
      for(const [label,panel] of this.panels)panel.querySelector('.cloze-hover-toggle').checked=this.state.cloze[label]?.hoverAnswers===true;
      document.querySelector('#listening-toolbar [data-toggle=ktv]').setAttribute('aria-pressed',String(this.state.highlight!=='off'));
      this.syncPencilSettings();
      this.audio.playbackRate=this.state.speed;
      this.updateHighlight();
    }

    syncPencilSettings() {
      const passage=document.getElementById('passage'),reader=passage.closest('.reader');
      const paper=this.questionPaper,side=paper?.closest('.side');
      const tool=this.pencilMode?this.inkTool:'';
      for(const el of [passage,reader].filter(Boolean)) {
        el.classList.toggle('pencil-mode',this.pencilMode);
        el.classList.toggle('lasso-active',this.pencilMode && this.inkTool==='lasso');
        el.dataset.inkTool=tool;
      }
      const activeOnPaper=this.pencilMode && this.inkTool!=='lasso';
      document.body.classList.toggle('pencil-mode-active',this.pencilMode);
      document.body.classList.toggle('pencil-lasso-active',this.pencilMode && this.inkTool==='lasso');
      for(const el of [paper,side].filter(Boolean)) {
        el.classList.toggle('pencil-mode',activeOnPaper);
        el.dataset.inkTool=activeOnPaper?this.inkTool:'';
      }
      if(!this.pencilMode || !['eraser','erase-stroke'].includes(this.inkTool))this.eraserCursor?.classList.add('hidden');
      const bar=this.toolbar;
      const toggleBtn=bar.querySelector('[data-toggle="pencil"]');
      toggleBtn.setAttribute('aria-pressed',String(this.pencilMode));
      toggleBtn.classList.toggle('shift-active',!!this.shiftPencil);
      bar.querySelector('.pencil-palette').classList.toggle('hidden',!this.pencilMode || !!this.shiftPencil);
      bar.querySelectorAll('[data-pencil-color]').forEach(button=>button.setAttribute('aria-pressed',String(['pen','highlighter','text'].includes(this.inkTool) && button.dataset.pencilColor===this.state.inkColor)));
      for(const [name,tool] of [['pen','pen'],['marker','highlighter'],['text','text'],['eraser','eraser'],['eraser-all','erase-stroke'],['lasso','lasso']])bar.querySelector(`[data-pencil-${name}]`).setAttribute('aria-pressed',String(this.inkTool===tool));
      bar.querySelectorAll('[data-pencil-width]').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.pencilWidth)===(this.state.inkWidth||2.5))));
      bar.querySelectorAll('[data-text-color]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.textColor===(this.state.textColor||'ink'))));
      bar.querySelectorAll('[data-text-size]').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.textSize)===(this.state.textWidth||1.5))));
      if(this.inkTool!=='text' || !this.pencilMode)this.setTextPopover(false);
      const visibility=bar.querySelector('[data-pencil-visibility]'),visible=this.state.inkVisible!==false;
      visibility.setAttribute('aria-pressed',String(!visible));visibility.title=visible?'隐藏笔迹':'显示笔迹';visibility.setAttribute('aria-label',visibility.title);
      this.syncInkControls();
      this.syncToolbarHeight();
    }

    async loadMarks() {
      try {
        const response=await fetch(`/api/reading-marks?sessionId=${encodeURIComponent(this.session.id)}`);
        const data=await response.json();if(!response.ok)throw Error(data.error||'标记读取失败');
        this.marks=data.marks;this.renderMarks();this.renderPersonalNotes();
      } catch(error) {this.markError(error.message || '标记读取失败');}
    }

    markError(message) {
      const status=document.getElementById('mark-save-status');
      if(status)status.textContent=message;
    }

    async postMarks(action,detail) {
      const response=await fetch('/api/reading-marks',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sessionId:this.session.id,action,...detail})});
      const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'请求失败'),{status:response.status});
      this.marks=data.marks;this.renderMarks();this.renderPersonalNotes();this.markError('');
    }

    queueMark(action,detail,label) {
      this.markQueue=this.markQueue.then(()=>this.postMarks(action,detail)).catch(error=>{
        this.markError(error.message || '标记保存失败');
        this.message(label,'标记未保存，请检查连接后重试。');
      });
      return this.markQueue;
    }

    addMark(label,start,end,color) {
      const id=globalThis.crypto?.randomUUID?.() || `m${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      return this.queueMark('add',{mark:{id,label,start,end,color}},label);
    }

    removeMarks(label,start,end) {
      this.markQueue=this.markQueue.then(async()=>{
        const ids=this.marks.filter(mark=>mark.color && mark.label===label && mark.start<end && mark.end>start).map(mark=>mark.id);
        if(!ids.length){this.message(label,'选中范围内没有标记。');return;}
        await this.postMarks('delete',{ids});
      }).catch(error=>{this.markError(error.message || '标记删除失败');this.message(label,'标记未删除，请检查连接后重试。');});
      return this.markQueue;
    }

    renderMarks() {
      this.closeNotePreview();
      const visibleMarks=this.marks.filter(mark=>Object.hasOwn(markColors,mark.color)).reverse();
      for(const [label] of this.paragraphs) {
        const node=document.getElementById(`paragraph-${label}`);if(!node)continue;
        for(const word of node.querySelectorAll('.para-content > .para-text .listen-token')) {
          word.classList.remove(...markClasses);
          if(word.classList.contains('cloze-gap'))continue;
          const mark=visibleMarks.find(item=>item.label===label && item.start<Number(word.dataset.end) && item.end>Number(word.dataset.start));
          if(mark)word.classList.add(`mark-${mark.color}`);
        }
      }
      this.renderMarkLines();
    }

    renderMarkLines() {
      for(const [label] of this.paragraphs) {
        const original=document.querySelector(`#paragraph-${label} > .para-content > .para-text`);
        if(!original)continue;
        let layer=original.querySelector(':scope > .reading-mark-layer');
        if(!layer) {
          layer=document.createElement('span');layer.className='reading-mark-layer';layer.setAttribute('aria-hidden','true');
          original.append(layer);
        }
        layer.replaceChildren();
        const parent=original.getBoundingClientRect(),words=[...original.querySelectorAll('.listen-token')];
        let group=[],color='';
        const draw=()=>{
          if(!group.length)return;
          const first=group[0].firstChild,last=group.at(-1).firstChild;
          if(first?.nodeType!==Node.TEXT_NODE || last?.nodeType!==Node.TEXT_NODE){group=[];return;}
          const range=document.createRange();range.setStart(first,0);range.setEnd(last,last.length);
          const rows=[];
          for(const rect of range.getClientRects()) {
            if(rect.width<0.5 || rect.height<1)continue;
            let row=rows.find(item=>Math.abs(item.top-rect.top)<2);
            if(!row){row={top:rect.top,left:rect.left,right:rect.right,bottom:rect.bottom};rows.push(row);}
            else {row.left=Math.min(row.left,rect.left);row.right=Math.max(row.right,rect.right);row.bottom=Math.max(row.bottom,rect.bottom);}
          }
          for(const row of rows) {
            const line=document.createElement('span');line.className=`reading-mark-line ${color}`;
            line.style.left=`${row.left-parent.left}px`;line.style.top=`${row.bottom-parent.top+2}px`;
            line.style.width=`${row.right-row.left}px`;layer.append(line);
          }
          group=[];
        };
        for(const word of words) {
          const next=word.classList.contains('cloze-gap')?'':Object.keys(markColors).find(value=>word.classList.contains(`mark-${value}`)) || '';
          if(next!==color){draw();color=next;}
          if(next)group.push(word);
        }
        draw();
        this.renderNoteMarkers(original,label,words,parent);
      }
      this.positionNotePreview();
    }

    renderNoteMarkers(original,label,words,parent) {
      const notes=this.marks.filter(mark=>mark.label===label && mark.note).sort((a,b)=>a.end-b.end || a.start-b.start);
      let layer=original.querySelector(':scope > .note-marker-layer');
      if(!notes.length || original.closest('.has-cloze,.is-blind')){layer?.remove();return;}
      if(!layer) {
        layer=document.createElement('span');layer.className='note-marker-layer';original.append(layer);
      }
      const positions=[],existing=new Map([...layer.children].map(button=>[button.dataset.noteIds,button]));
      for(const note of notes) {
        const word=words.findLast(word=>Number(word.dataset.end)>note.start && Number(word.dataset.start)<note.end);
        const rect=word?.getBoundingClientRect();
        if(!rect?.width || !rect.height)continue;
        // Anchor to the end of the quoted words without adding anything to the text flow.
        const trigger=word.closest('.analysis-segment')?.querySelector('.analysis-trigger')?.getBoundingClientRect();
        const nearTrigger=trigger && Math.abs(trigger.top-rect.top)<12 && Math.abs(trigger.left-rect.right)<12;
        const x=rect.right-parent.left+5,y=nearTrigger?trigger.top-parent.top-7:rect.top-parent.top-1;
        let position=positions.find(item=>Math.abs(item.y-y)<4 && Math.abs(item.x-x)<14);
        if(!position){position={x,y,ids:[]};positions.push(position);}
        position.ids.push(note.id);
      }
      for(const {x,y,ids} of positions) {
        const key=ids.join(' ');
        let button=existing.get(key);
        if(!button) {
          button=document.createElement('button');button.type='button';button.className='note-marker';
          button.dataset.noteIds=key;button.innerHTML=icon('note');
          button.setAttribute('aria-label',ids.length===1?'查看笔记':`查看 ${ids.length} 条笔记`);
          button.setAttribute('aria-controls','reading-note-preview');
          button.setAttribute('aria-haspopup','dialog');
          button.setAttribute('aria-expanded','false');
          layer.append(button);
        }
        button.style.left=`${x}px`;button.style.top=`${y}px`;existing.delete(key);
      }
      for(const button of existing.values())button.remove();
    }

    setupNotePreview() {
      const passage=document.getElementById('passage'),popup=document.createElement('div');
      popup.id='reading-note-preview';popup.className='reading-note-preview';popup.hidden=true;
      popup.setAttribute('aria-label','我的笔记');
      popup.innerHTML='<div class="note-preview-header"><b>我的笔记</b><button type="button" class="note-close" aria-label="关闭笔记预览">&#215;</button></div><p class="personal-note-error" role="status" data-note-status></p><div class="note-preview-content"></div>';
      this.notePreview=popup;document.body.append(popup);
      const closeButton=popup.querySelector('button');
      const markerFor=target=>target.closest('button[data-note-ids]');
      const markerNotes=marker=>{
        const ids=new Set(marker.dataset.noteIds.split(' '));
        return this.marks.filter(mark=>mark.note && ids.has(mark.id)).sort((a,b)=>a.start-b.start || a.end-b.end);
      };
      passage.addEventListener('pointerover',event=>{
        if(event.pointerType!=='mouse' || event.buttons || this.notePreviewState?.pinned || this.noteDialog.open ||
          this.activeInk || window.getSelection()?.toString().trim())return;
        const marker=markerFor(event.target);
        const original=event.target.closest('.para-content > .para-text');
        if(!original || original.closest('.has-cloze,.is-blind'))return;
        if(marker) {this.showNotePreview(marker,markerNotes(marker),false);return;}
        if(this.mode!=='reading' || document.getElementById('lookup-popover')?.hidden===false ||
          document.getElementById('analysis-popover')?.hidden===false)return;
        const word=event.target.closest('.listen-token') || event.target.closest('.lookup-word')?.querySelector('.listen-token');
        if(!word)return;
        const label=original.closest('.para').id.replace('paragraph-',''),{start,end}=word.dataset;
        const notes=this.marks.filter(mark=>mark.note && mark.label===label && mark.start<Number(end) && mark.end>Number(start));
        this.showNotePreview(word.closest('.lookup-word')||word,notes,false);
      });
      passage.addEventListener('pointerout',event=>{
        const state=this.notePreviewState;
        if(state && !state.pinned && state.anchor.contains(event.target) && !state.anchor.contains(event.relatedTarget))this.closeNotePreview();
      });
      passage.addEventListener('click',event=>{
        const marker=markerFor(event.target);if(!marker)return;
        if(this.notePreviewState?.pinned && this.notePreviewState.anchor===marker){this.closeNotePreview();return;}
        window.getSelection()?.removeAllRanges();
        window.ReadingAnalysis?.close?.();window.ReadingLookup?.close?.();
        this.showNotePreview(marker,markerNotes(marker),true);
        if(event.detail===0 && !popup.hidden)closeButton.focus({preventScroll:true});
      });
      document.addEventListener('pointerdown',event=>{
        const state=this.notePreviewState;
        if(state && !popup.contains(event.target) && (!state.pinned || !state.anchor.contains(event.target)))this.closeNotePreview();
      },true);
      document.addEventListener('focusin',event=>{
        const state=this.notePreviewState;
        if(state?.pinned && !popup.contains(event.target) && !state.anchor.contains(event.target))this.closeNotePreview();
      });
      document.addEventListener('keydown',event=>{if(event.key==='Escape')this.closeNotePreview(true);});
      closeButton.addEventListener('click',()=>this.closeNotePreview(true));
      popup.addEventListener('click',event=>{
        const id=event.target.closest('button[data-note-remove]')?.dataset.noteRemove;
        if(id && this.notePreviewState?.pinned)this.deletePersonalNote(id,popup);
      });
      document.addEventListener('scroll',event=>{
        if(popup.contains(event.target))return;
        if(this.notePreviewState?.pinned)this.positionNotePreview();
        else this.closeNotePreview();
      },true);
    }

    showNotePreview(anchor,notes,pinned) {
      if(!notes.length || (this.notePreviewState?.anchor===anchor && this.notePreviewState.pinned===pinned))return;
      this.closeNotePreview();
      const popup=this.notePreview,original=anchor.closest('.para-text');
      const words=[...original.querySelectorAll('.listen-token')].filter(word=>notes.some(note=>
        note.start<Number(word.dataset.end) && note.end>Number(word.dataset.start)));
      const entries=notes.map(note=>{
        const entry=document.createElement('div');entry.className='note-preview-entry';
        const heading=document.createElement('div');heading.className='note-preview-entry-heading';
        const quote=document.createElement('q');quote.textContent=this.noteQuote(note);
        heading.append(quote);
        if(pinned) {
          const button=document.createElement('button');button.type='button';button.className='note-delete';
          button.textContent='删除笔记';button.dataset.noteRemove=note.id;
          heading.append(button);
        }
        const text=document.createElement('p');text.textContent=note.note;
        entry.append(heading,text);return entry;
      });
      popup.querySelector('[data-note-status]').textContent='';
      popup.querySelector('.note-preview-content').replaceChildren(...entries);
      popup.dataset.pinned=String(pinned);popup.setAttribute('role',pinned?'dialog':'tooltip');popup.hidden=false;
      if(pinned)anchor.setAttribute('aria-expanded','true');
      words.forEach(word=>word.classList.add('note-preview-target'));
      this.notePreviewState={anchor,words,pinned};this.positionNotePreview();
    }

    closeNotePreview(restoreFocus=false) {
      const state=this.notePreviewState;if(!state)return;
      this.notePreviewState=null;
      this.notePreview.hidden=true;
      state.words.forEach(word=>word.classList.remove('note-preview-target'));
      if(state.pinned) {
        state.anchor.setAttribute('aria-expanded','false');
        if(restoreFocus && state.anchor.isConnected)state.anchor.focus({preventScroll:true});
      }
    }

    positionNotePreview() {
      const state=this.notePreviewState;if(!state)return;
      const {anchor}=state,popup=this.notePreview,margin=8;
      if(!anchor.isConnected || !anchor.getClientRects().length || anchor.closest('.has-cloze,.is-blind')){this.closeNotePreview();return;}
      const rect=anchor.getBoundingClientRect(),reader=anchor.closest('.reader');
      if(rect.bottom<=0 || rect.top>=innerHeight || rect.right<=0 || rect.left>=innerWidth){this.closeNotePreview();return;}
      if(reader && getComputedStyle(reader).overflowY!=='visible') {
        const clip=reader.getBoundingClientRect();
        if(rect.bottom<=clip.top || rect.top>=clip.bottom){this.closeNotePreview();return;}
      }
      const box=popup.getBoundingClientRect(),below=rect.bottom+margin,above=rect.top-box.height-margin;
      popup.style.left=`${Math.max(margin,Math.min(rect.left,innerWidth-box.width-margin))}px`;
      popup.style.top=`${Math.max(margin,Math.min(below+box.height<=innerHeight-margin?below:above,innerHeight-box.height-margin))}px`;
    }

    setupPersonalNotes() {
      const dialog=document.createElement('dialog');dialog.className='personal-notes';dialog.setAttribute('aria-labelledby','personal-notes-title');
      dialog.innerHTML=`<div class="personal-notes-header"><h3 id="personal-notes-title">我的笔记</h3><button type="button" class="note-close" data-notes-close aria-label="关闭笔记">×</button></div>
        <div class="personal-notes-list"></div>
        <form class="personal-note-editor" hidden><blockquote class="personal-note-quote"></blockquote>
          <label for="personal-note-text">笔记内容</label><textarea id="personal-note-text" maxlength="2000" rows="5" placeholder="写下词义、理解或自己的例句…"></textarea>
          <p class="personal-note-error" role="status" data-note-status></p><div class="personal-note-actions"><button type="button" class="note-delete" data-note-remove hidden>删除笔记</button><button type="button" class="btn" data-note-cancel>取消</button><button type="submit" class="btn primary">保存笔记</button></div>
        </form>`;
      document.body.append(dialog);this.noteDialog=dialog;
      dialog.addEventListener('cancel',event=>{if(this.noteSaving)event.preventDefault();});
      dialog.querySelector('form').addEventListener('submit',event=>{event.preventDefault();this.savePersonalNote();});
      dialog.addEventListener('click',event=>{
        const button=event.target.closest('button');if(!button || this.noteSaving)return;
        if(button.hasAttribute('data-notes-close')){dialog.close();return;}
        if(button.hasAttribute('data-note-cancel')){this.noteFromList?this.showPersonalNotes():dialog.close();return;}
        if(button.dataset.noteRemove){
          this.deletePersonalNote(button.dataset.noteRemove,button.closest('.personal-note-editor,.personal-notes-list'));return;
        }
        const mark=this.marks.find(item=>item.id===(button.dataset.noteEdit||button.dataset.noteLocate));
        if(mark && button.dataset.noteEdit)this.editPersonalNote(mark,true);
        if(mark && button.dataset.noteLocate)this.locatePersonalNote(mark);
      });
      this.renderPersonalNotes();
    }

    noteQuote({label,start,end}) {
      return this.paragraphs.get(label)?.sentences.map(sentence=>plain(sentence.html)).join(' ').slice(start,end) || '';
    }

    renderPersonalNotes() {
      const list=this.noteDialog.querySelector('.personal-notes-list');
      const order=[...this.paragraphs.keys()];
      const marks=[...this.marks].sort((a,b)=>order.indexOf(a.label)-order.indexOf(b.label) || a.start-b.start || a.end-b.end);
      const notes=marks.filter(mark=>mark.note),spanKey=mark=>JSON.stringify([mark.label,mark.start,mark.end]);
      const noted=new Set(notes.map(spanKey)),unnoted=new Map();
      for(const mark of marks)if(mark.color && !noted.has(spanKey(mark)))unnoted.set(spanKey(mark),mark);
      const count=document.querySelector('[data-personal-note-count]');count.hidden=!notes.length;count.textContent=notes.length?String(notes.length):'';
      const row=mark=>`<li class="personal-note-item"><p class="personal-note-ref"><span>${esc(mark.label)}</span>${mark.color?`<i class="mark-dot ${esc(mark.color)}" aria-hidden="true"></i>`:''}<q>${esc(this.noteQuote(mark))}</q></p>
        ${mark.note?`<p class="personal-note-text">${esc(mark.note)}</p>`:''}
        <div class="personal-note-item-actions">${mark.note?`<button type="button" class="note-delete" data-note-remove="${esc(mark.id)}">删除笔记</button>`:''}<button type="button" class="btn" data-note-locate="${esc(mark.id)}">定位原文</button><button type="button" class="btn" data-note-edit="${esc(mark.id)}">${mark.note?'编辑':'添加笔记'}</button></div></li>`;
      const expanded=list.querySelector('details')?.open;
      list.innerHTML='<p class="personal-note-error" role="status" data-note-status></p>'+
        (notes.length?`<ul>${notes.map(row).join('')}</ul>`:'<p class="personal-note-empty">还没有笔记。选中文字后点「记笔记」，或给已有划线补写。</p>')+
        (unnoted.size?`<details ${expanded ?? !notes.length?'open':''}><summary>已有划线 · ${unnoted.size}</summary><ul>${[...unnoted.values()].map(row).join('')}</ul></details>`:'');
    }

    showPersonalNotes() {
      const dialog=this.noteDialog,list=dialog.querySelector('.personal-notes-list');
      this.closeNotePreview();
      dialog.querySelector('h3').textContent='我的笔记';
      dialog.querySelector('form').hidden=true;list.hidden=false;list.querySelector('[data-note-status]').textContent='';
      window.ReadingAnalysis?.close?.();window.ReadingLookup?.close?.();
      if(!dialog.open)dialog.showModal();else dialog.querySelector('[data-notes-close]').focus();
    }

    editPersonalNote(selection,fromList=false) {
      const {label,start,end}=selection;
      this.closeNotePreview();
      const linked=this.marks.filter(mark=>mark.label===label && mark.start===start && mark.end===end);
      const existing=fromList?selection:linked.find(mark=>mark.note)||linked.at(-1);
      this.noteDraft=existing?{id:existing.id}:{id:this.inkId(),label,start,end,color:'important'};
      this.noteFromList=fromList;
      const dialog=this.noteDialog,form=dialog.querySelector('form'),textarea=form.querySelector('textarea');
      dialog.querySelector('h3').textContent=existing?.note?'编辑笔记':'记笔记';
      form.querySelector('blockquote').textContent=this.noteQuote(selection);
      const remove=form.querySelector('[data-note-remove]');
      remove.hidden=!existing?.note;remove.dataset.noteRemove=existing?.note?existing.id:'';
      form.querySelector('[data-note-status]').textContent='';textarea.value=existing?.note||'';
      dialog.querySelector('.personal-notes-list').hidden=true;form.hidden=false;
      window.ReadingAnalysis?.close?.();window.ReadingLookup?.close?.();
      if(!dialog.open)dialog.showModal();textarea.focus();
    }

    savePersonalNote() {
      if(this.noteSaving || !this.noteDraft)return;
      const dialog=this.noteDialog,form=dialog.querySelector('form');
      const textarea=form.querySelector('textarea'),note=textarea.value.trim();
      if(!note){form.querySelector('[data-note-status]').textContent='请先写一点内容。';textarea.focus();return;}
      return this.writePersonalNote(this.noteDraft,note,form,()=>{
        this.noteFromList?this.showPersonalNotes():dialog.close();
      });
    }

    deletePersonalNote(id,surface) {
      if(!this.marks.some(mark=>mark.id===id && mark.note))return;
      return this.writePersonalNote({id},'',surface,()=>{
        if(surface===this.notePreview)return;
        if(surface.matches('form') && !this.noteFromList)this.noteDialog.close();
        else this.showPersonalNotes();
      });
    }

    async writePersonalNote(mark,note,surface,after) {
      if(this.noteSaving)return;
      const status=surface.querySelector('[data-note-status]'),textarea=surface.querySelector('textarea');
      const controls=[...(surface.closest('dialog')||surface).querySelectorAll('button:not(:disabled)')];
      const action=note?'保存':'删除';
      this.noteSaving=true;controls.forEach(button=>button.disabled=true);if(textarea)textarea.readOnly=true;
      status.textContent=`正在${action}…`;
      this.positionNotePreview();
      const task=this.markQueue.then(()=>this.postMarks('note',{mark,note}));
      this.markQueue=task.catch(()=>{});
      try {
        await task;
      } catch(error) {
        status.textContent=`${action}失败：${error.status===409?'文章已切换，请刷新后从「历史文章」重新打开这篇再试。':error.message}`;
        this.positionNotePreview();
        return;
      } finally {
        this.noteSaving=false;if(textarea)textarea.readOnly=false;controls.forEach(button=>button.disabled=false);
      }
      status.textContent='';after();
    }

    locatePersonalNote(mark) {
      this.noteDialog.close();
      const paragraph=document.getElementById(`paragraph-${mark.label}`);if(!paragraph)return;
      const words=[...paragraph.querySelectorAll('.para-text .listen-token')].filter(word=>Number(word.dataset.start)<mark.end && Number(word.dataset.end)>mark.start);
      const first=words.find(word=>word.getClientRects().length);
      (first||paragraph).scrollIntoView({block:'center',behavior:'smooth'});
      this.noteTarget?.forEach(word=>word.classList.remove('note-target'));
      clearTimeout(this.noteTargetTimer);this.noteTarget=words;
      words.forEach(word=>word.classList.add('note-target'));
      this.noteTargetTimer=setTimeout(()=>words.forEach(word=>word.classList.remove('note-target')),2000);
    }

    persist() {
      this.touched=true; this.state.updatedAt=Date.now();
      try { localStorage.setItem(this.key,JSON.stringify(this.state)); } catch {}
      clearTimeout(this.saveTimer);
      this.saveTimer=setTimeout(()=>{
        const body=JSON.stringify({sessionId:this.session.id,state:this.state});
        this.saveQueue=this.saveQueue.catch(()=>{}).then(async()=>{
          try {
            const response=await fetch('/api/listening-state',{method:'POST',headers:{'Content-Type':'application/json'},body});
            if(!response.ok) throw Error('save');
            this.saveStatus('听力进度已保存');
          } catch {this.saveStatus('已在本机暂存，恢复连接后会继续同步');}
        });
      },450);
    }

    async prepareSwitch() {
      await window.ArticlePractice?.prepareSwitch();
      this.request++;this.cancelWait();this.audio.pause();window.ReadingLookup?.stop?.();
      await this.markQueue;await this.inkQueue;
      if(this.inkPending.length || document.getElementById('mark-save-status')?.textContent)throw Error('还有标记或笔迹未保存，请先重试。');
      clearTimeout(this.saveTimer);this.remember(false);
      const response=await fetch('/api/listening-state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:this.session.id,state:this.state})});
      if(!response.ok)throw Error('听力进度未保存，请检查连接后重试。');
    }

    remember(save=true) {
      if(this.readingSpeakSid)return;
      if(this.active && this.track) {
        this.state.positions[this.active]=this.audio.currentTime;
        const word=[...this.track.words].reverse().find(item=>item.start<=this.audio.currentTime+0.03) || this.track.words[0];
        if(word)this.state.positionWords[this.active]=word.charStart;
        if(this.originalRecording)delete this.state.positionVoices[this.active];
        else this.state.positionVoices[this.active]=this.track.voice || defaultVoice;
        this.state.activeParagraph=this.active;
      }
      this.lastSaved=Date.now(); if(save)this.persist();
      else {this.state.updatedAt=Date.now();try{localStorage.setItem(this.key,JSON.stringify(this.state));}catch{}}
    }
    saveStatus(text) {document.getElementById('listening-save-status').textContent=text;}
    message(label,text) {this.panels.get(label)?.querySelector('.listen-message').replaceChildren(document.createTextNode(text));}
    cancelWait() {clearTimeout(this.timer);this.timer=null;}

    async manifest(label) {
      const voice=this.state.voice || defaultVoice,key=`${voice}:${label}`;
      if(!this.cache.has(key)) {
        const promise=(async()=>{
          const response=await fetch(`/api/listening?sessionId=${encodeURIComponent(this.session.id)}&paragraph=${encodeURIComponent(label)}&voice=${encodeURIComponent(voice)}`);
          const data=await response.json(); if(!response.ok)throw Error(data.error||'朗读暂不可用');
          if(this.originalRecording?data.kind!=='original-recording':data.voice!==voice)throw Error('音频来源不匹配，请重试。');return data;
        })();
        this.cache.set(key,promise); promise.catch(()=>{if(this.cache.get(key)===promise)this.cache.delete(key);});
      }
      return this.cache.get(key);
    }

    async load(label) {
      if(this.sourcePage)return false;
      if(this.active===label && this.track && (this.originalRecording || this.track.voice===this.state.voice)) return true;
      this.cancelWait(); this.audio.pause(); this.remember(); const request=++this.request;
      this.active=label; this.track=null; this.loading=label; this.ab=null; this.segmentEnd=null; this.nextStart=null; this.unit=0;
      this.clearHighlight(); this.message(label,this.originalRecording?'正在连接原站录音……':'正在准备 AI 朗读，首次播放需要片刻……'); this.updateControls();
      try {
        const manifest=await this.manifest(label); if(request!==this.request) return false;
        this.audio.src=manifest.audioUrl;
        await new Promise((resolve,reject)=>{
          const cleanup=()=>{clearTimeout(timeout);this.audio.removeEventListener('loadedmetadata',done);this.audio.removeEventListener('error',failed);};
          const done=()=>{cleanup();resolve();}; const failed=()=>{cleanup();reject(Error('音频加载失败，请重试。'));};
          const timeout=setTimeout(()=>{cleanup();reject(Error('音频载入超时，请重试。'));},15000);
          this.audio.addEventListener('loadedmetadata',done,{once:true});this.audio.addEventListener('error',failed,{once:true});this.audio.load();
        });
        if(request!==this.request) return false;
        this.track=manifest;this.loading='';
        if(!this.originalRecording && (this.state.positionVoices[label] || defaultVoice)!==manifest.voice) {
          const charStart=this.state.positionWords[label];
          const word=manifest.words.find(item=>item.charStart<=charStart && item.charEnd>charStart)
            || manifest.words.find(item=>item.charStart>=charStart);
          this.state.positions[label]=word?.start || 0;this.state.positionVoices[label]=manifest.voice;
        }
        this.punctuationUnits=this.makePunctuationUnits(label,manifest);this.punctuationUnit=0;
        this.audio.playbackRate=this.state.speed; this.audio.preservesPitch=true;
        this.message(label,'');this.updateControls();return true;
      } catch(error) {
        if(request===this.request) {this.track=null;this.loading='';this.message(label,error.message);this.updateControls();}
        return false;
      }
    }

    async play(label,at=null,options={}) {
      if(!await this.load(label))return;
      this.cancelWait(); this.nextStart=null;
      if(at===null)at=this.state.positions[label]||0;
      if(at>=this.audio.duration-0.1)at=0;
      const start=Math.max(0,Math.min(at,this.audio.duration));this.audio.currentTime=start;
      this.unit=this.sentenceIndex(this.audio.currentTime);this.segmentEnd=options.end??null;
      this.punctuationUnit=this.punctuationIndex(this.audio.currentTime);
      if(options.loop) {this.ab={a:start,b:options.end,enabled:true};this.segmentEnd=null;}
      this.updateHighlight();
      this.audio.playbackRate=this.state.speed;this.audio.preservesPitch=true;
      try {await this.audio.play();this.scheduleBoundary();this.message(label,'');this.remember();}
      catch {this.message(label,'请再点一次播放，允许浏览器开始播放音频。');}
    }

    async toggle(label) {
      if(this.active===label && (!this.audio.paused || this.timer)) {
        this.cancelWait();this.audio.pause();this.remember();this.message(label,'已暂停');this.updateControls();return;
      }
      const at=this.active===label && this.track ? (this.nextStart??this.audio.currentTime) : null;
      await this.play(label,at);
    }

    sentenceIndex(at) {
      if(!this.track)return 0;
      let index=0;this.track.sentences.forEach((s,i)=>{if(at>=s.start-0.03)index=i;});return index;
    }
    makePunctuationUnits(label,manifest) {
      const text=this.paragraphs.get(label).sentences.map(s=>plain(s.html)).join(' '),units=[];
      let first=manifest.words[0];
      manifest.words.forEach((word,index)=>{
        const next=manifest.words[index+1],chunk=text.slice(word.charStart,next?.charStart??text.length);
        const abbreviation=/^(?:(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc)\.|(?:[A-Za-z]\.)+)\s*$/i.test(chunk);
        const mark=[...chunk.matchAll(/[,;:!?，；：。！？—–.]/g)].find(match=>{
          const at=word.charStart+match.index;
          if(/[.,:]/.test(match[0]) && /\d/.test(text[at-1]||'') && /\d/.test(text[at+1]||''))return false;
          return match[0]!=='.' || !abbreviation;
        });
        if(mark || !next || next.sid!==word.sid) {
          units.push({start:first.start,end:word.end,nextStart:next?.start??null,mark:mark?.[0]||'句末'});
          first=next;
        }
      });return units;
    }
    punctuationIndex(at) {
      let index=0;this.punctuationUnits.forEach((unit,i)=>{if(at>=unit.start-0.001)index=i;});return index;
    }
    currentSid(label) {
      return this.active===label && this.track ? this.track.sentences[this.unit]?.sid : this.paragraphs.get(label).sentences[0]?.sid;
    }
    readingSpeakStatus(message='') {
      const status=document.getElementById('status');
      if(status)status.textContent=message;
    }

    updateSentenceSpeakButtons() {
      document.getElementById('passage')?.classList.toggle('reading-click-to-seek',this.mode==='reading' && !this.originalRecording && !!this.readingSpeakSid && !this.audio.paused);
      for(const btn of document.querySelectorAll('.sentence-speak[data-sentence-speak]')) {
        const sid=btn.dataset.sentenceSpeak;
        const loading=this.readingSpeakLoadingSid===sid;
        const playing=this.readingSpeakSid===sid && (!this.audio.paused || loading);
        btn.classList.toggle('is-loading',loading);
        btn.classList.toggle('is-playing',playing);
        btn.setAttribute('aria-pressed',String(playing));
        btn.setAttribute('aria-label',playing?'停止朗读本句':'朗读本句');
      }
    }

    toggleParagraphSpeakers(label) {
      if(this.mode!=='reading' || this.originalRecording)return;
      const node=document.getElementById(`paragraph-${label}`);if(!node)return;
      const enabled=!node.classList.contains('has-sentence-speakers');
      node.classList.toggle('has-sentence-speakers',enabled);
      const toggle=node.querySelector('[data-para-speak-toggle]');
      if(toggle) {
        toggle.setAttribute('aria-pressed',String(enabled));
        toggle.setAttribute('aria-label',`${enabled?'关闭':'开启'} ${label} 句子朗读小喇叭`);
      }
      if(!enabled && this.readingSpeakSid && this.paragraphs.get(label)?.sentences.some(s=>s.sid===this.readingSpeakSid)) {
        this.stopReadingSpeak();
      }
      document.body.classList.toggle('has-reading-speakers',!!document.querySelector('#passage .para.has-sentence-speakers'));
      this.syncToolbarHeight();this.renderMarkLines();this.renderInk();
    }

    stopReadingSpeak() {
      this.readingSpeakToken++;
      this.readingSpeakLoadingSid='';
      this.readingSpeakSid='';
      this.request++;
      this.cancelWait();this.ab=null;this.segmentEnd=null;this.nextStart=null;
      this.audio.pause();
      this.clearHighlight();
      this.updateSentenceSpeakButtons();
    }

    async toggleSentenceSpeak(label,sid) {
      if(this.mode!=='reading' || this.originalRecording)return;
      window.ReadingLookup?.close?.();window.ReadingLookup?.stop?.();
      if(this.readingSpeakSid===sid && (!this.audio.paused || this.readingSpeakLoadingSid===sid)) {
        this.stopReadingSpeak();return;
      }
      const token=++this.readingSpeakToken;
      this.readingSpeakSid=sid;this.readingSpeakLoadingSid=sid;
      this.readingSpeakStatus('');this.updateSentenceSpeakButtons();
      const ok=await this.load(label);
      if(token!==this.readingSpeakToken)return;
      this.readingSpeakLoadingSid='';
      if(!ok || this.mode!=='reading') {
        const msg=this.panels.get(label)?.querySelector('.listen-message')?.textContent || '朗读暂不可用，请重试。';
        this.readingSpeakSid='';this.updateSentenceSpeakButtons();
        if(!ok)this.readingSpeakStatus(msg);
        return;
      }
      const sentence=this.track.sentences.find(s=>s.sid===sid);
      if(!sentence) {
        this.readingSpeakSid='';this.updateSentenceSpeakButtons();
        this.readingSpeakStatus('未找到该句语音时间点。');return;
      }
      this.ab=null;await this.play(label,sentence.start,{end:sentence.end+0.04,loop:false});
      if(token!==this.readingSpeakToken)return;
      if(this.audio.paused) {
        const msg=this.panels.get(label)?.querySelector('.listen-message')?.textContent || '';
        this.readingSpeakSid='';
        if(msg)this.readingSpeakStatus(msg);
      }
      this.updateSentenceSpeakButtons();
    }

    shouldSeekOnWordClick(wordEl) {
      if(this.mode!=='reading' || this.originalRecording || !this.readingSpeakSid || this.audio.paused)return false;
      const para=wordEl?.closest?.('.para');
      return !!para?.classList.contains('has-sentence-speakers');
    }

    async seekReadingWord(label,sid,charStart) {
      if(this.mode!=='reading' || this.originalRecording || !this.readingSpeakSid || this.audio.paused)return;
      const targetSid=sid || this.readingSpeakSid;
      const token=++this.readingSpeakToken;
      this.readingSpeakSid=targetSid;this.readingSpeakLoadingSid=targetSid;
      this.readingSpeakStatus('');this.updateSentenceSpeakButtons();
      const ok=await this.load(label);
      if(token!==this.readingSpeakToken)return;
      this.readingSpeakLoadingSid='';
      if(!ok || this.mode!=='reading') {
        this.readingSpeakSid='';this.updateSentenceSpeakButtons();return;
      }
      const word=this.track.words.find(w=>w.charStart<=charStart && w.charEnd>charStart) || this.track.words.find(w=>w.charStart>=charStart);
      const sentence=this.track.sentences.find(s=>s.sid===(word?.sid || targetSid));
      if(!word || !sentence) {
        this.readingSpeakSid='';this.updateSentenceSpeakButtons();return;
      }
      this.readingSpeakSid=sentence.sid;
      this.ab=null;await this.play(label,word.start,{end:sentence.end+0.04,loop:false});
      if(token!==this.readingSpeakToken)return;
      if(this.audio.paused)this.readingSpeakSid='';
      this.updateSentenceSpeakButtons();
    }

    async playSentence(label,sid,loop=false) {
      if(this.originalRecording)return;
      if(!await this.load(label))return;
      const sentence=this.track.sentences.find(s=>s.sid===sid);if(!sentence)return;
      this.ab=null;await this.play(label,sentence.start,{end:sentence.end+0.04,loop});
    }
    async stepSentence(direction,label) {
      if(this.originalRecording)return;
      if(!await this.load(label))return;
      if(!this.track.sentences.length)return;
      let next=this.unit+direction;
      if(next<0 || next>=this.track.sentences.length) {
        const labels=[...this.paragraphs.values()].filter(p=>p.sentences.length && this.panels.has(p.label)).map(p=>p.label);
        const adjacent=labels[labels.indexOf(label)+direction];
        if(adjacent) {
          if(!await this.load(adjacent) || !this.track.sentences.length)return;
          label=adjacent;next=direction<0?this.track.sentences.length-1:0;
        }
      }
      this.unit=Math.max(0,Math.min(next,this.track.sentences.length-1));
      this.ab=null;await this.play(label,this.track.sentences[this.unit].start);
    }
    async seekWord(label,charStart) {
      if(this.originalRecording)return;
      if(!await this.load(label))return;
      const word=this.track.words.find(w=>w.charStart<=charStart && w.charEnd>charStart) || this.track.words.find(w=>w.charStart>=charStart);
      if(word) {this.ab=null;await this.play(label,word.start);}
    }

    frame() {
      cancelAnimationFrame(this.raf);
      const tick=()=>{
        if(this.audio.paused)return;
        this.reachedEnd(); this.updateHighlight();
        if(!this.audio.paused)this.raf=requestAnimationFrame(tick);
      };this.raf=requestAnimationFrame(tick);
    }

    scheduleBoundary() {
      clearTimeout(this.boundaryTimer);this.boundaryTimer=null;
      const boundary=this.ab?.enabled?this.ab.b:this.segmentEnd;
      if(this.audio.paused || !Number.isFinite(boundary))return;
      const delay=Math.max(10,(boundary-this.audio.currentTime)/(this.audio.playbackRate||1)*1000);
      this.boundaryTimer=setTimeout(()=>{
        this.boundaryTimer=null;if(this.audio.paused)return;
        this.reachedEnd();this.scheduleBoundary();
      },delay);
    }

    reachedEnd(ended=false) {
      if(!this.track)return;
      const at=this.audio.currentTime;
      if(this.ab?.enabled) {
        if(ended || at>=this.ab.b) {
          this.audio.currentTime=this.ab.a;this.unit=this.sentenceIndex(this.ab.a);
          if(ended)this.audio.play().catch(()=>{});else this.scheduleBoundary();
        }
        return;
      }
      if(this.segmentEnd!==null) {
        if(ended || at>=this.segmentEnd) {
          const end=this.segmentEnd;this.segmentEnd=null;this.audio.pause();
          this.audio.currentTime=Math.min(end,this.audio.duration);this.message(this.active,'选定内容已播放完，可手动重听。');
        } return;
      }
      if(this.originalRecording || this.state.flow==='paragraph') {
        this.unit=this.sentenceIndex(at);if(ended)this.message(this.active,'本段播放完成。');return;
      }
      if(this.state.flow==='punctuation') {
        this.unit=this.sentenceIndex(at);
        const unit=this.punctuationUnits[this.punctuationUnit];if(!unit)return;
        const stop=unit.nextStart===null?unit.end:Math.min(unit.end+0.02,unit.nextStart-0.001);
        if(!ended && at<stop)return;
        this.audio.pause();this.audio.currentTime=Math.min(stop,this.audio.duration);
        this.nextStart=unit.nextStart;
        this.message(this.active,unit.nextStart===null?'本段播放完成。':`已停在标点 ${unit.mark} 后，点“继续”听下一小段。`);
        this.remember();this.updateControls();return;
      }
      const sentence=this.track.sentences[this.unit];if(!sentence)return;
      if(!ended && at<sentence.end+0.02)return;
      this.audio.pause();this.audio.currentTime=Math.min(sentence.end+0.02,this.audio.duration);
      const next=this.state.flow==='repeat'?sentence:this.track.sentences[this.unit+1];
      if(!next) {this.message(this.active,'本段播放完成。');this.remember();return;}
      this.nextStart=next.start;
      if(this.state.flow==='pause') {this.message(this.active,'已停在句末，点“继续播放”听下一句。');this.updateControls();return;}
      const label=this.active,delay=this.state.flow==='repeat'?Math.max(0.35,this.state.gap):this.state.gap;
      this.message(label,`${this.state.flow==='repeat'?'单句循环':'跟读停顿'}：${delay} 秒后继续，可点击暂停。`);
      this.timer=setTimeout(()=>{this.timer=null;this.play(label,next.start);},delay*1000);this.updateControls();
    }

    clearHighlight() {
      document.querySelectorAll('.word-now,.listen-active').forEach(el=>el.classList.remove('word-now','listen-active'));
      this.lastWord=null;this.lastSid=null;
    }
    updateHighlight() {
      if(this.originalRecording){this.clearHighlight();return;}
      if(!this.track || this.state.highlight==='off') {this.clearHighlight();return;}
      const at=this.audio.currentTime,words=this.track.words;
      const word=words.find(w=>at>=w.start && at<w.end);
      const sid=this.track.sentences[this.unit]?.sid;
      if(this.lastSid!==sid) {
        document.querySelectorAll('.listen-active').forEach(el=>el.classList.remove('listen-active'));
        const el=document.getElementById(sid);if(el) {
          el.classList.add('listen-active');
          if(this.state.autoScroll && !el.closest('.is-blind'))el.scrollIntoView({behavior:'smooth',block:'nearest'});
        }
        this.lastSid=sid;
      }
      const key=this.state.highlight==='word' && word?`${word.charStart}`:'';
      if(this.lastWord!==key) {
        document.querySelectorAll('.word-now').forEach(el=>el.classList.remove('word-now'));
        if(key) for(const el of this.panels.get(this.active).parentElement.querySelector('.para-text').querySelectorAll('.listen-token'))
          if(Number(el.dataset.start)<word.charEnd && Number(el.dataset.end)>word.charStart)el.classList.add('word-now');
        this.lastWord=key;
      }
    }

    updateControls() {
      document.getElementById('passage').classList.toggle('click-to-listen',this.mode==='listening' && !this.originalRecording && !this.audio.paused);
      document.getElementById('passage').classList.toggle('reading-click-to-seek',this.mode==='reading' && !this.originalRecording && !!this.readingSpeakSid && !this.audio.paused);
      const selectionStop=document.querySelector('#listen-selection [data-selection-stop]');
      if(selectionStop)selectionStop.classList.toggle('hidden',this.audio.paused && !this.timer);
      for(const [label,panel] of this.panels) {
        const active=this.active===label, ready=active && !!this.track;
        const play=panel.querySelector('[data-act=play]');
        play.disabled=active && this.loading===label && !ready;
        const running=active && (!this.audio.paused || this.timer),caption=running?'暂停':active && this.nextStart!==null?'继续':'播放';
        play.innerHTML=`${icon(running?'pause':'play')}<span>${caption}</span>`;
        play.setAttribute('aria-label',`${label} ${caption}`);play.classList.toggle('is-playing',running);
        const seek=panel.querySelector('.listen-seek');seek.disabled=!ready;
        if(ready) {
          const max=Number.isFinite(this.audio.duration)&&this.audio.duration>0?this.audio.duration:1;
          seek.max=max;seek.value=this.audio.currentTime;
          seek.style.setProperty('--seek-pct',`${Math.max(0,Math.min(100,(this.audio.currentTime/max)*100))}%`);
        } else {
          seek.style.setProperty('--seek-pct','0%');
        }
        const at=ready?this.audio.currentTime:this.state.positions[label]||0;
        panel.querySelector('.listen-time').textContent=ready?`${time(at)} / ${time(this.audio.duration)}`:time(at);
        panel.querySelector('.ab-status').textContent=active && this.ab?`A ${time(this.ab.a)}${this.ab.b!=null?` — B ${time(this.ab.b)}${this.ab.enabled?' · 循环中':''}`:' · 请设 B'}`:'A–B 未设置';
        panel.querySelector('[data-act=favorite]').innerHTML=`${icon('bookmark')}<span>${this.state.favorites.includes(this.currentSid(label))?'已收藏 · 点击移除':'收藏听不清的句子'}</span>`;
      }
    }

    async handleAction(event,label) {
      const button=event.target.closest('[data-act]');if(!button)return;
      const action=button.dataset.act;
      if(action==='play')return this.toggle(label);
      if(action==='cloze')return this.toggleCloze(label);
      if(action.startsWith('cloze-'))return this.clozeAction(label,action);
      if(action==='previous' || action==='next')return this.stepSentence(action==='previous'?-1:1,label);
      if(action==='sentence')return this.playSentence(label,this.currentSid(label));
      if(action==='favorite')return this.toggleFavorite(label,this.currentSid(label));
      if(action==='blind')return this.setBlind(label,!document.getElementById(`paragraph-${label}`).classList.contains('is-blind'));
      if(action==='show-text')return this.setBlind(label,false);
      if(action==='reveal-sentence') {
        const p=this.paragraphs.get(label),s=p.sentences.find(s=>s.sid===this.currentSid(label))||p.sentences[0];
        const reveal=document.getElementById(`paragraph-${label}`).querySelector('.blind-reveal');
        reveal.textContent=plain(s.html);reveal.classList.remove('hidden');return;
      }
      if(action==='clear-ab') {this.ab=null;this.segmentEnd=null;this.updateControls();return;}
      if(action==='set-a' || action==='set-b') {
        if(!await this.load(label))return;
        if(action==='set-a') {this.ab={a:this.audio.currentTime,b:null,enabled:false};this.segmentEnd=null;}
        else if(!this.ab || this.audio.currentTime<=this.ab.a+0.15)this.message(label,'先设 A 起点，再向后播放或拖动进度，设置 B 终点。');
        else {this.ab.b=this.audio.currentTime;this.ab.enabled=true;await this.play(label,this.ab.a);}
        this.updateControls();return;
      }

    }

    handleChange(event,label) {
      const clozeSetting=event.target.dataset.clozeSetting;
      if(clozeSetting && label) {
        const value=event.target.value,d=this.clozeDraft(label);
        if(clozeSetting==='kind' && clozeKinds.includes(value))d.kind=value;
        if(clozeSetting==='scope' && clozeScopes.includes(value))d.scope=value;
        if(clozeSetting==='targetSid' && this.paragraphs.get(label).sentences.some(s=>s.sid===value))d.targetSid=value;
        this.renderCloze(label);this.persist();return;
      }
      if(event.target.matches('.cloze-hover-toggle')) {
        this.clozeDraft(label).hoverAnswers=event.target.checked;
        this.hideClozePeek();this.persist();return;
      }
      const setting=event.target.dataset.setting;
      if(setting) {
        const value=event.target.type==='checkbox'?event.target.checked:event.target.value;
        if(setting==='voice' && value!==this.state.voice) {
          this.request++;this.cancelWait();this.audio.pause();this.remember();
          if(this.loading)this.message(this.loading,'');this.loading='';this.track=null;
          this.ab=null;this.segmentEnd=null;this.nextStart=null;this.clearHighlight();
          if(this.active)this.message(this.active,'已切换发音人，点击播放继续。');
          window.ReadingLookup?.stop?.();
        }
        this.state[setting]=['speed','gap'].includes(setting)?Number(value):value;
        if(setting==='flow') {this.cancelWait();this.segmentEnd=null;this.ab=null;this.nextStart=null;if(this.track){this.unit=this.sentenceIndex(this.audio.currentTime);this.punctuationUnit=this.punctuationIndex(this.audio.currentTime);}}
        this.syncSettings();this.updateControls();this.persist();
      }

    }

    setBlind(label,hidden) {
      this.hideClozePeek();
      const node=document.getElementById(`paragraph-${label}`);node.classList.toggle('is-blind',hidden);
      this.positionNotePreview();
      node.querySelector('.blind-reveal').classList.add('hidden');
      this.panels.get(label).querySelector('[data-act=blind]').innerHTML=`${icon('eye')}<span>${hidden?'显示本段原文':'隐藏原文 · 盲听'}</span>`;
    }

    toggleFavorite(label,sid) {
      if(!sid)return;const index=this.state.favorites.indexOf(sid);
      if(index>=0)this.state.favorites.splice(index,1);else this.state.favorites.push(sid);
      this.renderFavorites();this.updateControls();this.persist();
    }
    renderFavorites() {
      const drawer=document.getElementById('listen-favorites');if(!drawer)return;
      drawer.querySelector('summary').textContent=`听不清收藏（${this.state.favorites.length}）`;
      drawer.querySelector('.listen-favorite-list').innerHTML=this.state.favorites.map(sid=>{
        const p=[...this.paragraphs.values()].find(p=>p.sentences.some(s=>s.sid===sid));if(!p)return '';
        const s=p.sentences.find(s=>s.sid===sid);
        return `<div class="listen-favorite-item"><div class="listen-badge">${esc(p.label)}</div><p>${esc(plain(s.html))}</p><button class="btn" data-sid="${esc(sid)}" data-action="play">▶ 重听</button><button class="btn" data-sid="${esc(sid)}" data-action="repeat">循环这句</button><button class="btn" data-sid="${esc(sid)}" data-action="remove">移出收藏</button></div>`;
      }).join('')||'<p class="listen-tip">遇到听不清的句子，点击该段的“这句没听清”，之后在这里集中重听。</p>';
    }

    wireSelection() {
      const actions=document.createElement('div');actions.className='listen-selection hidden';actions.id='listen-selection';
      actions.setAttribute('role','toolbar');actions.setAttribute('aria-label','选中文字操作');
      const colors=Object.entries(markColors),dot=color=>`<i class="mark-dot ${color}" aria-hidden="true"></i>`;
      actions.innerHTML=`<div class="selection-marks" role="group" aria-label="标记选中文字">
        ${colors.slice(0,3).map(([color,label])=>`<button class="mark-action" data-mark="${color}" title="标记${label}">${dot(color)}${label}</button>`).join('')}
        <button class="mark-action" data-mark-palette aria-expanded="false" aria-controls="selection-palette">更多颜色</button>
        <button class="mark-action" data-mark="remove" title="清除选中范围内的标记">清除标记</button></div>
        <button type="button" class="btn selection-note" data-selection-note>记笔记</button>
        <button type="button" class="mark-action selection-anki" data-selection-anki title="加入 Anki" hidden>${icon('anki')}<span>加入 Anki</span></button>
        <div class="selection-audio"><button class="btn" data-loop="false">播放选中内容</button><button class="btn primary" data-loop="true">循环选中内容</button><button class="btn hidden" data-selection-stop>停止</button></div>
        <div class="selection-palette hidden" id="selection-palette" role="group" aria-label="更多划线颜色">${colors.slice(3).map(([color,label])=>`<button class="mark-action" data-mark="${color}">${dot(color)}${label}</button>`).join('')}</div>
        <span class="selection-anki-status" role="status"></span>`;
      document.body.append(actions);
      const palette=actions.querySelector('.selection-palette'),paletteButton=actions.querySelector('[data-mark-palette]');
      const cardButton=actions.querySelector('[data-selection-anki]'),cardStatus=actions.querySelector('.selection-anki-status');
      let selectionTimer=null,toolbarSelection=null,interacting=false,selectionRect=null;
      let cardKey='',cardVersion=0;
      const setPalette=open=>{palette.classList.toggle('hidden',!open);paletteButton.setAttribute('aria-expanded',String(open));};
      const hide=()=>{actions.classList.add('hidden');setPalette(false);};
      const clearSelection=()=>{clearTimeout(selectionTimer);window.getSelection()?.removeAllRanges();this.selection=null;toolbarSelection=null;interacting=false;hide();};
      this.clearSelection=clearSelection;
      const position=()=>{
        const rect=selectionRect,tip=actions.getBoundingClientRect();if(!rect)return;
        const toolbar=document.getElementById('listening-toolbar').getBoundingClientRect();
        const minTop=toolbar.bottom>0 && toolbar.top<rect.bottom ? Math.max(8,toolbar.bottom+8) : 8;
        const above=rect.top-tip.height-8;
        actions.style.left=`${Math.max(8,Math.min(rect.left+(rect.width-tip.width)/2,innerWidth-tip.width-8))}px`;
        actions.style.top=`${Math.max(minTop,Math.min(above>=minTop?above:rect.bottom+8,innerHeight-tip.height-8))}px`;
      };
      const rememberSelection=()=>{interacting=true;if(this.selection)toolbarSelection={...this.selection};};
      actions.addEventListener('pointerdown',rememberSelection);
      actions.addEventListener('touchstart',rememberSelection,{passive:true});
      actions.addEventListener('mousedown',event=>event.preventDefault());
      const setCardState=(state='',detail='')=>{
        const done=state==='added'||state==='duplicate';
        const label={saving:'正在加入…',added:'已加入 Anki',duplicate:'已在 Anki 中'}[state] || '加入 Anki';
        cardButton.dataset.state=state;
        cardButton.setAttribute('aria-disabled',String(done||state==='saving'));
        cardButton.title=detail&&done?`${label} · ${detail}`:label;
        cardButton.innerHTML=`${icon(done?'check':'anki')}<span>${label}</span>`;
        cardStatus.textContent=state==='error'?detail:'';
      };
      const phraseFrom=tokens=>{
        if(this.mode!=='reading' || !window.ReadingLookup?.saveCard)return null;
        const first=tokens[0],last=tokens.at(-1),sid=first.dataset.sid;
        const sentence=first.closest('.sentence[id]');
        if(!sentence || last.dataset.sid!==sid || !sentence.contains(last))return null;
        const sentenceTokens=sentence.querySelectorAll('.listen-token');
        if(tokens.length>1 && first===sentenceTokens[0] && last===sentenceTokens[sentenceTokens.length-1])return null;
        const range=document.createRange();range.setStart(first.firstChild,0);range.setEnd(last.firstChild,last.firstChild.length);
        const word=range.toString().trim().replace(/\s+/g,' ');
        if(word.length>100 || word.split(' ').length>10 || !/^[A-Za-z]+(?:['’-][A-Za-z]+)*(?: [A-Za-z]+(?:['’-][A-Za-z]+)*)*$/.test(word))return null;
        return {sessionId:this.session.id,word,sid};
      };
      const updateSelection=()=>{
        if(this.noteDialog.open || this.activeTextEditor){hide();return;}
        const selection=window.getSelection();
        if(!selection?.rangeCount || !selection.toString().trim()){
          if(!interacting){this.selection=null;hide();}return;
        }
        const range=selection.getRangeAt(0),parent=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement;
        const original=parent?.closest('.para-content > .para-text');
        if(!original || !original.contains(range.endContainer)){if(!interacting){this.selection=null;hide();}return;}
        const rangeStart=range.cloneRange(),rangeEnd=range.cloneRange();rangeStart.collapse(true);rangeEnd.collapse(false);
        const selected=[...original.querySelectorAll('.listen-token')].filter(el=>{
          const text=el.firstChild;if(text?.nodeType!==Node.TEXT_NODE || !text.length)return false;
          const start=document.createRange(),end=document.createRange();
          start.setStart(text,0);start.collapse(true);end.setStart(text,text.length);end.collapse(true);
          return start.compareBoundaryPoints(Range.START_TO_START,rangeEnd)<0 && end.compareBoundaryPoints(Range.START_TO_START,rangeStart)>0;
        });
        if(!selected.length){if(!interacting){this.selection=null;hide();}return;}
        const card=phraseFrom(selected),key=card?`${card.sid}:${card.word}`:'';
        this.selection={label:original.closest('.para').id.replace('paragraph-',''),start:Number(selected[0].dataset.start),end:Number(selected.at(-1).dataset.end),card};
        cardButton.hidden=!card;
        if(key!==cardKey){cardKey=key;cardVersion++;setCardState();}
        actions.classList.remove('hidden');
        const visible=[...range.getClientRects()].filter(rect=>rect.width && rect.height && rect.bottom>0 && rect.top<innerHeight);
        selectionRect=visible.at(-1)||range.getBoundingClientRect();position();this.updateControls();
      };
      const scheduleSelection=()=>{clearTimeout(selectionTimer);selectionTimer=setTimeout(updateSelection,80);};
      document.getElementById('passage').addEventListener('mouseup',updateSelection);
      document.addEventListener('selectionchange',scheduleSelection);
      document.addEventListener('touchend',scheduleSelection,{passive:true});
      document.addEventListener('scroll',hide,true);
      window.addEventListener('resize',hide);
      document.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
      document.addEventListener('pointerdown',event=>{if(!actions.contains(event.target)){interacting=false;toolbarSelection=null;hide();}});
      actions.addEventListener('click',async event=>{
        const button=event.target.closest('button'),selection=toolbarSelection||this.selection;if(!button || !selection)return;
        if(button===paletteButton){setPalette(palette.classList.contains('hidden'));position();return;}
        if(button.hasAttribute('data-selection-note')){clearSelection();this.editPersonalNote(selection);return;}
        if(button===cardButton){
          if(!selection.card || this.mode!=='reading' || cardButton.getAttribute('aria-disabled')!=='false')return;
          const version=cardVersion;
          setCardState('saving');position();
          try {
            const data=await window.ReadingLookup.saveCard(selection.card);
            if(version===cardVersion && this.mode==='reading'){
              setCardState(data.status,data.deck?.replaceAll('::',' › ')||'');
              if(data.status==='added' && data.audioAdded===false)cardStatus.textContent='发音待补';
              position();
            }
          } catch(error) {
            if(version===cardVersion && this.mode==='reading'){
              setCardState('error',error.message || '暂时无法加入 Anki，请重试。');position();
            }
          }
          return;
        }
        if(button.dataset.mark) {
          const {label,start,end}=selection;
          if(button.dataset.mark==='remove')this.removeMarks(label,start,end);
          else this.addMark(label,start,end,button.dataset.mark);
          clearSelection();
          return;
        }
        if(button.hasAttribute('data-selection-stop')) {
          this.cancelWait();this.ab=null;this.segmentEnd=null;this.nextStart=null;this.audio.pause();
          this.message(this.active,'选中内容已停止，可重新选择或播放。');this.remember();this.updateControls();return;
        }
        const {label,start,end}=selection;if(!await this.load(label))return;
        const first=this.track.words.find(w=>w.charEnd>start),last=[...this.track.words].reverse().find(w=>w.charStart<end);
        if(first && last) {
          const next=this.track.words[this.track.words.indexOf(last)+1];
          const endAt=Math.max(last.start+0.01,Math.min(last.end,next?next.start-0.025:Infinity));
          this.ab=null;await this.play(label,first.start,{end:endAt,loop:button.dataset.loop==='true'});
        }
      });
    }

    inkStatus(message,retry=false) {
      const status=this.toolbar.querySelector('.ink-status');
      status.querySelector('span').textContent=message;
      status.querySelector('button').classList.toggle('hidden',!retry);
    }

    async requestInk(url,options) {
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
      try {
        const response=await fetch(url,{...options,signal:controller.signal});
        if(response.status===304)return null;
        const data=await response.json();
        if(!response.ok || !Array.isArray(data.strokes))throw Object.assign(Error(data.error||'笔迹请求失败'),{status:response.status});
        return {strokes:data.strokes,tag:response.headers.get('ETag')||''};
      } finally {clearTimeout(timer);}
    }

    async loadInk() {
      if(this.inkLoading || this.activeInk || this.inkPending.length)return;
      const initial=!this.inkLoaded,epoch=this.inkEpoch;
      // A read that began before a local edit cannot replace the drawing after that edit saves.
      const canApply=()=>epoch===this.inkEpoch && !this.activeInk && !this.inkPending.length;
      this.inkLoading=true;
      try {
        const snapshot=await this.requestInk(`/api/reading-ink?sessionId=${encodeURIComponent(this.session.id)}`,{
          cache:'no-store',headers:this.inkTag?{'If-None-Match':this.inkTag}:{}
        });
        if(!canApply())return;
        if(initial || this.inkSyncError)this.inkStatus('');
        this.inkSyncError=false;
        if(!snapshot)return;
        this.inkTag=snapshot.tag;
        if(initial) {
          this.inkUndo=snapshot.strokes.map(stroke=>({before:[],after:[stroke]}));
          this.inkLoaded=true;
        }
        if(initial || JSON.stringify(this.inkStrokes)!==JSON.stringify(snapshot.strokes)) {
          this.inkStrokes=snapshot.strokes;this.renderInk();
        }
      } catch(error) {
        if(!canApply())return;
        this.inkSyncError=true;
        if(error.status===409)this.inkStatus('文章已切换，刷新页面可继续同步笔迹。');
        else if(initial)this.inkStatus('笔迹读取失败，暂时无法涂鸦。',true);
        else this.inkStatus('笔迹同步暂时中断，连接恢复后会重试。');
      } finally {this.inkLoading=false;}
    }

    wireInkSync() {
      let timer;
      const sync=()=>{if(!document.hidden)this.loadInk();};
      const pause=()=>clearInterval(timer);
      const resume=()=>{
        pause();if(document.hidden)return;
        sync();timer=setInterval(sync,inkSyncInterval);
      };
      document.addEventListener('visibilitychange',resume);
      window.addEventListener('pageshow',resume);
      window.addEventListener('pagehide',pause);
      window.addEventListener('online',()=>{if(this.inkPending.length)this.flushInk();else sync();});
      resume();
    }

    flushInk() {
      if(this.inkFlushing)return this.inkQueue;
      this.inkFlushing=true;
      this.inkQueue=(async()=>{
        while(this.inkPending.length) {
          try {
            await this.requestInk('/api/reading-ink',{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({sessionId:this.session.id,...this.inkPending[0]})});
            this.inkPending.shift();
          } catch(error) {
            this.inkStatus(error.status===409?'笔迹尚未保存，请切回本篇后重试。':'笔迹尚未保存，请检查连接后重试。',true);return;
          }
        }
        this.inkStatus('');
      })().finally(()=>{this.inkFlushing=false;});
      return this.inkQueue;
    }

    queueInk(action,detail) {
      this.inkEpoch++;
      this.inkPending.push({action,...detail});
      return this.flushInk();
    }

    inkAnchor(stroke) {
      if(stroke.anchorMode==='question') {
        const paper=this.questionPaper;
        if(paper?.dataset.inkAnchor!==stroke.anchor)return null;
        return stroke.anchorPart==='paper'?paper:paper.querySelector(`[data-ink-part="${stroke.anchorPart}"]`);
      }
      return stroke.anchor==='passage'?document.getElementById('passage'):document.getElementById(`paragraph-${stroke.anchor}`);
    }

    inkOrigin(stroke) {
      const anchor=this.inkAnchor(stroke);if(!anchor)return null;
      const rect=anchor.getBoundingClientRect();
      if(stroke.anchorMode==='question' && !rect.width)return null;
      if(stroke.anchorMode==='word') {
        const word=anchor.querySelector(`.para-content > .para-text .listen-token[data-start="${stroke.anchorWord}"]`);
        const target=word?.getBoundingClientRect();
        if(target?.width && target?.height)return {left:target.left,top:target.top,width:rect.width};
        return {left:rect.left+(stroke.anchorFallback?.[0]||0),top:rect.top+(stroke.anchorFallback?.[1]||0),width:rect.width};
      }
      return {left:rect.left,top:rect.top,width:rect.width};
    }

    inkScreenPoints(stroke,cachedOrigin=null) {
      const origin=cachedOrigin || this.inkOrigin(stroke);if(!origin)return [];
      const scale=!stroke.anchorMode || stroke.anchorMode==='question'?origin.width:1;
      return stroke.points.map(point=>[origin.left+point[0]*scale,origin.top+point[1],point[2]]);
    }

    inkLayerFor(stroke) {return stroke.anchorMode==='question'?this.questionInkLayer:this.inkLayer;}

    inkPath(stroke,cachedOrigin=null,cachedBase=null) {
      const base=cachedBase || this.inkLayerFor(stroke).getBoundingClientRect();
      const points=this.inkScreenPoints(stroke,cachedOrigin).map(([x,y,pressure])=>[x-base.left,y-base.top,pressure]);
      if(!points.length)return '';
      const pair=point=>`${point[0].toFixed(2)} ${point[1].toFixed(2)}`;
      const penRadius=pressure=>stroke.width*(Number.isFinite(pressure)?Math.max(.3,Math.min(1.4,pressure*1.6)):.8)/2;
      if(stroke.kind==='pen' && points.length<=2 && points.every(point=>point[0]===points[0][0] && point[1]===points[0][1])) {
        const [x,y,pressure]=points[0],radius=penRadius(pressure),r=radius.toFixed(2);
        return `M ${pair([x-radius,y])} A ${r} ${r} 0 1 0 ${pair([x+radius,y])} A ${r} ${r} 0 1 0 ${pair([x-radius,y])} Z`;
      }
      if(stroke.kind==='pen' && points.some(point=>Number.isFinite(point[2])) && points.length>1) {
        const smooth=points.map((pt,idx)=>{
          const p0=points[Math.max(0,idx-1)][2],p1=pt[2],p2=points[Math.min(points.length-1,idx+1)][2];
          return (Number.isFinite(p0)&&Number.isFinite(p1)&&Number.isFinite(p2))?p0*.25+p1*.5+p2*.25:p1;
        });
        const left=[],right=[];
        let lastUx=0,lastUy=1;
        points.forEach((point,index)=>{
          const previous=points[Math.max(0,index-1)],next=points[Math.min(points.length-1,index+1)];
          const dx=next[0]-previous[0],dy=next[1]-previous[1],length=Math.hypot(dx,dy);
          let ux=lastUx,uy=lastUy;
          if(length>0.01){ux=-dy/length;uy=dx/length;lastUx=ux;lastUy=uy;}
          const radius=penRadius(smooth[index]),nx=ux*radius,ny=uy*radius;
          left.push([point[0]+nx,point[1]+ny]);right.push([point[0]-nx,point[1]-ny]);
        });
        const curve=(pts,firstCmd)=>{
          if(pts.length<=2)return `${firstCmd} ${pts.map(pair).join(' L ')}`;
          let out=`${firstCmd} ${pair(pts[0])}`;
          for(let i=1;i<pts.length-1;i++) {
            const mid=[(pts[i][0]+pts[i+1][0])/2,(pts[i][1]+pts[i+1][1])/2];
            out+=` Q ${pair(pts[i])} ${pair(mid)}`;
          }
          return `${out} L ${pair(pts.at(-1))}`;
        };
        return `${curve(left,'M')} ${curve(right.reverse(),'L')} Z`;
      }
      if(points.length===1)return `M ${pair(points[0])} l 0.01 0`;
      let path=`M ${pair(points[0])}`;
      for(let i=1;i<points.length-1;i++) {
        const middle=[(points[i][0]+points[i+1][0])/2,(points[i][1]+points[i+1][1])/2];
        path+=` Q ${pair(points[i])} ${pair(middle)}`;
      }
      return `${path} L ${pair(points.at(-1))}`;
    }

    strokeClass(stroke) {
      return `ink-stroke ${stroke.color}${stroke.kind==='pen'?' pressure':''}${stroke.kind==='highlighter'?' highlighter':''}`;
    }

    makeInkPath(stroke,preview=false) {
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('class',this.strokeClass(stroke));path.setAttribute('stroke-width',stroke.width);
      path.setAttribute('d',this.inkPath(stroke));
      if(!preview)path.dataset.strokeId=stroke.id;
      return path;
    }

    renderInkLayer(layer,strokes) {
      if(!layer)return;
      const drawStrokes=strokes.filter(stroke=>stroke.kind!=='text');
      layer.style.visibility=this.state.inkVisible===false?'hidden':'visible';
      const existing=new Map();
      for(const child of [...layer.children]) {
        const id=child.dataset?.strokeId;
        if(id)existing.set(id,child);
        else child.remove();
      }
      const nextIds=new Set(drawStrokes.map(stroke=>stroke.id));
      for(const [id,node] of existing)if(!nextIds.has(id))node.remove();
      const base=layer.getBoundingClientRect();
      const originCache=new Map();
      const cachedOrigin=stroke=>{
        const key=`${stroke.anchorMode||''}|${stroke.anchor||''}|${stroke.anchorPart||''}|${stroke.anchorWord??''}`;
        if(originCache.has(key))return originCache.get(key);
        const o=this.inkOrigin(stroke);
        originCache.set(key,o);
        return o;
      };
      const fragment=document.createDocumentFragment();
      for(const stroke of drawStrokes) {
        let node=existing.get(stroke.id);
        const cls=this.strokeClass(stroke),d=this.inkPath(stroke,cachedOrigin(stroke),base);
        if(!node) {
          node=document.createElementNS('http://www.w3.org/2000/svg','path');
          node.dataset.strokeId=stroke.id;
          node.setAttribute('class',cls);node.setAttribute('stroke-width',stroke.width);node.setAttribute('d',d);
        } else {
          if(node.getAttribute('class')!==cls)node.setAttribute('class',cls);
          if(node.getAttribute('stroke-width')!==String(stroke.width))node.setAttribute('stroke-width',stroke.width);
          if(node.getAttribute('d')!==d)node.setAttribute('d',d);
        }
        fragment.append(node);
      }
      layer.append(fragment);
      const active=this.activeInk;
      if(active?.layer===layer) {
        if(active.record)active.preview=this.makeInkPath(active.record,true);
        if(active.preview)layer.append(active.preview);
      }
    }

    renderTextLayer(layer,items) {
      if(!layer)return;
      const notes=items.filter(item=>item.kind==='text');
      layer.style.visibility=this.state.inkVisible===false?'hidden':'visible';
      const existing=new Map();
      for(const child of [...layer.children]) {
        const id=child.dataset?.textId;
        if(id)existing.set(id,child);
        else if(!child.classList.contains('ink-text-editor-wrap'))child.remove();
      }
      const nextIds=new Set(notes.map(note=>note.id));
      for(const [id,node] of existing)if(!nextIds.has(id))node.remove();
      const base=layer.getBoundingClientRect();
      const editingId=this.activeTextEditor?.existing?.id;
      const fragment=document.createDocumentFragment();
      for(const note of notes) {
        let box=existing.get(note.id);
        if(!box) {
          box=document.createElement('div');
          box.dataset.textId=note.id;
          box.innerHTML='<span class="ink-text-content"></span><button type="button" class="ink-text-delete" aria-label="删除文本批注" title="删除">×</button>';
        }
        box.className=`ink-text-box ${note.color}`;
        box.dataset.size=String(note.width||2.5);
        const content=box.querySelector('.ink-text-content');
        if(content.textContent!==note.text)content.textContent=note.text||'';
        const pt=this.inkScreenPoints(note)[0];
        const hide=!pt || editingId===note.id;
        box.hidden=hide;
        if(pt && !hide) {
          box.style.left=`${(pt[0]-base.left).toFixed(1)}px`;
          box.style.top=`${(pt[1]-base.top).toFixed(1)}px`;
        }
        fragment.append(box);
      }
      layer.prepend(fragment);
    }

    renderQuestionInk() {
      const anchor=this.questionPaper?.dataset.inkAnchor;
      const items=this.inkStrokes.filter(stroke=>stroke.anchorMode==='question' && stroke.anchor===anchor);
      this.renderInkLayer(this.questionInkLayer,items);
      this.renderTextLayer(this.questionTextLayer,items);
    }

    syncQuestionBadges() {
      const visible=this.state.inkVisible!==false;
      const marked=new Set(visible?this.inkStrokes.filter(s=>s.anchorMode==='question').map(s=>s.anchor):[]);
      document.querySelectorAll('#nav button[data-index]').forEach(btn=>{
        btn.classList.toggle('has-ink',marked.has(`question-${btn.dataset.index}`));
      });
    }

    renderInk() {
      const passageItems=this.inkStrokes.filter(stroke=>stroke.anchorMode!=='question');
      this.renderInkLayer(this.inkLayer,passageItems);
      this.renderTextLayer(this.textLayer,passageItems);
      this.renderQuestionInk();
      this.syncInkControls();
      this.syncQuestionBadges();
    }

    syncInkControls() {
      const visiblePassage=this.inkStrokes.some(s=>s.anchorMode!=='question');
      const visibleQuestion=this.inkStrokes.some(s=>s.anchorMode==='question' && s.anchor===this.questionPaper?.dataset.inkAnchor);
      this.toolbar.querySelector('[data-pencil-undo]').disabled=!this.inkLoaded || !this.inkUndo.length;
      this.toolbar.querySelector('[data-pencil-redo]').disabled=!this.inkLoaded || !this.inkRedo.length;
      const clearBtn=this.toolbar.querySelector('[data-pencil-clear]');
      if(clearBtn)clearBtn.disabled=!this.inkLoaded || !(visiblePassage || visibleQuestion);
    }

    clearVisibleInk() {
      const anchor=this.questionPaper?.dataset.inkAnchor;
      const victims=this.inkStrokes.filter(s=>s.anchorMode!=='question' || s.anchor===anchor);
      if(!victims.length)return;
      this.commitInkEdit(victims,[]);
      this.inkStatus('已清空当前页笔迹，可点撤销恢复。');
    }

    applyInkEdit(before,after) {
      const removed=new Set(before.map(stroke=>stroke.id));
      this.inkStrokes=this.inkStrokes.filter(stroke=>!removed.has(stroke.id)).concat(after);
      this.renderInk();this.queueInk('replace',{remove:[...removed],strokes:after});
    }

    commitInkEdit(before,after) {
      if(!before.length && !after.length)return;
      this.inkUndo.push({before,after});this.inkRedo=[];this.applyInkEdit(before,after);
    }

    undoInk() {
      const edit=this.inkUndo.pop();if(!edit)return;
      this.inkRedo.push(edit);this.applyInkEdit(edit.after,edit.before);
    }

    redoInk() {
      const edit=this.inkRedo.pop();if(!edit)return;
      this.inkUndo.push(edit);this.applyInkEdit(edit.before,edit.after);
    }

    inkId() {return globalThis.crypto?.randomUUID?.() || `i${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;}

    clipStroke(stroke,x,y,radius) {
      const screen=this.inkScreenPoints(stroke),pieces=[];let current=[],changed=false;
      const pointAt=(a,b,t)=>a.map((value,index)=>value+((b[index]??value)-value)*t);
      const append=point=>{if(!current.length || current.at(-1).some((n,i)=>Math.abs(n-point[i])>.00001))current.push(point);};
      const finish=()=>{if(current.length>1)pieces.push(current);current=[];};
      for(let i=1;i<screen.length;i++) {
        const a=screen[i-1],b=screen[i],dx=b[0]-a[0],dy=b[1]-a[1],fx=a[0]-x,fy=a[1]-y;
        const aa=dx*dx+dy*dy,bb=2*(fx*dx+fy*dy),cc=fx*fx+fy*fy-radius*radius;
        const discriminant=bb*bb-4*aa*cc,cut=[0,1];
        if(aa && discriminant>=0){const root=Math.sqrt(discriminant);for(const t of [(-bb-root)/(2*aa),(-bb+root)/(2*aa)])if(t>0&&t<1)cut.push(t);}
        cut.sort((l,r)=>l-r);
        for(let j=1;j<cut.length;j++) {
          const start=cut[j-1],end=cut[j],mid=(start+end)/2;
          const inside=Math.hypot(a[0]+dx*mid-x,a[1]+dy*mid-y)<radius;
          if(inside){changed=true;finish();}else{append(pointAt(stroke.points[i-1],stroke.points[i],start));append(pointAt(stroke.points[i-1],stroke.points[i],end));}
        }
      }
      finish();
      if(!changed)return null;
      if(this.inkTool==='erase-stroke')return [];
      return pieces.map(points=>({...stroke,id:this.inkId(),points}));
    }

    eraseAt(x,y,layer) {
      let changed=false;const next=[];
      const textLayer=layer===this.questionInkLayer?this.questionTextLayer:this.textLayer;
      for(const stroke of this.inkStrokes) {
        if(this.inkLayerFor(stroke)!==layer){next.push(stroke);continue;}
        if(stroke.kind==='text') {
          const box=textLayer?.querySelector(`[data-text-id="${stroke.id}"]`);
          const rect=box && !box.hidden ? box.getBoundingClientRect() : null;
          const hit=rect && x>=rect.left-10 && x<=rect.right+10 && y>=rect.top-10 && y<=rect.bottom+10;
          if(hit){changed=true;}else next.push(stroke);
          continue;
        }
        const pieces=this.clipStroke(stroke,x,y,12+stroke.width/2);
        if(pieces===null)next.push(stroke);else{changed=true;next.push(...pieces);}
      }
      if(changed) {
        this.inkStrokes=next;
        if(layer===this.questionInkLayer)this.renderQuestionInk();
        else {
          const items=this.inkStrokes.filter(stroke=>stroke.anchorMode!=='question');
          this.renderInkLayer(this.inkLayer,items);
          this.renderTextLayer(this.textLayer,items);
        }
      }
    }

    wirePencil() {
      const passage=document.getElementById('passage'),reader=passage.closest('.reader')||passage;
      const paper=this.questionPaper=document.getElementById('question-paper'),side=paper?.closest('.side')||paper;
      let touch=null,mouseStart=null,dragText=null,blockedClick=null,previewFrame=0,penDownId=null,lastPenAt=-Infinity,penRecentTimer=0;
      const touches=new Set(),rejectedPalms=new Set();
      const surfaces=[...new Set([reader,side].filter(Boolean))];
      const markPenActivity=()=>{
        lastPenAt=performance.now();
        for(const s of surfaces)s.classList.add('pen-recent');
        clearTimeout(penRecentTimer);
        penRecentTimer=setTimeout(()=>{
          if(!this.activeInk && penDownId===null)for(const s of surfaces)s.classList.remove('pen-recent');
        },650);
      };
      const isHardPalm=event=>!!(this.activeInk || penDownId!==null || Number(event.width)>78 || Number(event.height)>78);
      const isPenCooldown=()=>performance.now()-lastPenAt<220;
      const inkControls='input,button,select,textarea,summary,a,[contenteditable=true]';
      const onControl=(event,surface)=>{
        if(event.target.closest('.ink-text-editor-wrap,.ink-text-delete,.analysis-card'))return true;
        const target=event.target.closest(inkControls);
        if(!target)return false;
        const isQuestionSurface=surface===paper || surface===side;
        if(event.pointerType==='pen') {
          if(isQuestionSurface)return target.matches('button,input[type=text],textarea,select,a') && !target.closest('.question-translation');
          return target.matches('button,input,textarea,select,a') && !target.closest('.analysis-trigger,.note-marker,.source-info,.paragraph-analysis,.paragraph-speak-toggle,.sentence-speak');
        }
        return !(isQuestionSurface && target.matches('input[type=radio]'));
      };
      const blockClick=event=>{blockedClick={type:event.pointerType,id:event.pointerId,until:performance.now()+500};};
      const layerFor=(surface,name)=>{
        const layer=document.createElementNS('http://www.w3.org/2000/svg','svg');
        layer.classList.add(name);layer.setAttribute('aria-hidden','true');surface.append(layer);return layer;
      };
      const textLayerFor=(surface,name)=>{
        const layer=document.createElement('div');
        layer.className=name;surface.append(layer);return layer;
      };
      this.inkLayer=layerFor(passage,'reading-ink-layer');
      this.textLayer=textLayerFor(passage,'reading-text-layer');
      if(paper) {
        this.questionInkLayer=layerFor(paper,'question-ink-layer');
        this.questionTextLayer=textLayerFor(paper,'question-text-layer');
        paper.addEventListener('toggle',()=>this.renderQuestionInk(),true);
      }
      document.addEventListener('pointerdown',event=>{
        if(!blockedClick || performance.now()>=blockedClick.until)blockedClick=null;
        if(!this.toolbar.querySelector('.pencil-text-wrap')?.contains(event.target))this.setTextPopover(false);
      },true);
      const anchorFor=event=>{
        const paragraph=event.target.closest('.para');if(paragraph)return paragraph;
        const paragraphs=[...passage.querySelectorAll('.para')];
        return paragraphs.find(node=>node.getBoundingClientRect().bottom>=event.clientY) || paragraphs.at(-1) || passage;
      };
      const scrollTarget=target=>{
        for(let node=target;node && node!==document.body;node=node.parentElement) {
          const overflow=getComputedStyle(node).overflowY;
          if(/auto|scroll/.test(overflow) && node.scrollHeight>node.clientHeight+1)return node;
        }
        return document.scrollingElement;
      };
      const wordAnchor=(anchor,x,y)=>{
        let best=null,distance=Infinity;
        for(const token of anchor.querySelectorAll('.para-content > .para-text .listen-token')) {
          const rect=token.getBoundingClientRect();if(!rect.width||!rect.height)continue;
          const dx=Math.max(rect.left-x,0,x-rect.right),dy=Math.max(rect.top-y,0,y-rect.bottom),d=Math.hypot(dx,dy);
          if(d<distance){distance=d;best={token,rect};}
        }
        return distance<=90?best:null;
      };
      const selectLasso=points=>{
        if(points.length<3)return;
        const inside=(x,y)=>{let hit=false;for(let i=0,j=points.length-1;i<points.length;j=i++){
          const a=points[i],b=points[j];if((a[1]>y)!==(b[1]>y) && x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;
        }return hit;};
        let bestSelected=null;
        for(const paragraph of passage.querySelectorAll('.para:not(.has-cloze):not(.is-blind)')) {
          const selected=[...paragraph.querySelectorAll('.para-content > .para-text .listen-token')].filter(token=>{
            const rect=token.getBoundingClientRect();return rect.width&&rect.height&&inside(rect.left+rect.width/2,rect.top+rect.height/2);
          });
          if(selected.length && (!bestSelected || selected.length>bestSelected.length))bestSelected=selected;
        }
        if(!bestSelected){this.inkStatus('未圈中完整单词，请绕词句中心画圈。');return;}
        this.inkStatus('');
        const first=bestSelected[0].firstChild,last=bestSelected.at(-1).firstChild;
        if(first?.nodeType!==Node.TEXT_NODE || last?.nodeType!==Node.TEXT_NODE)return;
        const range=document.createRange();range.setStart(first,0);range.setEnd(last,last.length);
        const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
      };
      const eraserCursor=this.eraserCursor=document.createElement('div');
      eraserCursor.className='ink-eraser-cursor hidden';eraserCursor.setAttribute('aria-hidden','true');
      document.body.append(eraserCursor);
      const updateEraserCursor=(event,surface)=>{
        if(!this.pencilMode || !['eraser','erase-stroke'].includes(this.inkTool) || event.pointerType!=='mouse' || !surface || onControl(event,surface)) {
          eraserCursor.classList.add('hidden');return;
        }
        const diameter=(12+(this.state.inkWidth||2.5)/2)*2;
        eraserCursor.style.width=`${diameter}px`;eraserCursor.style.height=`${diameter}px`;
        eraserCursor.style.left=`${event.clientX}px`;eraserCursor.style.top=`${event.clientY}px`;
        eraserCursor.classList.toggle('whole',this.inkTool==='erase-stroke');
        eraserCursor.classList.remove('hidden');
      };
      let snapTimer=0,snapOrigin=null;
      const clearSnap=()=>{clearTimeout(snapTimer);snapTimer=0;snapOrigin=null;};
      const trySnapActiveStroke=()=>{
        const active=this.activeInk;
        if(!active?.record || active.snapped || this.state.inkSnap===false)return;
        const pts=this.inkScreenPoints(active.record);
        if(pts.length<6)return;
        const origin=this.inkOrigin(active.record);if(!origin)return;
        const scale=active.record.anchorMode==='question'?origin.width:1;
        const p0=pts[0],p1=pts.at(-1),dx=p1[0]-p0[0],dy=p1[1]-p0[1],chord=Math.hypot(dx,dy);
        let totalLen=0,minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
        for(let i=0;i<pts.length;i++) {
          const [x,y]=pts[i];
          if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
          if(i>0)totalLen+=Math.hypot(x-pts[i-1][0],y-pts[i-1][1]);
        }
        let snappedScreen=null;
        if(chord>=24 && totalLen<=chord*1.35) {
          let maxDist=0;
          for(const [x,y] of pts) {
            const dist=Math.abs(dy*x-dx*y+p1[0]*p0[1]-p1[1]*p0[0])/chord;
            if(dist>maxDist)maxDist=dist;
          }
          if(maxDist<=Math.max(8,chord*0.13)) {
            const endY=Math.abs(dy)<=chord*0.088?p0[1]:p1[1];
            const endX=Math.abs(dx)<=chord*0.088?p0[0]:p1[0];
            const avgP=pts.reduce((s,p)=>s+(Number.isFinite(p[2])?p[2]:0.5),0)/pts.length;
            snappedScreen=Array.from({length:12},(_,i)=>[p0[0]+(endX-p0[0])*i/11,p0[1]+(endY-p0[1])*i/11,avgP]);
          }
        }
        const bw=maxX-minX,bh=maxY-minY,diag=Math.hypot(bw,bh);
        if(!snappedScreen && bw>=16 && bh>=16 && chord<=Math.max(24,diag*0.35) && totalLen>=diag*1.75) {
          const cx=(minX+maxX)/2,cy=(minY+maxY)/2,rx=bw/2,ry=bh/2;
          const avgP=pts.reduce((s,p)=>s+(Number.isFinite(p[2])?p[2]:0.5),0)/pts.length;
          snappedScreen=Array.from({length:29},(_,i)=>{
            const a=(i/28)*Math.PI*2;
            return [cx+rx*Math.cos(a),cy+ry*Math.sin(a),avgP];
          });
        }
        if(!snappedScreen)return;
        active.record.points=snappedScreen.map(([x,y,p])=>[(x-origin.left)/scale,y-origin.top,p]);
        active.snapped=true;
        active.preview?.setAttribute('d',this.inkPath(active.record));
      };
      const showPreview=()=>{
        if(previewFrame)return;
        previewFrame=requestAnimationFrame(()=>{
          previewFrame=0;
          const active=this.activeInk;if(!active)return;
          if(active.record)active.preview.setAttribute('d',this.inkPath(active.record,active.origin,active.layerBase));
          else if(active.lasso) {
            const base=active.layerBase || passage.getBoundingClientRect();
            active.preview.setAttribute('points',active.lasso.map(([x,y])=>`${x-base.left},${y-base.top}`).join(' '));
          }
        });
      };
      const advance=(point,origin)=>{
        const active=this.activeInk;if(!active)return;
        if(active.record) {
          if(!origin || active.snapped)return;
          const pressure=point.pressure>0?point.pressure:.5;
          const scale=active.record.anchorMode==='question'?origin.width:1;
          const points=active.record.points,next=[(point.clientX-origin.left)/scale,point.clientY-origin.top,pressure];
          if(points.length && Math.abs(next[0]-points.at(-1)[0])*scale<0.2 && Math.abs(next[1]-points.at(-1)[1])<0.2)return;
          if(points.length>=2000)active.record.points=points.filter((_,index)=>index%2===0);
          active.record.points.push(next);
        } else if(active.lasso) {
          active.lasso.push([point.clientX,point.clientY]);
        } else {
          const dx=point.clientX-active.x,dy=point.clientY-active.y,steps=Math.max(1,Math.min(200,Math.ceil(Math.hypot(dx,dy)/6)));
          for(let i=1;i<=steps;i++)this.eraseAt(active.x+dx*i/steps,active.y+dy*i/steps,active.layer);
          active.x=point.clientX;active.y=point.clientY;
        }
      };
      const collect=event=>{
        const active=this.activeInk;
        const origin=active.record?(active.origin || (active.origin=this.inkOrigin(active.record))):null;
        let points=[];try{points=event.getCoalescedEvents?.() || [];}catch{}
        for(const point of points)advance(point,origin);
        advance(event,origin);
        if(active.record && !active.snapped && this.state.inkSnap!==false) {
          if(!snapOrigin || Math.hypot(event.clientX-snapOrigin[0],event.clientY-snapOrigin[1])>3.5) {
            snapOrigin=[event.clientX,event.clientY];
            clearTimeout(snapTimer);
            snapTimer=setTimeout(trySnapActiveStroke,360);
          }
        }
        if(active.record || active.lasso)showPreview();
      };
      const finishStroke=(event,cancelled)=>{
        const active=this.activeInk;if(!active)return;
        clearSnap();
        if(event){event.preventDefault();if(!cancelled)collect(event);blockClick(event);}
        if(penDownId===active.id)penDownId=null;
        this.activeInk=null;active.surface.classList.remove('ink-contact');
        cancelAnimationFrame(previewFrame);previewFrame=0;
        if(active.record && active.record.points.length>=(cancelled?2:1)) {
          if(active.record.points.length===1)active.record.points.push([...active.record.points[0]]);
          // O(1) fast-path: promote the live preview <path> directly instead of re-measuring every stroke on the page.
          if(active.preview && active.preview.parentElement===active.layer) {
            active.preview.dataset.strokeId=active.record.id;
            active.preview.setAttribute('d',this.inkPath(active.record,active.origin,active.layerBase));
            this.inkUndo.push({before:[],after:[active.record]});
            this.inkRedo=[];
            this.inkStrokes.push(active.record);
            this.syncInkControls();
            this.syncQuestionBadges();
            this.queueInk('replace',{remove:[],strokes:[active.record]});
            return;
          }
          this.commitInkEdit([],[active.record]);return;
        } else if(active.lasso && !cancelled)selectLasso(active.lasso);
        else if(!active.record && !active.lasso) {
          if(cancelled)this.inkStrokes=active.before;
          else {
            const beforeIds=new Set(active.before.map(stroke=>stroke.id)),afterIds=new Set(this.inkStrokes.map(stroke=>stroke.id));
            const before=active.before.filter(stroke=>!afterIds.has(stroke.id)),after=this.inkStrokes.filter(stroke=>!beforeIds.has(stroke.id));
            if(before.length || after.length){this.inkStrokes=active.before;this.commitInkEdit(before,after);return;}
          }
        }
        this.renderInk();
      };
      const buildInkRecord=(surface,target,clientX,clientY,kind,color,width)=>{
        const question=surface===paper || surface===side;
        const anchor=question?(target?.closest?.('[data-ink-part]') || paper):(target?.closest?.('.para') || anchorFor({target:passage,clientY}));
        const label=question?paper.dataset.inkAnchor:anchor===passage?'passage':anchor.id.replace('paragraph-','');
        const nearest=question?null:wordAnchor(anchor,clientX,clientY);
        const record={id:this.inkId(),anchor:label,color:color||'ink',width,kind,anchorMode:question?'question':nearest?'word':'paragraph',points:[]};
        if(question)record.anchorPart=anchor.dataset.inkPart || 'paper';
        if(nearest) {
          const rect=anchor.getBoundingClientRect();
          record.anchorWord=Number(nearest.token.dataset.start);record.anchorFallback=[nearest.rect.left-rect.left,nearest.rect.top-rect.top];
        }
        return record;
      };
      const syncActiveTextEditorStyle=()=>{
        const ed=this.activeTextEditor;if(!ed)return;
        ed.color=this.state.inkColor||'ink';
        ed.width=this.state.inkWidth||1.5;
        ed.wrap.className=`ink-text-editor-wrap ${ed.color}`;
        ed.wrap.dataset.size=String(ed.width);
        ed.resize();
      };
      this.syncActiveTextEditorStyle=syncActiveTextEditorStyle;
      let dismissedPointerEvent=null,dismissedPointerId=null;
      const commitActiveTextEditor=(cancel=false)=>{
        const ed=this.activeTextEditor;if(!ed)return;
        this.activeTextEditor=null;
        ed.abortCtrl?.abort();
        document.removeEventListener('pointerdown',ed.outsideHandler,true);
        const wrapRect=ed.nudged?ed.wrap.getBoundingClientRect():null;
        const text=ed.textarea.value.trimEnd();
        ed.wrap.remove();
        if(cancel) {
          if(ed.existing)this.renderInk();
          return;
        }
        if(!text.trim()) {
          if(ed.existing)this.commitInkEdit([ed.existing],[]);
          return;
        }
        let nextPoints=null,reanchored=null;
        if(ed.nudged && wrapRect) {
          const isQuestion=ed.surface===paper || ed.surface===side;
          if(!isQuestion) {
            reanchored=buildInkRecord(ed.surface,null,wrapRect.left,wrapRect.top,'text',ed.color,ed.width);
            const origin=this.inkOrigin(reanchored);
            if(origin)nextPoints=[[wrapRect.left-origin.left,wrapRect.top-origin.top]];
            else reanchored=null;
          }
          if(!nextPoints) {
            const targetItem=ed.existing||ed.record;
            const origin=this.inkOrigin(targetItem);
            if(origin) {
              const scale=targetItem.anchorMode==='question'?origin.width:1;
              nextPoints=[[(wrapRect.left-origin.left)/scale,wrapRect.top-origin.top]];
            }
          }
        }
        if(ed.existing) {
          if(text===ed.existing.text && ed.color===ed.existing.color && ed.width===ed.existing.width && !nextPoints){this.renderInk();return;}
          const updated={...(reanchored?{...ed.existing,...reanchored}:ed.existing),id:ed.existing.id,color:ed.color,width:ed.width,text:text.slice(0,500),...(nextPoints?{points:nextPoints}:{})};
          this.commitInkEdit([ed.existing],[updated]);
        } else {
          const record=reanchored?{...ed.record,...reanchored,id:ed.record.id}:ed.record;
          record.color=ed.color;record.width=ed.width;record.text=text.slice(0,500);
          if(nextPoints)record.points=nextPoints;
          this.commitInkEdit([],[record]);
        }
      };
      this.commitActiveTextEditor=commitActiveTextEditor;
      const openTextEditor=({surface,existing=null,clientX=0,clientY=0,target=null})=>{
        if(!this.inkLoaded){this.inkStatus('笔迹尚未读取完成，请稍候或重试。',!this.inkLoading);return;}
        if(this.shiftPencil)this.exitShiftPencil?.();
        commitActiveTextEditor(false);
        const question=surface===paper || surface===side;
        const textLayer=question?this.questionTextLayer:this.textLayer;
        if(!textLayer)return;
        const base=textLayer.getBoundingClientRect();
        let record=null,left=0,top=0,color=this.state.textColor||'ink',width=this.state.textWidth||1.5;
        if(existing) {
          color=existing.color;width=existing.width||1.5;
          this.state.inkColor=color;this.state.inkWidth=width;
          this.state.textColor=color;this.state.textWidth=width;
          this.syncPencilSettings();
          const pt=this.inkScreenPoints(existing)[0];
          left=pt?pt[0]-base.left:0;top=pt?pt[1]-base.top:0;
        } else {
          const x=clientX-4,y=clientY-10;
          record=buildInkRecord(surface,target,x,y,'text',color,width);
          const origin=this.inkOrigin(record);
          if(!origin)return;
          const scale=record.anchorMode==='question'?origin.width:1;
          record.points=[[(x-origin.left)/scale,y-origin.top]];
          left=x-base.left;top=y-base.top;
        }
        const wrap=document.createElement('div');
        wrap.className=`ink-text-editor-wrap ${color}`;
        wrap.dataset.size=String(width);
        wrap.style.left=`${left.toFixed(1)}px`;wrap.style.top=`${top.toFixed(1)}px`;
        const dragHandle=document.createElement('button');
        dragHandle.type='button';dragHandle.className='ink-text-drag';
        dragHandle.setAttribute('aria-label','拖动调整文本框位置');
        dragHandle.title='拖动调整位置（也可用 Alt + 方向键微调）';
        dragHandle.innerHTML=icon('move');
        const textarea=document.createElement('textarea');
        textarea.className='ink-text-editor';textarea.rows=1;textarea.cols=1;textarea.maxLength=500;
        textarea.setAttribute('aria-label','输入文本批注');
        textarea.value=existing?existing.text:'';
        wrap.dataset.value=textarea.value;
        wrap.append(dragHandle,textarea);textLayer.append(wrap);
        if(existing)this.renderInk();
        const resize=()=>{
          wrap.dataset.value=textarea.value;
        };
        const outsideHandler=event=>{
          if(wrap.contains(event.target))return;
          if(event.target.closest?.('#listening-toolbar [data-pencil-color],#listening-toolbar [data-pencil-width],#listening-toolbar [data-text-color],#listening-toolbar [data-text-size],#listening-toolbar [data-pencil-text]')){
            setTimeout(()=>textarea.focus({preventScroll:true}),0);return;
          }
          dismissedPointerEvent=event;
          if(event.pointerType==='touch')dismissedPointerId=event.pointerId;
          setTimeout(()=>{if(dismissedPointerEvent===event)dismissedPointerEvent=null;},0);
          if((reader.contains(event.target) || side?.contains(event.target)) && !event.target.closest?.('button,a,summary,select,input,textarea')) {
            blockClick(event);
          }
          commitActiveTextEditor(false);
        };
        const abortCtrl=new AbortController();
        const ed=this.activeTextEditor={surface,existing,record,wrap,textarea,color,width,resize,outsideHandler,abortCtrl,nudged:false};
        document.addEventListener('pointerdown',outsideHandler,true);
        let editorDrag=null;
        const startEditorDrag=event=>{
          if(event.pointerType==='mouse' && event.button!==0)return;
          event.preventDefault();event.stopPropagation();
          editorDrag={id:event.pointerId,startX:event.clientX,startY:event.clientY,origLeft:parseFloat(wrap.style.left)||0,origTop:parseFloat(wrap.style.top)||0,moved:false};
          wrap.classList.add('is-dragging');
        };
        dragHandle.addEventListener('pointerdown',startEditorDrag);
        wrap.addEventListener('pointerdown',event=>{if(event.target===wrap)startEditorDrag(event);});
        document.addEventListener('pointermove',event=>{
          if(!editorDrag || event.pointerId!==editorDrag.id)return;
          const dx=event.clientX-editorDrag.startX,dy=event.clientY-editorDrag.startY;
          if(!editorDrag.moved && Math.hypot(dx,dy)>2)editorDrag.moved=true;
          if(editorDrag.moved) {
            event.preventDefault();
            wrap.style.left=`${(editorDrag.origLeft+dx).toFixed(1)}px`;
            wrap.style.top=`${(editorDrag.origTop+dy).toFixed(1)}px`;
            ed.nudged=true;
          }
        },{signal:abortCtrl.signal,passive:false});
        const stopEditorDrag=event=>{
          if(!editorDrag || event.pointerId!==editorDrag.id)return;
          editorDrag=null;wrap.classList.remove('is-dragging');
          textarea.focus({preventScroll:true});
        };
        document.addEventListener('pointerup',stopEditorDrag,{signal:abortCtrl.signal});
        document.addEventListener('pointercancel',stopEditorDrag,{signal:abortCtrl.signal});
        let composing=false,suggestPill=null;
        const clearSuggest=()=>{if(suggestPill){suggestPill.remove();suggestPill=null;}};
        textarea.addEventListener('compositionstart',()=>{composing=true;clearSuggest();});
        textarea.addEventListener('compositionend',()=>{composing=false;resize();});
        textarea.addEventListener('input',()=>{if(textarea.value)clearSuggest();resize();});
        textarea.addEventListener('keydown',event=>{
          if(event.key==='Escape'){event.preventDefault();event.stopPropagation();commitActiveTextEditor(true);return;}
          if(event.altKey && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) {
            event.preventDefault();
            const step=event.shiftKey?1:3;
            const dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0;
            const dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;
            wrap.style.left=`${((parseFloat(wrap.style.left)||0)+dx).toFixed(1)}px`;
            wrap.style.top=`${((parseFloat(wrap.style.top)||0)+dy).toFixed(1)}px`;
            ed.nudged=true;return;
          }
          if(event.key==='Enter' && !event.shiftKey && !event.isComposing && event.keyCode!==229 && !composing) {
            event.preventDefault();commitActiveTextEditor(false);
          }
        });
        resize();
        textarea.focus({preventScroll:true});
        if(existing)textarea.setSelectionRange(textarea.value.length,textarea.value.length);
        if(!existing && !question) {
          const nearAnchor=anchorFor({target:passage,clientY});
          const near=nearAnchor?wordAnchor(nearAnchor,clientX,clientY):null;
          const rect=near?.rect;
          if(rect && Math.max(rect.left-clientX,0,clientX-rect.right)<=20 && Math.max(rect.top-clientY,0,clientY-rect.bottom)<=38) {
            const word=near.token.dataset.token;
            if(word && /^[A-Za-z][A-Za-z'-]{1,30}$/.test(word)) {
              fetch(`/api/dictionary?word=${encodeURIComponent(word)}`,{signal:abortCtrl.signal}).then(r=>r.ok?r.json():null).then(data=>{
                if(!data?.translation || this.activeTextEditor!==ed || textarea.value)return;
                const firstLine=String(data.translation).split('\n').find(l=>l.trim())||'';
                const shortText=firstLine.replace(/^[a-z]+\.\s*/i,'').split(/[；;，,]/).slice(0,2).join('；').trim().slice(0,22);
                if(!shortText)return;
                suggestPill=document.createElement('button');
                suggestPill.type='button';suggestPill.className='ink-text-suggest';
                suggestPill.textContent=`${word}：${shortText}`;
                suggestPill.title=`点击填入「${shortText}」（Enter 保存）`;
                suggestPill.addEventListener('pointerdown',e=>e.preventDefault());
                suggestPill.addEventListener('click',()=>{
                  textarea.value=shortText;clearSuggest();resize();textarea.focus({preventScroll:true});
                });
                wrap.append(suggestPill);
              }).catch(()=>{});
            }
          }
        }
      };
      const beginStroke=(event,surface)=>{
        if(this.activeInk)finishStroke(null,true);
        clearSnap();
        blockClick(event);window.getSelection()?.removeAllRanges();
        if(!this.inkLoaded){this.inkStatus('笔迹尚未读取完成，请稍候或重试。',!this.inkLoading);return false;}
        touch=null;surface.classList.add('ink-contact');
        const question=surface===paper || surface===side,layer=question?this.questionInkLayer:this.inkLayer;
        const drawing=['pen','highlighter'].includes(this.inkTool),width=this.state.inkWidth||2.5;
        const record=drawing?buildInkRecord(surface,event.target,event.clientX,event.clientY,this.inkTool,this.state.inkColor||'ink',this.inkTool==='highlighter'?Math.min(12,width*3):width):null;
        const origin=record?this.inkOrigin(record):null;
        const layerBase=layer.getBoundingClientRect();
        const active=this.activeInk={id:event.pointerId,surface,layer,record,origin,layerBase,lasso:this.inkTool==='lasso'?[]:null,before:[...this.inkStrokes],x:event.clientX,y:event.clientY};
        if(record){active.preview=this.makeInkPath(record,true);layer.append(active.preview);}
        if(active.lasso){active.preview=document.createElementNS('http://www.w3.org/2000/svg','polyline');active.preview.setAttribute('class','ink-lasso');layer.append(active.preview);}
        try{surface.setPointerCapture(event.pointerId);}catch{}
        collect(event);
        return true;
      };
      const textItemAt=(surface,clientX,clientY,target)=>{
        const direct=target?.closest?.('.ink-text-box');
        if(direct){const hit=this.inkStrokes.find(s=>s.id===direct.dataset.textId);if(hit)return hit;}
        const layer=(surface===paper || surface===side)?this.questionTextLayer:this.textLayer;
        if(!layer)return null;
        for(const box of layer.querySelectorAll('.ink-text-box:not([hidden])')) {
          const r=box.getBoundingClientRect();
          if(clientX>=r.left && clientX<=r.right && clientY>=r.top && clientY<=r.bottom) {
            const hit=this.inkStrokes.find(s=>s.id===box.dataset.textId);
            if(hit)return hit;
          }
        }
        return null;
      };
      const startOn=(event,surface)=>{
        if(!surface.classList.contains('pencil-mode'))return;
        if(event===dismissedPointerEvent)return;
        const delBtn=event.target.closest('.ink-text-delete');
        if(delBtn)return;
        const textBox=event.target.closest('.ink-text-box');
        if(textBox && (this.inkTool==='text' || (event.pointerType!=='pen' && ['pen','highlighter'].includes(this.inkTool)))) {
          const item=this.inkStrokes.find(s=>s.id===textBox.dataset.textId);
          if(item) {
            event.preventDefault();
            dragText={id:event.pointerId,surface,item,box:textBox,startX:event.clientX,startY:event.clientY,origLeft:parseFloat(textBox.style.left)||0,origTop:parseFloat(textBox.style.top)||0,moved:false};
            return;
          }
        }
        if(event.pointerType==='touch') {
          touches.add(event.pointerId);
          if(isHardPalm(event)){
            rejectedPalms.add(event.pointerId);touch=null;blockClick(event);
            event.preventDefault();return;
          }
          if(touches.size>1){touch=null;return;}
          touch={id:event.pointerId,surface,y:event.clientY,startX:event.clientX,startY:event.clientY,downAt:performance.now(),target:event.target,moved:false,scrollLocked:isPenCooldown(),scroller:scrollTarget(event.target)};return;
        }
        if(onControl(event,surface))return;
        if(this.inkTool==='text') {
          if(event.pointerType==='mouse' && (event.button!==0 || event.ctrlKey))return;
          this.setTextPopover(false);
          if(this.activeTextEditor){commitActiveTextEditor(false);return;}
          if(event.pointerType!=='mouse') {
            event.preventDefault();
            openTextEditor({surface,clientX:event.clientX,clientY:event.clientY,target:event.target});
          }
          return;
        }
        if(event.pointerType==='mouse') {
          if(event.button!==0 || event.ctrlKey || this.activeInk)return;
          // Wait for a drag before capturing the pointer so ordinary clicks still work.
          mouseStart={event,surface};this.mouseStrokePending=true;
          if(this.inkTool==='lasso')event.preventDefault();
        } else if(event.pointerType==='pen') {
          penDownId=event.pointerId;markPenActivity();
          if(touch){rejectedPalms.add(touch.id);touch=null;}
          mouseStart=null;this.mouseStrokePending=false;event.preventDefault();beginStroke(event,surface);
        }
      };
      // Keep tracking a stroke in the document even when Safari loses pointer capture.
      document.addEventListener('pointermove',event=>{
        const hoverSurface=event.target instanceof Element?event.target.closest('.pencil-mode'):null;
        updateEraserCursor(event,hoverSurface);
        if(dragText && event.pointerId===dragText.id) {
          const dx=event.clientX-dragText.startX,dy=event.clientY-dragText.startY;
          if(!dragText.moved && Math.hypot(dx,dy)>4)dragText.moved=true;
          if(dragText.moved) {
            event.preventDefault();
            dragText.box.style.left=`${(dragText.origLeft+dx).toFixed(1)}px`;
            dragText.box.style.top=`${(dragText.origTop+dy).toFixed(1)}px`;
          }
          return;
        }
        if(event.pointerType==='touch' && rejectedPalms.has(event.pointerId)) {
          event.preventDefault();return;
        }
        if(event.pointerType==='pen')markPenActivity();
        if(touch && event.pointerId===touch.id && touches.size===1 && !this.activeInk) {
          if(isHardPalm(event)){rejectedPalms.add(touch.id);touch=null;event.preventDefault();return;}
          const delta=touch.y-event.clientY;touch.y=event.clientY;
          const dist=Math.hypot(event.clientX-touch.startX,event.clientY-touch.startY);
          touch.moved ||= dist>6;
          if((touch.scrollLocked || isPenCooldown()) && dist<=16){if(touch.moved)event.preventDefault();return;}
          touch.scrollLocked=false;
          if(touch.moved && touch.scroller){
            event.preventDefault();
            const prev=touch.scroller.scrollTop;
            touch.scroller.scrollTop+=delta;
            const remain=delta-(touch.scroller.scrollTop-prev);
            if(remain && document.scrollingElement && touch.scroller!==document.scrollingElement) {
              document.scrollingElement.scrollTop+=remain;
            }
          }
          return;
        }
        if(mouseStart?.event.pointerId===event.pointerId) {
          if(!(event.buttons&1) || !mouseStart.surface.classList.contains('pencil-mode')){mouseStart=null;this.mouseStrokePending=false;return;}
          const {event:start,surface}=mouseStart;
          if(Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)<=4)return;
          mouseStart=null;this.mouseStrokePending=false;
          if(!beginStroke(start,surface))return;
        }
        if(!this.activeInk || event.pointerId!==this.activeInk.id)return;
        event.preventDefault();collect(event);
      },{capture:true,passive:false});
      const endStroke=(event,cancelled)=>{
        if(dragText && event.pointerId===dragText.id) {
          const d=dragText;dragText=null;
          if(!cancelled && d.moved) {
            const boxRect=d.box.getBoundingClientRect();
            const moved=buildInkRecord(d.surface,null,boxRect.left,boxRect.top,'text',d.item.color,d.item.width||2.5);
            const origin=this.inkOrigin(moved);
            if(origin) {
              const scale=moved.anchorMode==='question'?origin.width:1;
              moved.points=[[(boxRect.left-origin.left)/scale,boxRect.top-origin.top]];
              moved.text=d.item.text;
              this.commitInkEdit([d.item],[moved]);
            } else this.renderInk();
          } else if(!cancelled && this.inkTool==='text') {
            openTextEditor({surface:d.surface,existing:d.item});
          } else this.renderInk();
          return;
        }
        if(event.pointerType==='touch') {
          const tracked=touches.delete(event.pointerId);
          const wasPalm=rejectedPalms.delete(event.pointerId);
          if(wasPalm){if(touch?.id===event.pointerId)touch=null;blockClick(event);return;}
          const heldLong=touch?.id===event.pointerId && (performance.now()-touch.downAt)>280;
          const tapped=touch?.id===event.pointerId && !touch.moved && !heldLong;
          const tapInfo=touch;
          if(tracked && (!tapped || cancelled || this.activeInk))blockClick(event);
          if(touch?.id===event.pointerId)touch=null;
          if(tapped && !cancelled && this.pencilMode && this.inkTool==='text' && tapInfo && !onControl({target:tapInfo.target,pointerType:'touch'},tapInfo.surface)) {
            this.setTextPopover(false);
            if(dismissedPointerId===event.pointerId){dismissedPointerId=null;return;}
            if(this.activeTextEditor)commitActiveTextEditor(false);
            else openTextEditor({surface:tapInfo.surface,clientX:event.clientX,clientY:event.clientY,target:tapInfo.target});
          }
          if(dismissedPointerId===event.pointerId)dismissedPointerId=null;
          return;
        }
        if(event.pointerType==='pen' && event.pointerId===penDownId){penDownId=null;markPenActivity();}
        if(mouseStart?.event.pointerId===event.pointerId){mouseStart=null;this.mouseStrokePending=false;}
        if(this.activeInk && event.pointerId===this.activeInk.id)finishStroke(event,cancelled);
        if(this.shiftReleasePending && !this.activeInk && !mouseStart)this.exitShiftPencil?.();
        if(this.cmdReleasePending && !this.activeInk && !mouseStart)this.exitCmdEraser?.();
      };
      this.exitShiftPencil=()=>{
        const sp=this.shiftPencil;if(!sp)return;
        this.shiftPencil=null;this.shiftReleasePending=false;
        if(sp.prevTool)this.inkTool=sp.prevTool;
        this.pencilMode=false;
        this.syncPencilSettings();
      };
      this.exitCmdEraser=()=>{
        const ce=this.cmdEraser;if(!ce)return;
        this.cmdEraser=null;this.cmdReleasePending=false;
        this.inkTool=ce.prevTool||this.lastDrawTool||'pen';
        this.syncPencilSettings();
      };
      document.addEventListener('keyup',event=>{
        if(event.key==='Meta' || event.code==='MetaLeft' || event.code==='MetaRight') {
          if(!this.cmdEraser)return;
          if(this.activeInk || mouseStart){this.cmdReleasePending=true;return;}
          this.exitCmdEraser();
          return;
        }
        if(!(event.code==='ShiftLeft' || (event.key==='Shift' && event.location===1)))return;
        if(!this.shiftPencil)return;
        if(this.activeInk || mouseStart){this.shiftReleasePending=true;return;}
        this.exitShiftPencil();
      });
      document.addEventListener('pointerup',event=>endStroke(event,false),true);
      document.addEventListener('pointercancel',event=>endStroke(event,true),true);
      window.addEventListener('blur',()=>{
        if(this.cmdEraser){finishStroke(null,true);mouseStart=null;this.mouseStrokePending=false;this.exitCmdEraser();}
        if(this.shiftPencil){finishStroke(null,true);mouseStart=null;this.mouseStrokePending=false;this.exitShiftPencil();}
      });
      document.addEventListener('visibilitychange',()=>{
        if(document.hidden && this.cmdEraser){finishStroke(null,true);mouseStart=null;this.mouseStrokePending=false;this.exitCmdEraser();}
        if(document.hidden && this.shiftPencil){finishStroke(null,true);mouseStart=null;this.mouseStrokePending=false;this.exitShiftPencil();}
      });
      window.addEventListener('blur',()=>{
        finishStroke(null,true);dragText=null;touches.clear();rejectedPalms.clear();touch=null;penDownId=null;mouseStart=null;this.mouseStrokePending=false;
        for(const s of surfaces)s.classList.remove('pen-recent');
        this.exitShiftPencil?.();
      });
      const filterClick=(event,surface)=>{
        const penOnSurface=surface.classList.contains('pencil-mode') && event.pointerType==='pen' && !onControl(event,surface);
        const dblOnSurface=event.detail>=2 && event.button===0 && !event.ctrlKey && !event.metaKey && !event.altKey && !this.shiftPencil && !event.target.closest?.(noTextDbl);
        // Some browsers emit a MouseEvent after a pen stroke, touch drag, or dismissal click.
        const fromBlockedGesture=blockedClick && performance.now()<blockedClick.until && (event.pointerType
          ? event.pointerType===blockedClick.type && event.pointerId===blockedClick.id
          : event.detail>0);
        if(fromBlockedGesture || penOnSurface || dblOnSurface){event.preventDefault();event.stopImmediatePropagation();blockedClick=null;}
      };
      const noTextDbl='input,textarea,select,button,summary,a,[contenteditable=true],.ink-text-editor-wrap,.ink-text-delete,.cloze-controls,.analysis-trigger,.analysis-card,.note-marker,.paragraph-analysis > summary,.source-info > summary,.ask,.listen-actions';
      const guardTouch=(event,surface,isMove)=>{
        if(!surface.classList.contains('pencil-mode') || onControl(event,surface))return;
        const list=[...(event.changedTouches||[]),...(event.touches||[])];
        const hasStylus=list.some(t=>t.touchType==='stylus');
        const activePen=!!(this.activeInk || penDownId!==null);
        const cooldownDrag=isMove && isPenCooldown() && (event.touches?.length||0)<=1;
        if(hasStylus || activePen || cooldownDrag)event.preventDefault();
      };
      const guardDocTouch=(event,isMove)=>{
        if(!this.pencilMode)return;
        if(event.target instanceof Element && event.target.closest('input,textarea,select,button,summary,a,.ink-text-editor-wrap'))return;
        const list=[...(event.changedTouches||[]),...(event.touches||[])];
        const hasStylus=list.some(t=>t.touchType==='stylus');
        const activePen=!!(this.activeInk || penDownId!==null);
        const inSidePanel=event.target instanceof Element && !!event.target.closest('#analysis-dock,#lookup-popover');
        if(hasStylus || activePen || (inSidePanel && isMove && isPenCooldown()))event.preventDefault();
      };
      document.addEventListener('touchstart',event=>guardDocTouch(event,false),{capture:true,passive:false});
      document.addEventListener('touchmove',event=>guardDocTouch(event,true),{capture:true,passive:false});
      document.addEventListener('selectstart',event=>{
        if(!this.pencilMode || this.inkTool==='lasso' || this.activeTextEditor)return;
        if(event.target instanceof Element && event.target.closest('input,textarea,[contenteditable="true"]'))return;
        event.preventDefault();
      },true);
      for(const surface of surfaces) {
        surface.addEventListener('touchstart',event=>guardTouch(event,surface,false),{passive:false});
        surface.addEventListener('touchmove',event=>guardTouch(event,surface,true),{passive:false});
        surface.addEventListener('pointerdown',event=>startOn(event,surface));
        surface.addEventListener('click',event=>{
          const del=event.target.closest('.ink-text-delete');
          if(!del || !surface.classList.contains('pencil-mode'))return;
          event.preventDefault();event.stopPropagation();
          const box=del.closest('.ink-text-box');
          const item=box && this.inkStrokes.find(s=>s.id===box.dataset.textId);
          if(item)this.commitInkEdit([item],[]);
        });
        surface.addEventListener('mousedown',event=>{
          if(event.button!==0 || event.ctrlKey || event.metaKey || event.altKey || this.shiftPencil)return;
          if(event.detail<2)return;
          if(event.target.closest?.(noTextDbl))return;
          event.preventDefault();
        });
        surface.addEventListener('dblclick',event=>{
          if(event.button!==0 || event.ctrlKey || event.metaKey || event.altKey || this.shiftPencil)return;
          if(event.target.closest?.(noTextDbl))return;
          const existing=textItemAt(surface,event.clientX,event.clientY,event.target);
          event.preventDefault();
          this.clearSelection?.();
          window.ReadingLookup?.close?.();
          window.ReadingLookup?.stop?.();
          if(existing)openTextEditor({surface,existing});
          else openTextEditor({surface,clientX:event.clientX,clientY:event.clientY,target:event.target});
        });
        surface.addEventListener('pointerleave',()=>eraserCursor.classList.add('hidden'));
        surface.addEventListener('scroll',()=>{if(this.activeInk?.surface===surface){this.activeInk.origin=null;this.activeInk.layerBase=null;}},{passive:true});
        surface.addEventListener('click',event=>filterClick(event,surface),true);
      }
    }

    setupClozePeek() {
      this.clozePeek=document.createElement('div');
      this.clozePeek.id='cloze-hover-answer';this.clozePeek.className='cloze-hover-answer hidden';
      this.clozePeek.setAttribute('role','tooltip');document.body.append(this.clozePeek);
      const passage=document.getElementById('passage');
      passage.addEventListener('pointerover',event=>{
        if(event.pointerType==='touch')return;
        const input=event.target.closest('.inline-blank');if(input)this.showClozePeek(input);
      });
      passage.addEventListener('pointerout',event=>{
        if(event.target.closest('.inline-blank')===this.peekTarget)this.hideClozePeek();
      });
      passage.addEventListener('focusin',event=>{
        if(event.target.matches('.inline-blank'))this.showClozePeek(event.target);
      });
      passage.addEventListener('focusout',()=>this.hideClozePeek());
      document.addEventListener('keydown',event=>{if(event.key==='Escape')this.hideClozePeek();});
      document.addEventListener('scroll',()=>this.hideClozePeek(),true);
      window.addEventListener('resize',()=>this.hideClozePeek());
      document.addEventListener('visibilitychange',()=>{if(document.hidden)this.hideClozePeek();});
    }
    showClozePeek(input) {
      this.hideClozePeek();
      const node=input.closest('.para'),label=node?.id.replace('paragraph-','');
      if(!node?.classList.contains('has-cloze') || node.classList.contains('is-blind') || this.state.cloze[label]?.hoverAnswers!==true)return;
      this.peekTarget=input;this.clozePeek.textContent=input.closest('.cloze-gap').dataset.token;
      this.clozePeek.classList.remove('hidden');
      const rect=input.getBoundingClientRect(),tip=this.clozePeek.getBoundingClientRect();
      this.clozePeek.style.left=`${Math.max(8,Math.min(rect.left+(rect.width-tip.width)/2,window.innerWidth-tip.width-8))}px`;
      this.clozePeek.style.top=`${rect.top-tip.height-8>=8?rect.top-tip.height-8:rect.bottom+8}px`;
      const descriptions=new Set((input.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean));
      descriptions.add(this.clozePeek.id);input.setAttribute('aria-describedby',[...descriptions].join(' '));
    }
    hideClozePeek() {
      if(this.peekTarget) {
        const remaining=(this.peekTarget.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id && id!==this.clozePeek.id);
        if(remaining.length)this.peekTarget.setAttribute('aria-describedby',remaining.join(' '));
        else this.peekTarget.removeAttribute('aria-describedby');
      }
      this.peekTarget=null;this.clozePeek.classList.add('hidden');this.clozePeek.textContent='';
    }
    clozeDraft(label) {
      const draft=this.state.cloze[label] ||= {percentage:30,seed:1,responses:{},hoverAnswers:false};
      if(!clozeKinds.includes(draft.kind))draft.kind='random';
      if(!clozeScopes.includes(draft.scope))draft.scope='paragraph';
      draft.targetSid ||= '';
      draft.responses ||= {};
      return draft;
    }
    toggleCloze(label) {
      const node=document.getElementById(`paragraph-${label}`),enabled=!node.classList.contains('has-cloze');
      node.classList.toggle('has-cloze',enabled);
      if(enabled)this.setBlind(label,false);
      const panel=this.panels.get(label);panel.querySelector('.cloze-controls').classList.toggle('hidden',!enabled);
      panel.querySelector('[data-act=cloze]').setAttribute('aria-pressed',String(enabled));
      this.renderCloze(label);this.persist();
    }
    clozeCandidates(original,draft) {
      const candidates=[];
      for(const sentence of original.querySelectorAll('.sentence')) {
        if(draft.scope==='sentence' && sentence.id!==draft.targetSid)continue;
        const words=[...sentence.querySelectorAll('.listen-token')];
        const item=(i,j,priority=0)=>{
          const first=words[i],last=words[j],{start}=first.dataset,{end}=last.dataset;
          return {first,last,priority,length:j-i+1,key:i===j?start:`${start}-${end}`};
        };
        if(draft.kind==='random') {words.forEach((_,i)=>candidates.push(item(i,i)));continue;}

        const hints=clozeHints(this.session.sentenceAnalysis?.[sentence.id]);
        const terms=words.map(word=>normalize(word.dataset.token)[0] || '');
        if(draft.kind==='focus') {
          terms.forEach((term,i)=>{
            const priority=hints.get(term)||0;
            if(priority===3 || contentWord(term))candidates.push(item(i,i,priority));
          });
          continue;
        }

        const between=document.createRange();
        const connected=words.map((word,i)=>{
          if(!i)return false;
          between.setStartAfter(clozeAnchor(words[i-1]));between.setEndBefore(clozeAnchor(word));
          return /^(?:\s+|-)$/.test(between.toString());
        });
        const phrases=[];
        for(let i=0;i<words.length;i++) {
          for(let j=i+1;j<words.length && j<i+6 && connected[j];j++) {
            const span=terms.slice(i,j+1),term=span.join(' ');
            const priority=Math.max(hints.get(term)||0,commonPhrases.test(term)?2:0);
            if(priority>1 || (priority===1 && span.length<words.length && span.some(contentWord)))phrases.push(item(i,j,priority));
          }
        }
        const disjoint=[];
        phrases.sort((a,b)=>b.priority-a.priority || b.length-a.length || a.first.dataset.start-b.first.dataset.start);
        for(const phrase of phrases) {
          const start=Number(phrase.first.dataset.start),end=Number(phrase.last.dataset.end);
          if(!disjoint.some(other=>start<Number(other.last.dataset.end) && end>Number(other.first.dataset.start)))disjoint.push(phrase);
        }
        candidates.push(...disjoint.sort((a,b)=>a.first.dataset.start-b.first.dataset.start));
      }
      return candidates;
    }
    selectedBlanks(label,candidates) {
      const d=this.clozeDraft(label);
      const hash=value=>{let n=2166136261;for(const ch of value){n^=ch.charCodeAt(0);n=Math.imul(n,16777619);}return n>>>0;};
      const ranked=[...candidates].sort((a,b)=>(d.seed===1?b.priority-a.priority:0) || hash(`${d.seed}:${a.key}`)-hash(`${d.seed}:${b.key}`));
      return new Set(ranked.slice(0,Math.max(1,Math.round(candidates.length*d.percentage/100))).map(item=>item.key));
    }
    insertClozeGap(candidate,draft,label,index,original,panel) {
      const {first,last,key,length}=candidate,range=document.createRange();
      range.setStartBefore(clozeAnchor(first));range.setEndAfter(clozeAnchor(last));
      const gap=document.createElement('span');gap.className=`listen-token cloze-gap${length>1?' cloze-phrase':''}`;
      Object.assign(gap.dataset,{start:first.dataset.start,end:last.dataset.end,sid:first.dataset.sid,token:range.toString(),key});
      // Keep the canonical word elements and punctuation so mode switches can restore the original DOM.
      gap._original=range.extractContents();
      gap.innerHTML=`<input type="text" class="inline-blank" aria-label="${esc(label)} 第 ${index} 空" data-position="${gap.dataset.start}" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(draft.responses[key]||'')}"><span class="inline-answer hidden"></span>`;
      range.insertNode(gap);
      const input=gap.querySelector('input');input.addEventListener('input',()=>{
        draft.responses[key]=input.value.slice(0,100);
        gap.classList.remove('cloze-correct','cloze-wrong');input.removeAttribute('aria-invalid');input.removeAttribute('title');
        original.querySelectorAll('.inline-answer').forEach(el=>el.classList.add('hidden'));
        panel.querySelector('.cloze-feedback').classList.add('hidden');panel.querySelector('[data-act=cloze-answer]').classList.add('hidden');this.persist();
      });
    }
    renderCloze(label) {
      this.hideClozePeek();
      const node=document.getElementById(`paragraph-${label}`),panel=this.panels.get(label),enabled=node.classList.contains('has-cloze'),d=this.clozeDraft(label);
      const original=node.querySelector('.para-text'),sentences=this.paragraphs.get(label).sentences;
      for(const gap of original.querySelectorAll('.cloze-gap'))gap.replaceWith(gap._original);
      if(d.scope==='sentence' && !sentences.some(s=>s.sid===d.targetSid))d.targetSid=this.currentSid(label) || '';

      const candidates=enabled?this.clozeCandidates(original,d):[],selected=this.selectedBlanks(label,candidates);
      const blanks=candidates.filter(item=>selected.has(item.key));
      for(const setting of panel.querySelectorAll('[data-cloze-setting]'))setting.value=d[setting.dataset.clozeSetting];
      panel.querySelector('.cloze-target').classList.toggle('hidden',d.scope!=='sentence');
      const density=panel.querySelector('.cloze-density');density.value=d.percentage;density.disabled=!candidates.length;
      density.style.setProperty('--seek-pct',`${Math.max(0,Math.min(100,((Number(d.percentage)-10)/90)*100))}%`);
      panel.querySelector('output').textContent=`${d.percentage}%`;
      panel.querySelector('.cloze-count').textContent=blanks.length?`${blanks.length} / ${candidates.length} ${d.kind==='phrase'?'组短语':'个词'}`:
        d.kind==='random'?'没有可挖的词。':`这${d.scope==='sentence'?'句':'段'}没有可挖的${d.kind==='phrase'?'短语':'重点词'}，可切换为随机。`;
      panel.querySelector('[data-act=cloze-check]').disabled=!blanks.length;
      panel.querySelector('[data-act=cloze-retry]').disabled=!blanks.length;
      panel.querySelector('[data-act=cloze-shuffle]').disabled=blanks.length>=candidates.length;
      panel.querySelector('.cloze-feedback').classList.add('hidden');panel.querySelector('[data-act=cloze-answer]').classList.add('hidden');
      panel.querySelector('[data-act=cloze-answer]').textContent='查看答案';
      blanks.forEach((candidate,index)=>this.insertClozeGap(candidate,d,label,index+1,original,panel));
      this.renderMarks();
      this.lastWord=null;
      this.syncSettings();
    }
    clozeAction(label,action) {
      const d=this.clozeDraft(label),node=document.getElementById(`paragraph-${label}`),panel=this.panels.get(label);
      if(action==='cloze-shuffle'){d.seed++;this.renderCloze(label);this.persist();return;}
      if(action==='cloze-retry'){
        for(const gap of node.querySelectorAll('.cloze-gap'))delete d.responses[gap.dataset.key];
        this.renderCloze(label);this.persist();return;
      }
      if(action==='cloze-check') {
        const fields=[...node.querySelectorAll('.inline-blank')];let good=0,empty=0;
        if(!fields.length)return;
        for(const field of fields) {
          const span=field.parentElement,correct=normalize(field.value).join(' ')===normalize(span.dataset.token).join(' ');
          if(correct)good++;if(!field.value.trim())empty++;
          span.classList.toggle('cloze-correct',correct);span.classList.toggle('cloze-wrong',!correct);
          field.setAttribute('aria-invalid',String(!correct));field.title=correct?'正确':field.value.trim()?'再听听这一空':'这一空还没填';
        }
        const feedback=panel.querySelector('.cloze-feedback');feedback.textContent=`${good===fields.length?'全部正确':'已检查'} · ${good} / ${fields.length} 空正确${empty?` · ${empty} 空未填`:''}。${good===fields.length?'可以调高比例，再听一遍。':'可继续重听，答案由你手动打开。'}`;
        feedback.classList.remove('hidden');panel.querySelector('[data-act=cloze-answer]').classList.remove('hidden');this.persist();return;
      }
      if(action==='cloze-answer') {
        const answers=[...node.querySelectorAll('.inline-answer')],show=answers.some(el=>el.classList.contains('hidden'));
        for(const el of answers){el.textContent=el.parentElement.dataset.token;el.classList.toggle('hidden',!show);}
        panel.querySelector('[data-act=cloze-answer]').textContent=show?'收起答案':'查看答案';
      }
    }
  }
  window.ReadingListening={mount:session=>new ListeningStudio(session)};
})();
