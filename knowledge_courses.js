(() => {
  'use strict';
  const panel = document.getElementById('knowledge-library');
  let request = 0;
  let course;
  let opening = false;
  let feedbackDialog = null;
  let feedbackEditorId = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function link(text, hash, className) {
    const node = element('a', text, className);
    node.href = hash;
    return node;
  }

  function button(text, className) {
    const node = element('button', text, className);
    node.type = 'button';
    return node;
  }

  async function getJSON(url, body) {
    const response = await fetch(url, body && {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || '暂时无法载入，请重试。');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function message(text, isError = false) {
    const node = element('p', text, 'knowledge-message');
    node.setAttribute('role', isError ? 'alert' : 'status');
    return node;
  }

  function renderIndex(data) {
    const heading = element('header', '', 'knowledge-hero');
    heading.append(element('h1', '用AIX英语学知识'), element('p', '用英语学习知识，读懂身边的世界。'));
    const subjects = element('div', '', 'knowledge-subjects');
    for (const subject of data.subjects) {
      const card = link('', '#knowledge/' + subject.id, 'knowledge-subject');
      card.append(
        element('h2', subject.name),
        element('p', subject.description),
        element('span', subject.total + ' 篇课程 · 查看目录 →', 'knowledge-accent')
      );
      subjects.append(card);
    }
    if (!data.subjects.length) subjects.append(message('暂无可用的学科。'));
    panel.replaceChildren(heading, subjects);
  }

  function renderAssessment(data) {
    const card = element('section', '', 'knowledge-card knowledge-assessment');
    card.append(element('h2', '我的评估'));
    if (data.reviewDate) {
      const date = element('time', data.reviewDate);
      date.dateTime = data.reviewDate;
      const updated = element('p', 'AI 教学复盘 · ', 'knowledge-review-date');
      updated.append(date);
      card.append(updated);
    }
    if (data.baseline) card.append(element('p', data.baseline));
    if (data.reviewSummary) card.append(element('p', data.reviewSummary));
    if (data.reviewFocus) card.append(element('p', data.reviewFocus, 'knowledge-guidance'));
    if (data.lessonsObserved) {
      card.append(element('p', '最近 ' + data.lessonsObserved + ' 篇的首次作答'));
      const grid = element('div', '', 'knowledge-metrics');
      for (const [label, metric] of [['英语阅读', data.reading], ['概念应用', data.application]]) {
        const item = element('div', '', 'knowledge-metric');
        item.append(element('h3', label));
        if (metric.total) {
          item.append(
            element('strong', metric.independent + ' / ' + metric.total),
            element('p', '无提示独立答对'),
            element('p', '答对 ' + metric.correct + ' 题 · 用提示 ' + metric.withHints + ' 题 · 蒙题 ' + metric.guessed + ' 题')
          );
        } else {
          item.append(element('p', '待积累作答'));
        }
        grid.append(item);
      }
      card.append(grid);
    } else {
      card.append(element('p', '已读文章、划线和个人笔记可帮助回顾学习过程。'));
    }
    if (data.recurringTopics.length) {
      card.append(element('p', '多次卡住的阅读点 · ' + data.recurringTopics.join('、')));
    }
    if (data.fluency && data.fluency.signal && data.fluency.signal !== 'insufficient') {
      card.append(element('p', data.fluency.summary));
    }
    if (data.guidance !== data.fluency?.summary && (data.lessonsObserved >= 2 || (data.completedArticles && data.completedArticles.length) || (data.recentMarks && data.recentMarks.length) || (data.ankiVocab && data.ankiVocab.words && data.ankiVocab.words.length))) {
      card.append(element('p', data.guidance, 'knowledge-guidance'));
    }
    if (data.completedArticles && data.completedArticles.length) {
      const done = element('details', '', 'knowledge-baseline');
      const list = element('ul');
      done.append(element('summary', '最近已读完成（本课 ' + (data.courseCompletedCount || 0) + ' 篇 · 总计 ' + (data.totalCompletedCount || data.completedArticles.length) + ' 篇）'));
      for (const art of data.completedArticles.slice(0, 6)) {
        const item = element('li');
        const mode = art.completedBy === 'both' ? '已读+答题' : art.completedBy === 'marked_read' ? '标为已读' : '已交齐答题';
        const stamp = art.readAt ? ' · ' + art.readAt.slice(0, 16).replace('T', ' ') : '';
        item.append(element('p', art.title + '（' + mode + stamp + '）'));
        list.append(item);
      }
      done.append(list);
      card.append(done);
    }
    if (data.recentMarks && data.recentMarks.length) {
      const marks = element('details', '', 'knowledge-baseline');
      const list = element('ul');
      marks.append(element('summary', '最近划线与笔记（' + data.recentMarks.length + '）'));
      for (const mark of data.recentMarks) {
        const item = element('li');
        const label = mark.colorLabel ? '[' + mark.colorLabel + '] ' : '';
        const stamp = mark.updatedAt ? ' · ' + mark.updatedAt.slice(0, 16).replace('T', ' ') : '';
        item.append(element('q', label + mark.quote + stamp));
        if (mark.note) item.append(element('p', mark.note));
        list.append(item);
      }
      marks.append(list);
      card.append(marks);
    }
    if (data.ankiVocab && data.ankiVocab.words && data.ankiVocab.words.length) {
      const vocab = element('details', '', 'knowledge-baseline');
      const list = element('ul');
      const grad = data.ankiVocab.graduatedCount ? ' · 已自动毕业 ' + data.ankiVocab.graduatedCount + ' 词' : '';
      vocab.append(element('summary', 'Anki 活跃生词追踪（' + data.ankiVocab.words.length + grad + '）'));
      for (const entry of data.ankiVocab.words) {
        const item = element('li');
        const tag = entry.lapses > 0 ? ' · 遗忘 ' + entry.lapses + ' 次' : '';
        item.append(element('p', entry.word + (entry.meaning ? ' — ' + entry.meaning : '') + tag));
        list.append(item);
      }
      vocab.append(list);
      card.append(vocab);
    }
    if (data.recentQuestions.length) {
      const notes = element('details', '', 'knowledge-baseline');
      const list = element('ul');
      notes.append(element('summary', '最近划线提问'));
      for (const note of data.recentQuestions) {
        const item = element('li');
        item.append(element('q', note.quote), element('p', note.question));
        list.append(item);
      }
      notes.append(list);
      card.append(notes);
    }
    return card;
  }

  function renderPlan(markdown) {
    const details = element('details', '', 'knowledge-card knowledge-plan');
    details.append(element('summary', '学习计划'));
    const body = element('div', '', 'knowledge-plan-body');
    let list = null;
    for (const sourceLine of markdown.split('\n')) {
      const line = sourceLine.trim();
      if (line.startsWith('- ')) {
        if (!list) {
          list = element('ul');
          body.append(list);
        }
        list.append(element('li', line.slice(2)));
        continue;
      }
      list = null;
      if (line.startsWith('## ')) body.append(element('h3', line.slice(3)));
      else if (line && !line.startsWith('# ')) body.append(element('p', line));
    }
    details.append(body);
    return details;
  }

  function feedbackDate(stamp) {
    return new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false}).format(new Date(stamp));
  }

  function renderFeedbackTimeline(data, lessons) {
    const section = element('details', '', 'knowledge-card knowledge-feedback-history');
    section.append(element('summary', '我的文章反馈 · ' + (data?.count || 0) + ' 篇'));
    section.append(element('p', '最新建议优先参考，较早意见逐渐降低影响；长期建议会保留。'));
    if (!data?.recent?.length) {
      section.append(element('p', '在课程目录点「评价」，或在正文下方写下反馈。'));
      return section;
    }
    for (const row of data.recent) {
      const item = element('article', '', 'knowledge-feedback-entry');
      item.append(element('h3', row.title + ' · ' + row.authorLabel),
        element('time', feedbackDate(row.updatedAt) + (row.lasting ? ' · 本学科长期建议' : '')));
      const ratings = element('div', '', 'knowledge-feedback-tags');
      for (const dim of data.dimensions) {
        if (row.ratings[dim.id]) ratings.append(element('span', dim.label + ' · ' + dim.choices[row.ratings[dim.id] - 1]));
      }
      item.append(ratings);
      if (row.suggestion) item.append(element('p', row.suggestion, 'knowledge-feedback-suggestion'));
      if (lessons.some(lesson => lesson.articleId === row.articleId && isAvailable(lesson.status))) {
        const open = button('查看文章', 'knowledge-feedback-link');
        open.dataset.openLesson = row.articleId;
        const edit = button('修改评价', 'knowledge-feedback-link');
        edit.dataset.feedbackArticle = row.articleId;
        item.append(open, edit);
      }
      section.append(item);
    }
    return section;
  }

  function mountArticleFeedback(session) {
    const host = document.getElementById('knowledge-article-feedback');
    if (!host || !session.knowledgeCourse || host.dataset.articleId === session.id) return;
    host.hidden = false;
    host.dataset.articleId = session.id;
    const author = session.authorship?.assistant
      ? session.authorship.assistant + (session.authorship.model ? '（' + session.authorship.model + '）' : '') : '作者未记录';
    document.getElementById('title').textContent = session.title + ' · ' + author;
    if ((document.body.dataset.studyView || 'reading') === 'reading') document.title = session.title + ' · ' + author + ' · 英语学习';
    const details = element('details', '', 'knowledge-article-feedback');
    const summary = element('summary', '评价这篇文章');
    const content = element('div', '', 'knowledge-feedback-body');
    details.append(summary, content);
    host.replaceChildren(details);
    let loaded = false;
    const editor = createFeedbackEditor(content, session, saved => {
      summary.textContent = saved.withdrawn ? '评价这篇文章' : '我的文章反馈 · 已保存';
    });
    details.addEventListener('toggle', () => {
      if (details.open && !loaded) { loaded = true; editor.load(); }
    });
  }

  function createFeedbackEditor(content, session, onSaved, onLoaded) {
    let sequence = 0;
    let disposed = false;
    let currentRevision = 0;
    let editorStatus, latestButton;
    const editorId = ++feedbackEditorId;
    const notify = event => {
      const change = event.detail;
      if (!disposed && editorStatus && change.articleId === session.id && change.courseId === session.knowledgeCourse
          && change.feedback.revision !== currentRevision) {
        editorStatus.textContent = '反馈已在其他位置更新，可先载入最新反馈。本机草稿会保留。';
        latestButton.hidden = false;
      }
    };
    window.addEventListener('knowledge-feedback-saved', notify);

    async function load() {
      const requestId = ++sequence;
      content.replaceChildren(message('正在读取反馈……'));
      try {
        const result = await getJSON('/api/knowledge-feedback?' + new URLSearchParams({courseId: session.knowledgeCourse, articleId: session.id}));
        if (disposed || sequence !== requestId) return;
        render(result);
      } catch (error) {
        if (disposed || sequence !== requestId) return;
        const retry = button('重试', 'btn');
        retry.addEventListener('click', load);
        content.replaceChildren(message(error.message, true), retry);
      }
    }

    function render(result) {
      let saved = result.feedback;
      onLoaded?.(saved);
      currentRevision = saved.revision || 0;
      let ratings = {...(!saved.withdrawn && saved.ratings || {})};
      let busy = false;
      const draftKey = 'knowledge.article-feedback.v1.' + session.knowledgeCourse + '.' + session.id;
      let draft;
      try { draft = JSON.parse(localStorage.getItem(draftKey)); } catch {}
      const canRestore = draft && draft.revision === (saved.revision || 0);
      if (canRestore) ratings = {...draft.ratings};
      const form = element('form');
      form.append(element('p', '每项都可选填。评分与建议会帮助后续文章改进，不影响完成标记。', 'knowledge-feedback-intro'));
      const grid = element('div', '', 'knowledge-feedback-dimensions');
      const more = element('details', '', 'knowledge-feedback-more');
      const moreSummary = element('summary');
      const advanced = result.dimensions.filter(dim => dim.advanced);
      const advancedGroups = new Map();
      more.append(moreSummary);
      function refreshMore() {
        const count = advanced.filter(dim => ratings[dim.id]).length;
        moreSummary.textContent = '更多维度 · ' + (count ? '已评 ' + count + ' / ' + advanced.length : advanced.length + ' 项选填');
      }
      refreshMore();
      const refreshRatings = [];
      for (const dim of result.dimensions) {
        const field = element('fieldset', '', 'knowledge-feedback-dimension');
        const legend = element('legend', dim.label);
        const state = element('span', '', 'knowledge-feedback-choice-state');
        legend.append(state); field.append(legend);
        if (dim.hint) field.append(element('p', dim.hint, 'knowledge-feedback-hint'));
        const choices = element('div', '', 'knowledge-feedback-choices');
        const nodes = [];
        dim.choices.forEach((label, index) => {
          const option = button(label);
          option.dataset.ratingDimension = dim.id;
          option.dataset.ratingValue = String(index + 1);
          option.addEventListener('click', () => {
            if (ratings[dim.id] === index + 1) delete ratings[dim.id];
            else ratings[dim.id] = index + 1;
            refresh(); refreshMore(); remember();
          });
          nodes.push(option); choices.append(option);
        });
        function refresh() {
          nodes.forEach((node, i) => node.setAttribute('aria-pressed', String(ratings[dim.id] === i + 1)));
          state.textContent = ratings[dim.id] ? dim.choices[ratings[dim.id] - 1] : '未评价';
        }
        refreshRatings.push(refresh); refresh();
        field.append(choices);
        if (dim.advanced) {
          if (!advancedGroups.has(dim.group)) {
            const group = element('section', '', 'knowledge-feedback-dimensions knowledge-feedback-group');
            group.append(element('h3', dim.group)); more.append(group); advancedGroups.set(dim.group, group);
          }
          advancedGroups.get(dim.group).append(field);
        } else grid.append(field);
      }
      const label = element('label', '下一篇你希望怎样改进？', 'knowledge-feedback-label');
      const suggestion = element('textarea');
      suggestion.id = 'knowledge-feedback-suggestion-' + editorId;
      label.htmlFor = suggestion.id;
      suggestion.rows = 3; suggestion.maxLength = 3000;
      suggestion.placeholder = '例如：讲清机制再举例；保持知识深度，英文句子再清楚一点……';
      suggestion.value = canRestore ? draft.suggestion : !saved.withdrawn && saved.suggestion || '';
      const lastingLabel = element('label', '', 'knowledge-feedback-lasting');
      const lasting = element('input'); lasting.type = 'checkbox';
      lasting.checked = canRestore ? draft.lasting : !saved.withdrawn && saved.lasting || false;
      lastingLabel.append(lasting, element('span', '将这条建议作为本学科长期偏好'));
      const actions = element('div', '', 'knowledge-feedback-actions');
      const save = button('保存反馈', 'btn primary'); save.type = 'submit';
      const withdraw = button('撤回反馈', 'knowledge-feedback-link');
      withdraw.hidden = !saved.revision || saved.withdrawn;
      const status = message('');
      if (canRestore) status.textContent = '已恢复本机未保存的草稿。';
      else if (saved.updatedAt) status.textContent = (saved.withdrawn ? '反馈已撤回 · ' : '已保存 · ') + feedbackDate(saved.updatedAt);
      const latest = button('载入最新反馈', 'knowledge-feedback-link'); latest.hidden = true;
      editorStatus = status; latestButton = latest;
      latest.addEventListener('click', load);
      actions.append(save, withdraw);
      form.append(grid, more, label, suggestion, lastingLabel, actions, status, latest);
      content.replaceChildren(form);
      if (draft && !canRestore) {
        const restore = button('恢复本机未保存的建议', 'knowledge-feedback-link');
        const warning = message('另一页面已有较新的反馈。本机旧草稿仍保留，可选择恢复后再编辑。');
        restore.addEventListener('click', () => {
          ratings = {...draft.ratings}; suggestion.value = draft.suggestion; lasting.checked = draft.lasting;
          refreshRatings.forEach(refresh => refresh()); refreshMore(); remember(); warning.remove(); restore.remove();
        });
        form.append(warning, restore);
      }
      function remember() {
        try { localStorage.setItem(draftKey, JSON.stringify({revision: saved.revision || 0, ratings,
          suggestion: suggestion.value, lasting: lasting.checked})); } catch {}
        status.textContent = '尚未保存';
      }
      suggestion.addEventListener('input', remember); lasting.addEventListener('change', remember);
      form.addEventListener('submit', event => { event.preventDefault(); submit('save'); });
      withdraw.addEventListener('click', () => submit('withdraw'));
      async function submit(action) {
        if (busy) return;
        busy = true;
        const restoreFocus = form.contains(document.activeElement);
        const controls = [...form.querySelectorAll('button, input, textarea')];
        controls.forEach(control => { control.disabled = true; });
        status.textContent = '正在保存……';
        status.setAttribute('role', 'status');
        try {
          const response = await getJSON('/api/knowledge-feedback', {courseId: session.knowledgeCourse,
            articleId: session.id, revision: saved.revision || 0, ratings, suggestion: suggestion.value,
            lasting: lasting.checked, action});
          try { localStorage.removeItem(draftKey); } catch {}
          if (!disposed) {
            render({...result, feedback: response.feedback});
            if (restoreFocus) content.querySelector('button[type="submit"]')?.focus({preventScroll: true});
          }
          onSaved?.(response.feedback);
          window.dispatchEvent(new CustomEvent('knowledge-feedback-saved', {detail: {
            courseId: session.knowledgeCourse, articleId: session.id, feedback: response.feedback}}));
        } catch (error) {
          status.textContent = error.message;
          status.setAttribute('role', 'alert');
          latest.hidden = error.status !== 409;
        } finally {
          busy = false; controls.forEach(control => { control.disabled = false; });
        }
      }
    }
    return {load, dispose() { disposed = true; ++sequence; window.removeEventListener('knowledge-feedback-saved', notify); }};
  }

  function updateFeedbackButton(control, lesson, data) {
    const record = data?.recent?.find(row => row.articleId === lesson.articleId);
    control.textContent = record ? '已评价' : '评价';
    control.classList.toggle('is-reviewed', !!record);
    control.setAttribute('aria-label', (record ? '修改评价' : '评价文章') + ' · ' + lesson.title);
    control.title = record ? '最近修改 · ' + feedbackDate(record.updatedAt) : '评价这篇文章';
  }

  async function refreshCourseFeedback(active) {
    const version = active.feedbackRefresh = (active.feedbackRefresh || 0) + 1;
    try {
      const data = await getJSON('/api/knowledge/' + active.slug);
      if (course !== active || active.feedbackRefresh !== version) return;
      active.data.articleFeedback = data.articleFeedback;
      const lessons = active.data.stages.flatMap(stage => stage.lessons);
      const previous = panel.querySelector('.knowledge-feedback-history');
      const next = renderFeedbackTimeline(data.articleFeedback, lessons);
      next.open = previous?.open || false;
      previous?.replaceWith(next);
      for (const control of panel.querySelectorAll('.knowledge-lesson-feedback')) {
        const lesson = lessons.find(item => item.articleId === control.dataset.feedbackArticle);
        if (lesson) updateFeedbackButton(control, lesson, data.articleFeedback);
      }
    } catch {
      if (course === active) {
        active.openError.textContent = '反馈已保存，目录暂未更新。稍后重新打开课程即可查看。';
        active.openError.hidden = false;
      }
    }
  }

  function closeFeedbackDialog() {
    if (feedbackDialog?.open) feedbackDialog.close();
  }

  function openFeedbackDialog(active, lesson, trigger) {
    closeFeedbackDialog();
    const dialog = element('dialog', '', 'knowledge-feedback-dialog');
    const headingId = 'knowledge-feedback-dialog-title';
    dialog.setAttribute('aria-labelledby', headingId);
    const header = element('header', '', 'knowledge-feedback-dialog-header');
    const heading = element('div');
    const title = element('h2', '评价文章'); title.id = headingId;
    heading.append(title, element('p', lesson.title), element('span', lesson.authorLabel || '作者未记录'));
    const stamp = element('time', '', 'knowledge-feedback-dialog-date');
    heading.append(stamp);
    const close = button('×', 'knowledge-feedback-dialog-close');
    close.setAttribute('aria-label', '关闭评价');
    close.addEventListener('click', () => dialog.close());
    header.append(heading, close);
    const content = element('div', '', 'knowledge-feedback-body');
    dialog.append(header, content);
    const editor = createFeedbackEditor(content, {id: lesson.articleId, knowledgeCourse: active.slug},
      () => refreshCourseFeedback(active), saved => {
        stamp.textContent = saved.updatedAt ? (saved.withdrawn ? '已撤回 · ' : '更新于 · ') + feedbackDate(saved.updatedAt) : '尚未评价';
        if (saved.updatedAt) stamp.dateTime = saved.updatedAt;
        else stamp.removeAttribute('datetime');
      });
    let cleaned = false;
    dialog.addEventListener('close', () => {
      if (cleaned) return;
      cleaned = true; editor.dispose(); dialog.remove();
      if (feedbackDialog === dialog) {
        feedbackDialog = null;
        document.documentElement.classList.remove('knowledge-feedback-modal-open');
      }
      if (trigger.isConnected) trigger.focus({preventScroll: true});
    });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    document.body.append(dialog);
    feedbackDialog = dialog;
    document.documentElement.classList.add('knowledge-feedback-modal-open');
    dialog.showModal();
    editor.load();
  }

  function renderCourse(data, slug) {
    const lessons = data.stages.flatMap(stage => stage.lessons);
    const available = lessons.filter(lesson => isAvailable(lesson.status));
    const planned = lessons.find(lesson => lesson.status === 'planned');
    const heading = element('header', '', 'knowledge-hero');
    heading.append(
      link('← 所有学科', '#knowledge', 'knowledge-back'),
      element('h1', data.name),
      element('p', data.description)
    );

    const progress = element('div', '', 'knowledge-progress');
    const counts = element('div');
    const completionCount = element('strong');
    counts.append(completionCount, element('p', '已发布 ' + available.length + ' 篇'));
    const resume = button('', 'btn primary');
    const resumeMessage = element('p', planned ? '第 ' + number(planned.number) + ' 篇待生成' : '已读完可用篇目');
    progress.append(counts, resume, resumeMessage);
    function refreshProgress() {
      const complete = available.filter(lesson => lesson.status === 'completed');
      const next = available.find(lesson => lesson.status !== 'completed');
      completionCount.textContent = '完成 ' + complete.length + ' / ' + lessons.length + ' 篇';
      resume.hidden = !next;
      resumeMessage.hidden = !!next;
      if (next) {
        resume.textContent = '继续学习 · 第 ' + number(next.number) + ' 篇';
        resume.dataset.openLesson = next.articleId;
      }
      return next;
    }
    const next = refreshProgress();
    heading.append(progress);

    const catalogue = element('section', '', 'knowledge-catalogue');
    catalogue.append(element('h2', '课程目录'));
    const status = {ready: '待练', started: '进行中', completed: '已完成', planned: '待生成', deleted: '已删除'};
    const openStage = data.stages.find(stage => stage.lessons.includes(next || planned)) || data.stages[0];
    for (const stage of data.stages) {
      const details = element('details', '', 'knowledge-stage');
      details.open = stage === openStage;
      const first = stage.lessons.at(0);
      const last = stage.lessons.at(-1);
      const label = first === last ? number(first.number) : number(first.number) + '–' + number(last.number);
      const summary = element('summary');
      summary.append(element('span', label, 'knowledge-range'), element('span', stage.title));
      details.append(summary, element('p', stage.description, 'knowledge-stage-description'));
      const list = element('ol', '', 'knowledge-lessons');
      for (const lesson of stage.lessons) {
        const row = element('li', '', 'knowledge-lesson-row');
        const canRead = isAvailable(lesson.status);
        const content = canRead ? button('', 'knowledge-lesson') : element('div', '', 'knowledge-lesson');
        if (canRead) content.dataset.openLesson = lesson.articleId;
        const progressLabel = element('span');
        function refreshStatus() {
          progressLabel.className = 'knowledge-lesson-status is-' + lesson.status;
          progressLabel.textContent = lesson.status === 'ready' && !lesson.total ? '待阅读' : lesson.status === 'started' && lesson.total
            ? status.started + ' ' + lesson.answered + '/' + lesson.total : status[lesson.status];
        }
        refreshStatus();
        content.append(
          element('span', number(lesson.number), 'knowledge-number'),
          element('span', lesson.title + (lesson.authorLabel ? ' · ' + lesson.authorLabel : ''), 'knowledge-lesson-title'),
          progressLabel
        );
        row.append(content);
        if (canRead) {
          row.classList.add('has-feedback');
          const feedback = button('', 'knowledge-lesson-feedback');
          feedback.dataset.feedbackArticle = lesson.articleId;
          updateFeedbackButton(feedback, lesson, data.articleFeedback);
          row.append(feedback);
          const control = element('label', '', 'knowledge-completion');
          const checkbox = element('input');
          checkbox.type = 'checkbox';
          checkbox.setAttribute('aria-label', '标记完成 · ' + lesson.title);
          control.append(checkbox);
          const error = element('p', '', 'knowledge-completion-error');
          error.setAttribute('role', 'alert');
          error.hidden = true;
          row.append(control, error);

          function refreshCheckbox() {
            const answeredAll = lesson.total > 0 && lesson.answered === lesson.total;
            checkbox.checked = lesson.status === 'completed';
            checkbox.disabled = answeredAll;
            control.title = answeredAll ? '已答完全部题目' : checkbox.checked ? '取消完成标记' : '标记完成';
          }
          refreshCheckbox();
          checkbox.addEventListener('change', async () => {
            const restoreFocus = document.activeElement === checkbox;
            checkbox.disabled = true;
            error.hidden = true;
            try {
              const result = await getJSON('/api/history/update', {sessionId: lesson.articleId, isRead: checkbox.checked});
              const saved = result.articles.find(article => article.id === lesson.articleId);
              if (!saved) throw new Error('文章不可用，请刷新后重试。');
              lesson.answered = saved.answered;
              lesson.total = saved.total;
              lesson.status = saved.isRead ? 'completed' : saved.answered ? 'started' : 'ready';
              refreshStatus();
              refreshProgress();
            } catch (failure) {
              error.textContent = failure.message;
              error.hidden = false;
            } finally {
              refreshCheckbox();
              if (restoreFocus && document.activeElement === document.body && !checkbox.disabled) checkbox.focus();
            }
          });
        }
        list.append(row);
      }
      details.append(list);
      catalogue.append(details);
    }

    const openError = message('', true);
    openError.hidden = true;
    const overview = element('div', '', 'knowledge-overview');
    overview.append(renderAssessment(data.assessment), renderPlan(data.plan));
    panel.replaceChildren(heading, openError, overview, renderFeedbackTimeline(data.articleFeedback, lessons), catalogue);
    course = {slug, data, openError};
  }

  function number(value) {
    return String(value).padStart(2, '0');
  }

  function isAvailable(status) {
    return ['ready', 'started', 'completed'].includes(status);
  }

  async function navigate(active) {
    closeFeedbackDialog();
    const sequence = ++request;
    course = null;
    opening = false;
    panel.hidden = !active;
    if (!active) return;
    const match = /^#knowledge\/([a-z0-9-]+)$/.exec(location.hash);
    const slug = match?.[1];
    panel.replaceChildren(message('正在读取课程……'));
    window.scrollTo(0, 0);
    try {
      const data = await getJSON(slug ? '/api/knowledge/' + slug : '/api/knowledge');
      if (sequence !== request) return;
      if (slug) renderCourse(data, slug);
      else renderIndex(data);
    } catch (error) {
      if (sequence !== request) return;
      const retry = button('重试', 'btn');
      retry.addEventListener('click', () => navigate(true));
      panel.replaceChildren(message(error.message, true), retry, link('返回所有学科', '#knowledge', 'knowledge-back'));
    }
  }

  panel.addEventListener('click', async event => {
    const feedback = event.target.closest('[data-feedback-article]');
    if (feedback && course && !opening) {
      const lesson = course.data.stages.flatMap(stage => stage.lessons)
        .find(item => item.articleId === feedback.dataset.feedbackArticle);
      if (lesson && isAvailable(lesson.status)) openFeedbackDialog(course, lesson, feedback);
      return;
    }
    const target = event.target.closest('[data-open-lesson]');
    if (!target || !course || opening) return;
    const active = course;
    opening = true;
    target.disabled = true;
    active.openError.hidden = true;
    try {
      await window.readingListening?.prepareSwitch();
      if (course !== active) return;
      const sessionId = target.dataset.openLesson;
      // Recheck the live session in case another device switched while the catalogue was open.
      const liveCourse = await getJSON('/api/knowledge/' + active.slug);
      if (course !== active) return;
      if (sessionId !== liveCourse.currentSessionId) {
        await getJSON('/api/history/open', {sessionId, currentSessionId: liveCourse.currentSessionId});
      }
      if (course !== active) return;
      window.history.pushState(null, '', '#knowledge/' + active.slug + '/read');
      window.scrollTo(0, 0);
      location.reload();
    } catch (error) {
      if (course !== active) return;
      active.openError.textContent = error.message;
      active.openError.hidden = false;
      active.openError.scrollIntoView({block: 'nearest'});
    } finally {
      if (course === active) opening = false;
      target.disabled = false;
    }
  });

  window.KnowledgeCourses = {navigate};
  window.addEventListener('reading-session-ready', event => mountArticleFeedback(event.detail));
  if (window.readingSessionForFeedback) mountArticleFeedback(window.readingSessionForFeedback);
})();
