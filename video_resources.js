/* Link catalogue only: playback and viewing progress stay on the publisher's site. */
(() => {
  'use strict';
  const grid=document.getElementById('video-grid');
  if(!grid)return;
  const filters=document.getElementById('video-filters');
  const status=document.getElementById('video-library-status');
  const count=document.getElementById('video-count');
  let videos=null,loading=false,filter='all';
  const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const safeUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}};
  const duration=seconds=>`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
  function render() {
    const selected=videos.filter(v=>filter==='all'||v.platform===filter||(filter==='YouTube'&&safeUrl(v.youtubeUrl)));
    count.textContent=`${selected.length} 个视频`;
    filters.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.videoFilter===filter)));
    grid.innerHTML=selected.map(v=>`<article class="video-resource" aria-labelledby="video-${escape(v.id)}">
      <div class="video-resource-head"><span class="video-publisher" data-platform="${escape(v.platform)}">${escape(v.publisher||v.platform)}</span>${v.recommended?'<span class="video-recommended">建议先看</span>':''}</div>
      <h2 id="video-${escape(v.id)}">${escape(v.title)}</h2><div class="video-title-zh">${escape(v.titleZh)}</div>
      <div class="video-speaker">${escape(v.speaker||'')}</div><p class="video-description">${escape(v.description)}</p>
      <div class="video-resource-meta"><span>${duration(v.durationSeconds)}</span><span>建议 ${escape(v.difficulty)}</span><span>${escape(v.subtitleLabel)}</span></div>
      <div class="video-resource-actions"><a href="${escape(safeUrl(v.url))}" target="_blank" rel="noopener noreferrer">打开 ${escape(v.platform)} ↗</a>${safeUrl(v.youtubeUrl)?`<a href="${escape(safeUrl(v.youtubeUrl))}" target="_blank" rel="noopener noreferrer" title="YouTube 版本${v.youtubeDurationSeconds?' · '+duration(v.youtubeDurationSeconds):''}">YouTube ↗</a>`:''}</div>
    </article>`).join('');
    status.hidden=selected.length>0;
    status.textContent=selected.length?'':'这里还没有视频，换一个来源看看。';
  }
  async function load() {
    if(videos||loading)return;
    loading=true;grid.setAttribute('aria-busy','true');status.hidden=false;status.textContent='正在读取视频……';
    try {
      const response=await fetch('/api/video-resources',{cache:'no-store'});
      const data=await response.json();
      if(!response.ok||!Array.isArray(data.videos))throw Error('视频资料暂不可用，请重试。');
      const ids=new Set();
      videos=data.videos.filter(v=>{
        if(!v||!safeUrl(v.url)||typeof v.id!=='string'||!/^[a-z0-9-]+$/.test(v.id)||ids.has(v.id)||typeof v.title!=='string'||!Number.isInteger(v.durationSeconds)||v.durationSeconds<=0)return false;
        ids.add(v.id);return true;
      });
      render();
    } catch(error) {
      status.textContent=error.message||'视频资料暂不可用，请重试。';
      const retry=document.createElement('button');retry.className='btn';retry.textContent='重试';retry.addEventListener('click',load);status.append(retry);
    } finally {loading=false;grid.setAttribute('aria-busy','false');}
  }
  filters.addEventListener('click',event=>{const button=event.target.closest('[data-video-filter]');if(button){filter=button.dataset.videoFilter;if(videos)render();}});
  function navigate(){if(location.hash==='#videos')load();}
  window.addEventListener('hashchange',navigate);navigate();
})();

/* A separate, ordered learning route; videos remain on their original sites. */
(() => {
  'use strict';
  const content = document.getElementById('video-course-content');
  const status = document.getElementById('video-course-status');
  if (!content || !status) return;
  let loaded = false, loading = false;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const safeUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; } };
  const formatDuration = seconds => Number.isInteger(seconds) && seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
  function render(course) {
    let number = 0;
    const stages = course.stages.map((stage, index) => {
      const lessons = Array.isArray(stage.lessons) ? stage.lessons : [];
      return `<section class="video-course-stage" aria-labelledby="video-course-stage-${index}">
        <div class="video-course-stage-heading"><span class="video-course-stage-number">${String(index + 1).padStart(2, '0')}</span><div><h2 id="video-course-stage-${index}">${escape(stage.title)}</h2><p>${escape(stage.description)}</p></div></div>
        <ol class="video-course-lessons">${lessons.map(lesson => {
          number += 1;
          const url = safeUrl(lesson.url), duration = formatDuration(lesson.durationSeconds);
          const details = [duration, lesson.languageNote, lesson.availabilityNote].filter(Boolean);
          return `<li class="video-course-lesson"><span class="video-course-lesson-number">${String(number).padStart(2, '0')}</span><div class="video-course-lesson-body">
            <div class="video-course-source">${escape(lesson.source)}</div><h3>${escape(lesson.title)}</h3>
            <p>${escape(lesson.description)}</p>${details.length ? `<div class="video-course-meta">${details.map(item => `<span>${escape(item)}</span>`).join('')}</div>` : ''}
            ${url ? `<a class="video-course-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">前往观看 <span aria-hidden="true">↗</span></a>` : '<span class="video-course-unavailable">链接暂不可用</span>'}
          </div></li>`;
        }).join('')}</ol>
      </section>`;
    }).join('');
    const method = Array.isArray(course.method) ? course.method.filter(item => typeof item === 'string' && item.trim()) : [];
    content.innerHTML = `<header class="video-course-hero"><div class="video-course-eyebrow">WATCH · READ · UNDERSTAND</div><h1>${escape(course.title)}</h1><p>${escape(course.description)}</p></header>
      ${method.length ? `<section class="video-course-method" aria-labelledby="video-course-method-title"><h2 id="video-course-method-title">怎么学</h2><ol>${method.map(item => `<li>${escape(item)}</li>`).join('')}</ol></section>` : ''}
      <div class="video-course-route-heading"><h2>学习顺序</h2><p>跟着顺序选择感兴趣的内容，也可以随时回来继续。</p></div>${stages}`;
    status.hidden = true;
  }
  async function load() {
    if (loaded || loading) return;
    loading = true;
    status.hidden = false;
    status.textContent = '正在读取学习计划……';
    content.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/video-resources', {cache:'no-store'});
      const data = await response.json();
      if (!response.ok || !data.course || !Array.isArray(data.course.stages)) throw Error('学习计划暂时无法读取，请重试。');
      render(data.course);
      loaded = true;
    } catch (error) {
      status.textContent = error.message || '学习计划暂时无法读取，请重试。';
      const retry = document.createElement('button');
      retry.type = 'button'; retry.textContent = '重试'; retry.className = 'video-course-retry';
      retry.addEventListener('click', load); status.append(' ', retry);
    } finally {
      loading = false;
      content.setAttribute('aria-busy', 'false');
    }
  }
  function navigate() { if (location.hash === '#video-course') load(); }
  window.addEventListener('hashchange', navigate);
  navigate();
})();
