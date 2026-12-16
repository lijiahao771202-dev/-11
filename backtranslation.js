(() => {
  const byId = id => document.getElementById(id);
  const content = byId('bt-content'), list = byId('bt-sets'), status = byId('bt-status');
  const sidebar = byId('bt-sidebar-details');
  const layout = byId('bt-layout');
  const compact = window.matchMedia ? window.matchMedia('(max-width: 900px)') : null;
  const sidebarPreference = () => 'backtranslation.history.' + (compact?.matches ? 'compact' : 'desktop');
  function syncSidebar() {
    if (!sidebar) return;
    if (layout) layout.dataset.sidebarOpen = String(sidebar.open);
    const heading = sidebar.querySelector('summary');
    if (heading) {
      heading.title = sidebar.open ? '收起练习记录' : '展开练习记录';
      heading.setAttribute('aria-label', heading.title);
    }
  }
  function restoreSidebar() {
    if (!sidebar) return;
    let preference = null;
    try { preference = localStorage.getItem(sidebarPreference()); } catch (_) {}
    sidebar.open = preference === null ? !compact?.matches : preference === 'open';
    syncSidebar();
  }
  if (sidebar) {
    restoreSidebar();
    sidebar.addEventListener('toggle', event => {
      if (event.target !== sidebar) return;
      syncSidebar();
      try { localStorage.setItem(sidebarPreference(), sidebar.open ? 'open' : 'closed'); } catch (_) {}
    });
    if (compact?.addEventListener) compact.addEventListener('change', restoreSidebar);
    else if (compact?.addListener) compact.addListener(restoreSidebar);
  }
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const cache = new Map(), pending = new Map(), comparisonDrafts = new Map();
  const comparisonKey = (practiceId, questionId) => JSON.stringify([practiceId, questionId]);
  const comparisonVersion = '20261205-inline-editor-2';
  let comparisonLoading = null;
  let sets = [], trash = [], stats = {}, practice = null, index = 0, loadId = 0, timer = null, saving = null, grading = false, recordsBusy = false, recordMessage = null;
  let articleScope = null, allHistory = false, records = null;
  const indices = new Map();
  const trashIcon = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3.5 5.5h13m-8.5 3v6m4-6v6M5 5.5l.7 10.2a1.5 1.5 0 0 0 1.5 1.4h5.6a1.5 1.5 0 0 0 1.5-1.4L15 5.5M7.5 5.5v-2h5v2"/></svg>';

  function setStatus(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
    if (error) {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'bt-retry'; retry.dataset.retry = '';
      retry.textContent = '重试保存'; status.append(' ', retry);
    }
  }
  async function request(url, options) {
    const response = await fetch(url, options), data = await response.json();
    if (!response.ok) throw Error(data.error || '请求失败，请稍后重试');
    return data;
  }
  function post(url, data) {
    return request(url, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
  }
  function ensureComparison() {
    const cssPath = '/backtranslation_compare.css?v=' + comparisonVersion;
    if (!document.querySelector('link[href="' + cssPath + '"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet'; link.href = cssPath; document.head.append(link);
    }
    if (window.BacktranslationCompare?.renderAnswer && window.BacktranslationCompare?.renderReference) return Promise.resolve();
    if (comparisonLoading) return comparisonLoading;
    comparisonLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timeout = setTimeout(() => {script.remove(); reject(Error('句内标记加载失败，请重试。'));}, 5000);
      script.src = '/backtranslation_compare.js?v=' + comparisonVersion;
      script.onload = () => {
        clearTimeout(timeout);
        if (window.BacktranslationCompare?.renderAnswer && window.BacktranslationCompare?.renderReference) resolve();
        else reject(Error('句内标记加载失败，请重试。'));
      };
      script.onerror = () => {clearTimeout(timeout); script.remove(); reject(Error('句内标记加载失败，请重试。'));};
      document.head.append(script);
    }).finally(() => {comparisonLoading = null;});
    return comparisonLoading;
  }
  function queue(practiceId, questionId, patch) {
    const key = JSON.stringify([practiceId, questionId]);
    pending.set(key, {...(pending.get(key) || {}), ...patch});
    setStatus('正在保存…');
    clearTimeout(timer);
    timer = setTimeout(() => { flush().catch(() => {}); }, 500);
  }
  async function flush() {
    clearTimeout(timer); timer = null;
    if (saving) return saving;
    saving = (async () => {
      while (pending.size) {
        const [key, patch] = pending.entries().next().value;
        pending.delete(key);
        const [practiceId, questionId] = JSON.parse(key);
        try {
          await post('/api/backtranslation/progress', {practiceId, questionId, ...patch});
        } catch (error) {
          pending.set(key, {...patch, ...(pending.get(key) || {})});
          setStatus('保存失败，草稿仍在当前页面。', true);
          throw error;
        }
      }
      setStatus('已保存');
    })();
    try { await saving; } finally { saving = null; }
  }
  function stateFor(question) {
    return practice.state[question.id] ||= {chineseText:'', englishText:'', stage:1, chineseRevealed:false, revealed:false, hintsUsed:0};
  }
  function sourceLabel(source = {}, exam = {}) {
    const type = {'CET-4':'四级', 'CET-6':'六级', 'IELTS':'雅思'}[exam.type] || exam.type || '';
    const date = exam.year ? exam.year + ' 年' + (exam.month ? ' ' + exam.month + ' 月' : '') : '';
    const set = exam.set ? '第 ' + exam.set + ' 套' : '';
    const page = source.page ? (/^\d+$/.test(String(source.page)) ? '第 ' + source.page + ' 页' : source.page) : '';
    return [type, date, set, source.materialLabel, page].filter(Boolean).join(' · ');
  }
  function recordDate(value, label) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return '<span>' + label + ' <time datetime="' + escape(value) + '">' + escape(date.toLocaleDateString('zh-CN', {timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit'})) + '</time></span>';
  }
  function recordDates(item, deleted = false) {
    const created = recordDate(item.createdAt, item.createdAtSource === 'imported' ? '加入' : '创建');
    const activity = [recordDate(item.updatedAt, '最近练习'), recordDate(item.completedAt, '完成')].filter(Boolean).join('');
    const removed = deleted ? recordDate(item.deletedAt, '删除') : '';
    return '<span class="bt-set-dates">' + (created || '<span>创建日期未记录</span>') + activity + removed + '</span>';
  }
  function renderRecordMessage() {
    const box = byId('bt-record-message');
    if (!box) return;
    box.hidden = !recordMessage;
    box.dataset.error = String(Boolean(recordMessage?.error));
    box.innerHTML = recordMessage ? '<span>' + escape(recordMessage.text) + '</span>' +
      (recordMessage.restoreId ? '<button type="button" data-restore-id="' + escape(recordMessage.restoreId) + '" ' + (recordsBusy ? 'disabled' : '') + '>撤销</button>' : '') : '';
  }
  function renderSets() {
    byId('bt-set-count').textContent = sets.length + ' 组';
    byId('bt-overview').textContent = '累计完成 ' + (stats.completedCount || 0) + ' / ' + (stats.questionCount || 0) + ' 题 · 检查 ' + (stats.gradedCount || 0) + ' 次';
    list.innerHTML = sets.map(item => {
      const counts = '已完成 ' + (item.completedCount || 0) + '/' + (item.questionCount || 0) + ' 题 · 检查 ' + (item.gradedCount || 0) + ' 次';
      return '<div class="bt-set-row" ' + (practice?.id === item.id ? 'data-current="true"' : '') + '><button type="button" class="bt-set" data-set-id="' + escape(item.id) + '" ' + (practice?.id === item.id ? 'aria-current="true" ' : '') + (recordsBusy ? 'disabled ' : '') + '><strong>' + escape(item.title) + '</strong>' + recordDates(item) + '<small>' + escape(counts) + '</small></button><button type="button" class="bt-record-delete" data-delete-id="' + escape(item.id) + '" title="删除练习，可恢复" aria-label="删除练习：' + escape(item.title) + '" ' + (recordsBusy || grading ? 'disabled' : '') + '>' + trashIcon + '</button></div>';
    }).join('') || '<p class="bt-muted bt-record-empty">暂无练习。</p>';
    const trashDetails = byId('bt-trash-details'), trashList = byId('bt-trash'), trashCount = byId('bt-trash-count');
    if (trashDetails) trashDetails.hidden = !trash.length;
    if (trashCount) trashCount.textContent = trash.length + ' 组';
    if (trashList) trashList.innerHTML = trash.map(item => '<div class="bt-trash-row"><div><strong>' + escape(item.title) + '</strong>' + recordDates(item, true) + '</div><button type="button" class="bt-record-restore" data-restore-id="' + escape(item.id) + '" ' + (recordsBusy || grading ? 'disabled' : '') + '>恢复</button></div>').join('');
    renderRecordMessage();
  }
  function updateRecords(data) {
    records = data;
    const eligible = item => (item.modes || ['backtranslation']).includes('backtranslation') &&
      (articleScope === null || allHistory || item.articleId === articleScope);
    sets = (data.sets || []).filter(eligible);
    trash = (data.trash || []).filter(eligible);
    stats = {completedCount:0, questionCount:0, gradedCount:0};
    for(const item of sets)for(const key of Object.keys(stats))stats[key]+=item[key]||0;
    renderSets();
  }
  async function refreshSets() {
    const data = await request('/api/backtranslation/sets');
    updateRecords(data);
    return sets;
  }
  function renderEmpty() {
    content.innerHTML = articleScope && !allHistory
      ? '<div class="bt-empty"><h2>本文还没有回译练习</h2><p>是否准备由你决定。点击「准备练习」，复制请求发给 AI，即可按本文和你的学习情况选句改写。</p></div>'
      : '<div class="bt-empty"><h2>选择一组练习开始</h2><p>展开练习记录，选择题组；已删除的练习也可以恢复。</p><button type="button" data-open-history>查看练习记录</button></div>';
  }
  async function changeRecord(id, operation) {
    if (recordsBusy || grading) return;
    const item = [...sets, ...trash].find(record => record.id === id);
    if (!item) return;
    recordsBusy = true;
    content.inert = true;
    renderSets();
    try {
      await flush();
      ++loadId;
      const data = await post('/api/backtranslation/' + operation, {practiceId:id});
      cache.delete(id);
      updateRecords(data);
      if (operation === 'delete' && practice?.id === id) practice = null;
      if (!practice && sets.length) await openSet(sets[0].id);
      else if (!practice) renderEmpty();
      recordMessage = operation === 'delete'
        ? {text:'已删除「' + item.title + '」', restoreId:id}
        : {text:'已恢复「' + item.title + '」'};
    } catch (error) {
      recordMessage = {text:error.message, error:true};
    } finally {
      recordsBusy = false;
      content.inert = false;
      renderSets();
    }
  }
  async function openSet(id) {
    const active = ++loadId;
    try {
      await flush();
      if (active !== loadId) return;
      content.innerHTML = '<p class="bt-muted">正在读取练习…</p>';
      let data = cache.get(id);
      if (!data) data = await request('/api/backtranslation/set?id=' + encodeURIComponent(id));
      if (active !== loadId) return;
      if (!Array.isArray(data.questions) || !data.questions.length) throw Error('这组练习暂无题目');
      data.state ||= {};
      cache.set(id, data); practice = data;
      let remembered=indices.get(id)||0;
      try{remembered=Number(sessionStorage.getItem('article-practice.bt.index.'+id))||remembered;}catch{}
      index=Math.max(0,Math.min(data.questions.length-1,remembered));
      renderSets(); render();
    } catch (error) {
      if (active === loadId && !pending.size) content.innerHTML = '<p class="bt-error" role="alert">' + escape(error.message) + '</p>';
    }
  }
  function inlineReference(reference, label, lang) {
    if (window.BacktranslationCompare?.renderReference) return window.BacktranslationCompare.renderReference({reference, label, lang});
    return '<section class="bt-inline-reference bt-compare-reference"><h3>' + escape(label) + '</h3><p class="bt-compare-sentence" lang="' + lang + '">' + escape(reference) + '</p></section>';
  }
  function sizeAnswer() {
    const answer = byId('bt-answer');
    if (!answer || answer.hidden) return;
    answer.style.height = 'auto';
    answer.style.height = Math.max(86, answer.scrollHeight) + 'px';
  }
  function historyHtml(history) {
    if (!Array.isArray(history) || !history.length) return '';
    const entries = [...history].reverse().map(item => {
      const when = item.gradedAt ? new Date(item.gradedAt) : null;
      const date = when && !Number.isNaN(when.getTime()) ? when.toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}) : '时间未记录';
      const section = (label, items) => Array.isArray(items) && items.length
        ? '<p><strong>' + label + '</strong></p><ul>' + items.map(value => '<li>' + escape(value) + '</li>').join('') + '</ul>' : '';
      return '<article class="bt-history-entry"><h3>' + (item.stage === 1 ? '英译中' : '中译英') + ' · ' + escape(date) + '</h3>' + (item.stage === 2 && item.sourceChinese ? '<p><strong>当时的中文：</strong>' + escape(item.sourceChinese) + '</p>' : '') + '<p><strong>你的答案：</strong>' + escape(item.submittedText) + '</p>' +
        '<p>' + escape(item.summary) + '</p>' + section('做得好的地方', item.strengths) + section('需要注意', item.issues) +
        (item.corrected ? '<p><strong>修改建议：</strong>' + escape(item.corrected) + '</p>' : '') + section('进一步练习', item.suggestions) + '</article>';
    }).join('');
    return '<details class="bt-history"><summary>历次检查（' + history.length + '）</summary>' + entries + '</details>';
  }
  function render() {
    if (!practice) return;
    indices.set(practice.id,index);
    try{sessionStorage.setItem('article-practice.bt.index.'+practice.id,String(index));}catch{}
    const q = practice.questions[index], state = stateFor(q);
    if (state.stage === 2 && !(state.chineseText || '').trim()) {
      state.stage = 1;
      queue(practice.id, q.id, {stage:1});
    }
    const first = state.stage !== 2;
    const hintCount = Math.max(0, Math.min(Number(state.hintsUsed) || 0, q.hints?.length || 0));
    const nav = practice.questions.map((item, i) => {
      const itemState = practice.state[item.id] || {};
      const stages = new Set((itemState.gradeHistory || []).map(record => record.stage));
      const complete = stages.has(1) && stages.has(2);
      return '<button type="button" data-question="' + i + '" ' + (i === index ? 'aria-current="step"' : '') + ' data-complete="' + complete + '" aria-label="第 ' + (i + 1) + ' 题">' + (i + 1) + '</button>';
    }).join('');
    const hints = !first && hintCount ? '<section class="bt-section hint"><h3>提示</h3>' + q.hints.slice(0, hintCount).map(h => '<p>' + escape(typeof h === 'string' ? h : h.body) + '</p>').join('') + '</section>' : '';
    const vocabulary = Array.isArray(q.vocabulary) ? q.vocabulary.filter(item => item && typeof item.term === 'string' && item.term.trim() && typeof item.meaning === 'string' && item.meaning.trim()) : [];
    const vocabularyHint = vocabulary.length ? '<details class="bt-vocabulary"><summary>难词提示</summary><dl>' + vocabulary.map(item => '<div><dt lang="en">' + escape(item.term) + '</dt><dd>' + escape(item.meaning) + '</dd></div>').join('') + '</dl></details>' : '';
    const primaryAction = first
      ? '<button type="button" class="bt-primary" data-action="stage2">开始回译 <span aria-hidden="true">→</span></button>'
      : '<button type="button" class="bt-primary" data-action="grade" ' + (grading ? 'disabled' : '') + '>' + (grading ? '正在检查…' : '检查拼写') + '</button>';
    const secondaryAction = first
      ? '<button type="button" class="bt-secondary" data-action="grade" ' + (grading ? 'disabled' : '') + '>' + (grading ? '正在检查…' : '检查译文') + '</button>'
      : '<button type="button" class="bt-secondary" data-action="stage1">修改中文</button>';
    let referenceActions = first
      ? '<button type="button" data-action="chinese">' + (state.chineseRevealed ? '收起中文参考' : '看中文参考') + '</button>'
      : (hintCount < (q.hints?.length || 0) ? '<button type="button" data-action="hint">提示</button>' : '') + '<button type="button" data-action="answer">' + (state.revealed ? '收起英文参考' : '看英文参考') + '</button>';
    const feedback = first ? state.chineseFeedback : state.englishFeedback;
    const text = first ? state.chineseText || '' : state.englishText || '';
    const key = comparisonKey(practice.id, q.id), draftComparison = comparisonDrafts.get(key);
    const checked = Boolean(feedback && feedback.submittedText === text);
    const reviewOpened = !first && (comparisonDrafts.has(key) || checked);
    const comparisonReady = Boolean(window.BacktranslationCompare?.renderAnswer);
    const compare = !first && comparisonReady && draftComparison !== false &&
      (draftComparison === text || (feedback && feedback.submittedText === text));
    if (reviewOpened) referenceActions =
      (hintCount < (q.hints?.length || 0) ? '<button type="button" data-action="hint">提示</button>' : '') +
      (q.explanation ? '<button type="button" data-action="answer">' + (state.revealed ? '收起解析' : practice.articleId ? '看练习句解析' : '看原句解析') + '</button>' : '');
    const reference = first ? (state.chineseRevealed ? inlineReference(q.chinese, '中文参考', 'zh-Hans') : '')
      : (reviewOpened || state.revealed ? inlineReference(q.english, practice.articleId ? '练习参考句' : '原文', 'en') : '');
    const explanation = !first && state.revealed && q.explanation
      ? '<section class="bt-section"><h3>'+(practice.articleId?'练习句解析':'原句解析')+'</h3><p>' + escape(q.explanation) + '</p></section>' : '';
    const compareNote = compare ? '<p class="bt-workbench-note">' +
      (window.BacktranslationCompare.analyze({submitted:text, reference:q.english}).identical
        ? '词语与原句一致，已忽略大小写和标点。' : '点击标记修订；同义改写可以保留。') + '</p>' : '';
    const unavailable = reviewOpened && !comparisonReady
      ? '<p class="bt-workbench-note">句内标记暂未加载，仍可对照原文编辑。<button type="button" data-action="retry-comparison">重试加载</button></p>' : '';
    const source = sourceLabel(q.source || practice.source, q.exam || practice.exam);
    content.innerHTML = '<div class="bt-set-head"><div><h2>' + escape(practice.title) + '</h2>' + (source ? '<details class="bt-source"><summary>查看来源</summary><p>' + escape(source) + '</p></details>' : '') + '</div></div>' +
      (practice.articleId ? '<p class="ap-provenance">'+(articleScope&&practice.articleId!==articleScope?'基于其他文章':'基于本文')+' · AI 改写</p>' : '') +
      '<nav class="bt-question-nav" aria-label="回译题号"><span>题目</span>' + nav + '</nav>' +
      '<div class="bt-phase"><div class="bt-steps" aria-label="练习阶段"><strong ' + (first ? 'aria-current="step"' : '') + '>第一步 · 英译中</strong><strong ' + (!first ? 'aria-current="step"' : '') + '>第二步 · 中译英</strong></div><span>第 ' + (index + 1) + ' / ' + practice.questions.length + ' 题</span></div>' +
      '<p class="bt-prompt" lang="' + (first ? 'en' : 'zh-Hans') + '">' + escape(first ? q.english : state.chineseText) + '</p>' +
      vocabularyHint +
      '<div class="bt-workbench" data-reviewing="' + Boolean(compare) + '"><div class="bt-workbench-head"><label class="bt-label" for="bt-answer">' + (first ? '你的中文翻译' : '你的英文回译') + '</label>' +
      (compare ? '<button type="button" data-action="edit-english">继续编辑</button>' : '') + '</div>' +
      '<div class="bt-editor"><textarea id="bt-answer" class="bt-input" maxlength="2000"' + (compare ? ' hidden' : '') + ' placeholder="' + (first ? '写下中文翻译' : '根据中文写出英文') + '"></textarea>' +
      (compare ? window.BacktranslationCompare.renderAnswer({submitted:text, reference:q.english}) : '') + '</div>' + reference + compareNote + unavailable + '</div>' +
      '<div id="bt-feedback">' + (first && checked ? '<p class="bt-check-note" role="status">已保存，可对照上方参考译文修改。</p>' : '') + '</div>' +
      '<div class="bt-actions"><div class="bt-action-main">' + primaryAction + secondaryAction + '</div><div class="bt-action-tools">' + referenceActions + '<details class="bt-more-actions"><summary aria-label="更多练习操作" title="更多练习操作">···</summary><div><button type="button" class="bt-quiet" data-action="reset">重做本题</button></div></details></div></div>' +
      '<p class="bt-error" id="bt-grade-error" role="alert" hidden></p>' + hints + explanation + historyHtml(state.gradeHistory);
    byId('bt-answer').value = text;
    sizeAnswer();
  }
  function applyPatch(patch) {
    const q = practice.questions[index], state = stateFor(q);
    Object.assign(state, patch);
    queue(practice.id, q.id, patch);
    render();
  }
  async function grade() {
    if (grading || !practice) return;
    const selectedPractice = practice, question = practice.questions[index], state = stateFor(question);
    const stage = state.stage === 2 ? 2 : 1, field = stage === 1 ? 'chineseText' : 'englishText';
    const submittedText = state[field] || '';
    if (!submittedText.trim()) {
      const error = byId('bt-grade-error'); error.hidden = false; error.textContent = '请先填写答案。'; return;
    }
    grading = true; render(); renderSets();
    try {
      await flush();
      if (state[field] !== submittedText) throw Error('答案已修改，请重新检查。');
      const data = await post('/api/backtranslation/grade', {practiceId:selectedPractice.id, questionId:question.id, stage, text:submittedText});
      const feedbackKey = stage === 1 ? 'chineseFeedback' : 'englishFeedback';
      if (state[field] === data.feedback?.submittedText && (stage !== 2 || state.chineseText === data.feedback?.sourceChinese)) {
        state[feedbackKey] = data.feedback;
        comparisonDrafts.delete(comparisonKey(selectedPractice.id, question.id));
        if (stage === 1) {
          state.chineseRevealed = true;
          queue(selectedPractice.id, question.id, {chineseRevealed:true});
        }
      }
      if (Array.isArray(data.state?.gradeHistory)) state.gradeHistory = data.state.gradeHistory;
      await refreshSets().catch(() => {});
      if (practice === selectedPractice && practice.questions[index].id === question.id) render();
    } catch (error) {
      if (practice === selectedPractice && practice.questions[index].id === question.id && (state.stage === 2 ? 2 : 1) === stage) {
        const box = byId('bt-grade-error'); if (box) {box.hidden = false; box.textContent = error.message;}
      }
    } finally {
      grading = false;
      renderSets();
      const button = content.querySelector('[data-action="grade"]');
      if (button) {button.disabled = false; button.textContent = practice && stateFor(practice.questions[index]).stage === 2 ? '检查拼写' : '检查译文';}
    }
  }
  content.addEventListener('input', event => {
    if (!event.target.matches('#bt-answer') || !practice) return;
    const q = practice.questions[index], state = stateFor(q), field = state.stage === 2 ? 'englishText' : 'chineseText';
    const key = comparisonKey(practice.id, q.id);
    if (field === 'englishText' && (comparisonDrafts.has(key) || (state.englishFeedback && state.englishFeedback.submittedText === (state.englishText || '')))) comparisonDrafts.set(key, false);
    else comparisonDrafts.delete(key);
    state[field] = event.target.value;
    state[state.stage === 2 ? 'englishFeedback' : 'chineseFeedback'] = null;
    if (field === 'chineseText') state.englishFeedback = null;
    const feedback = byId('bt-feedback'); if (feedback) feedback.innerHTML = '';
    sizeAnswer();
    queue(practice.id, q.id, {[field]:state[field]});
  });
  content.addEventListener('click', event => {
    const change = event.target.closest('[data-bt-compare-edit]');
    if (change && practice && !grading && !recordsBusy) {
      const q = practice.questions[index], state = stateFor(q);
      if (state.stage !== 2) return;
      const result = window.BacktranslationCompare?.apply(state.englishText || '', change);
      if (!result || result.text.length > 2000) {
        const error = byId('bt-grade-error');
        error.hidden = false; error.textContent = '句子已更新，请重新检查后修订。';
        return;
      }
      state.englishText = result.text;
      state.englishFeedback = null;
      comparisonDrafts.set(comparisonKey(practice.id, q.id), result.text);
      queue(practice.id, q.id, {englishText:result.text});
      render();
      (content.querySelector('[data-bt-compare-edit]') || content.querySelector('[data-action="edit-english"]'))?.focus({preventScroll:true});
      return;
    }
    if (event.target.closest('[data-open-history]')) {
      if (sidebar) {sidebar.open = true; syncSidebar(); sidebar.querySelector('summary')?.focus();}
      return;
    }
    const questionButton = event.target.closest('[data-question]');
    if (questionButton && practice) {index = Number(questionButton.dataset.question); render(); return;}
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action || !practice) return;
    const state = stateFor(practice.questions[index]), q = practice.questions[index];
    if (action === 'edit-english') {
      comparisonDrafts.set(comparisonKey(practice.id, q.id), false);
      render(); byId('bt-answer').focus();
      return;
    }
    if (action === 'retry-comparison') {
      ensureComparison().then(() => render()).catch(error => {const box = byId('bt-grade-error'); if (box) {box.hidden = false; box.textContent = error.message;}});
      return;
    }
    if (action === 'grade') {grade(); return;}
    if (action === 'chinese') applyPatch({chineseRevealed:!state.chineseRevealed});
    if (action === 'answer') applyPatch({revealed:!state.revealed});
    if (action === 'hint') applyPatch({hintsUsed:Math.min((state.hintsUsed || 0) + 1, q.hints?.length || 0)});
    if (action === 'stage2') {
      if (!(state.chineseText || '').trim()) {
        const error = byId('bt-grade-error');
        error.hidden = false; error.textContent = '请先写下你的中文翻译。';
        byId('bt-answer').focus();
        return;
      }
      applyPatch({stage:2, revealed:false});
    }
    if (action === 'stage1') applyPatch({stage:1});
    if (action === 'reset') {
      comparisonDrafts.delete(comparisonKey(practice.id, q.id));
      state.chineseFeedback = null; state.englishFeedback = null;
      applyPatch({chineseText:'', englishText:'', stage:1, chineseRevealed:false, revealed:false, hintsUsed:0});
    }
  });
  list.addEventListener('click', event => {
    const remove = event.target.closest('[data-delete-id]');
    if (remove) {changeRecord(remove.dataset.deleteId, 'delete'); return;}
    if (recordsBusy) return;
    const button = event.target.closest('[data-set-id]');
    if (button && button.dataset.setId !== practice?.id) openSet(button.dataset.setId);
    if (button && sidebar && compact?.matches) sidebar.open = false;
  });
  byId('bt-trash')?.addEventListener('click', event => {
    const button = event.target.closest('[data-restore-id]');
    if (button) changeRecord(button.dataset.restoreId, 'restore');
  });
  byId('bt-record-message')?.addEventListener('click', event => {
    const button = event.target.closest('[data-restore-id]');
    if (button) changeRecord(button.dataset.restoreId, 'restore');
  });
  status.addEventListener('click', event => {if (event.target.closest('[data-retry]')) flush().catch(() => {});});
  async function enterBacktranslation() {
    try {
      await ensureComparison().catch(() => {});
      await refreshSets();
      if (practice && !sets.some(item => item.id === practice.id)) {cache.delete(practice.id); practice = null;}
      if (!practice && sets.length) await openSet(sets[0].id);
      else if (!practice) renderEmpty();
    } catch (error) {list.innerHTML = '<p class="bt-error" role="alert">' + escape(error.message) + '</p>';}
  }
  window.Backtranslation = {
    flush,
    async setScope(articleId, history=false) {
      await flush();
      articleScope=articleId;allHistory=history;
      await enterBacktranslation();
    },
    async refresh(){cache.clear();await enterBacktranslation();}
  };
  function navigate() {
    const courseReader = /^#knowledge\/[a-z0-9-]+\/read$/.test(location.hash);
    const knowledge = location.hash === '#knowledge' || location.hash.startsWith('#knowledge/');
    const legacy=location.hash==='#backtranslation';
    const view = location.hash === '#video-course' ? 'video-course' : location.hash === '#videos' ? 'videos' : knowledge && !courseReader ? 'knowledge' : 'reading';
    document.body.dataset.studyView = view;
    document.title = view === 'video-course' ? '视频精读课 · 英语学习' : view === 'videos' ? '视频听力 · 英语学习' : view === 'backtranslation' ? '回译练习 · 英语学习' : view === 'knowledge' ? '用AIX英语学知识 · 英语学习' : (byId('title')?.textContent || '阅读') + ' · 英语学习';
    byId('backtranslation').hidden = view !== 'reading' || document.body.dataset.readerMode!=='backtranslation';
    const videos = byId('video-library');
    if (videos) videos.hidden = view !== 'videos';
    const videoCourse = byId('video-course');
    if (videoCourse) videoCourse.hidden = view !== 'video-course';
    document.querySelectorAll('.study-navigation a').forEach(link => {
      if (link.dataset.studyView === (knowledge ? 'knowledge' : view)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (view !== 'reading') {
      const player = window.readingListening;
      if (player) {player.request++; player.cancelWait(); player.audio.pause(); player.remember();}
      window.ReadingLookup?.stop?.();
    }
    if (legacy) {
      window.articlePracticeLegacyRequested=true;
      window.ArticlePractice?.openLegacy();
    }
    if (pending.size) flush().catch(() => {});
    window.KnowledgeCourses?.navigate(view === 'knowledge');
    window.dispatchEvent(new CustomEvent('study-view-change',{detail:{view}}));
  }
  window.addEventListener('hashchange', navigate);
  window.addEventListener('resize', sizeAnswer);
  window.addEventListener('pagehide', () => {if (pending.size) flush().catch(() => {});});
  navigate();
})();
