/* Local, optional comparison of a learner's sentence with its source. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BacktranslationCompare = api;
})(typeof window === 'object' ? window : null, function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  }[ch]));
  const normalize = word => word.replace(/’/g, "'").toLocaleLowerCase('en-US');
  function tokens(text) {
    return Array.from(text.matchAll(/\p{L}+(?:['’]\p{L}+)*|\p{N}+/gu), match => ({
      text:match[0], key:normalize(match[0]), start:match.index, end:match.index + match[0].length
    }));
  }
  function signature(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return text.length + ':' + (hash >>> 0).toString(36);
  }

  // A word alignment keeps repeated words attached to the right sentence position.
  // Input is limited to 2,000 characters in the editor; bound standalone callers too.
  function align(actual, expected) {
    if (actual.length * expected.length > 2000000) return [];
    const cols = expected.length + 1;
    const table = new Uint16Array((actual.length + 1) * cols);
    for (let a = actual.length - 1; a >= 0; a--) {
      for (let e = expected.length - 1; e >= 0; e--) {
        table[a * cols + e] = actual[a].key === expected[e].key
          ? table[(a + 1) * cols + e + 1] + 1
          : Math.max(table[(a + 1) * cols + e], table[a * cols + e + 1]);
      }
    }
    const pairs = [];
    let a = 0, e = 0;
    while (a < actual.length && e < expected.length) {
      if (actual[a].key === expected[e].key) { pairs.push([a++, e++]); }
      else if (table[(a + 1) * cols + e] >= table[a * cols + e + 1]) a++;
      else e++;
    }
    return pairs;
  }

  function analyze({submitted = '', reference = ''} = {}) {
    submitted = String(submitted); reference = String(reference);
    const actual = tokens(submitted), expected = tokens(reference);
    const pairs = [...align(actual, expected), [actual.length, expected.length]];
    const edits = [], segments = [];
    let a = 0, e = 0, position = 0;
    const sourceSignature = signature(submitted);
    for (const [nextA, nextE] of pairs) {
      if (a !== nextA || e !== nextE) {
        const hasActual = nextA > a, hasExpected = nextE > e;
        let start = hasActual ? actual[a].start : (a < actual.length ? actual[a].start : (a ? actual[a - 1].end : 0));
        let end = hasActual ? actual[nextA - 1].end : start;
        const old = submitted.slice(start, end);
        const replacement = hasExpected ? reference.slice(expected[e].start, expected[nextE - 1].end) : '';
        let insert = replacement;
        if (!hasActual && hasExpected) {
          // Insert beside the neighboring word without stealing its punctuation.
          if (start > 0 && /[\p{L}\p{N}]/u.test(submitted.slice(start - 1, start))) insert = ' ' + insert;
          if (start < submitted.length && /[\p{L}\p{N}]/u.test(submitted.slice(start, start + 1))) insert += ' ';
        } else if (hasActual && !hasExpected) {
          // Drop one adjoining whitespace run, avoiding double spaces or a gap before a full stop.
          if (/^[\t ]/.test(submitted.slice(end))) {
            end += submitted.slice(end).match(/^[\t ]+/)[0].length;
          } else if (/[\t ]$/.test(submitted.slice(0, start))) {
            start -= submitted.slice(0, start).match(/[\t ]+$/)[0].length;
          }
        }
        if (start > position) segments.push({type:'text', text:submitted.slice(position, start)});
        const edit = {start, end, before:submitted.slice(start, end), insert, sourceSignature,
          kind:hasActual ? (hasExpected ? 'replace' : 'remove') : 'insert', old, replacement};
        const editIndex = edits.push(edit) - 1;
        segments.push({type:'edit', editIndex});
        position = end;
      }
      if (nextA < actual.length) {a = nextA + 1; e = nextE + 1;}
    }
    if (position < submitted.length) segments.push({type:'text', text:submitted.slice(position)});
    return {submitted, reference, edits, segments, identical:edits.length === 0};
  }

  function editHtml(edit) {
    const label = edit.kind === 'insert' ? '在此补入 ' + edit.replacement
      : edit.kind === 'remove' ? '移除与原句不同的 ' + edit.old
      : '将 ' + edit.old + ' 换为原句中的 ' + edit.replacement;
    const words = edit.kind === 'insert'
      ? '<span aria-hidden="true" class="bt-compare-symbol">＋</span><span class="bt-compare-suggestion">' + escape(edit.replacement) + '</span>'
      : '<span class="bt-compare-old">' + escape(edit.old) + '</span><span aria-hidden="true" class="bt-compare-symbol">' + (edit.kind === 'remove' ? '×' : '→') + '</span>' +
        (edit.kind === 'remove' ? '' : '<span class="bt-compare-suggestion">' + escape(edit.replacement) + '</span>');
    return '<button type="button" class="bt-compare-change bt-compare-' + edit.kind + '" data-bt-compare-edit="' + escape(JSON.stringify(edit)) + '" aria-label="' + escape(label) + '" title="' + escape(label) + '">' + words + '</button>';
  }
  function answerHtml(result) {
    return result.segments.map(segment => segment.type === 'text' ? escape(segment.text) : editHtml(result.edits[segment.editIndex])).join('');
  }
  function renderAnswer(input) {
    const result = analyze(input);
    return '<p class="bt-compare-answer bt-compare-sentence" lang="en">' + answerHtml(result) + '</p>';
  }
  function renderReference({reference = '', label = '原文', lang = 'en'} = {}) {
    return '<section class="bt-inline-reference bt-compare-reference" aria-label="' + escape(label) + '"><h3>' + escape(label) + '</h3>' +
      '<p class="bt-compare-sentence" lang="' + escape(lang) + '">' + escape(reference) + '</p></section>';
  }
  function render(input) {
    const result = analyze(input);
    return '<section class="bt-compare" aria-label="句内对照修订">' +
      '<h3>你的句子</h3><p class="bt-compare-answer bt-compare-sentence" lang="en">' + answerHtml(result) + '</p>' +
      renderReference({reference:result.reference}) +
      '<p class="bt-compare-note">' + (result.identical ? '词语与原句一致，已忽略大小写和标点。' : '点击句中的建议可局部修订；同义改写不必修改。') + '</p></section>';
  }
  function getEdit(buttonOrEdit) {
    if (!buttonOrEdit || typeof buttonOrEdit !== 'object') return null;
    let edit = buttonOrEdit;
    if (buttonOrEdit.dataset) {
      try { edit = JSON.parse(buttonOrEdit.dataset.btCompareEdit); } catch (_) { return null; }
    }
    return edit && Number.isInteger(edit.start) && Number.isInteger(edit.end)
      && typeof edit.before === 'string' && typeof edit.insert === 'string'
      && typeof edit.sourceSignature === 'string' ? edit : null;
  }
  function apply(text, buttonOrEdit) {
    text = String(text);
    const edit = getEdit(buttonOrEdit);
    if (!edit || edit.start < 0 || edit.end < edit.start || edit.end > text.length
        || signature(text) !== edit.sourceSignature || text.slice(edit.start, edit.end) !== edit.before) return null;
    const updated = text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
    return {text:updated, selectionStart:edit.start, selectionEnd:edit.start + edit.insert.length};
  }
  return {analyze, render, renderAnswer, renderReference, getEdit, apply};
});
