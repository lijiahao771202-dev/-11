const assert = require('node:assert/strict');
const compare = require('../backtranslation_compare.js');

function fixOne(submitted, reference) {
  const result = compare.analyze({submitted, reference});
  assert.equal(result.edits.length, 1, 'expected one local suggestion');
  const applied = compare.apply(submitted, result.edits[0]);
  assert(applied, 'the suggestion should apply to its unchanged source');
  return applied;
}

// Correct only the typo, retaining the learner's capitalization and punctuation.
let applied = fixOne('AS a student, I have learnd so much!', 'As a student, I have learned so much.');
assert.equal(applied.text, 'AS a student, I have learned so much!');
assert.equal(applied.text.slice(applied.selectionStart, applied.selectionEnd), 'learned');
assert(compare.analyze({submitted:applied.text, reference:'As a student, I have learned so much.'}).identical);

assert(compare.analyze({submitted:'DON’T stop! I can’t.', reference:"Don't stop; I can't."}).identical,
  'ignore case, punctuation, and curly apostrophe variation');
assert(compare.analyze({submitted:'We work\nwell.', reference:'We work well.'}).identical);

assert.equal(fixOne('I have so much.', 'I have learned so much.').text, 'I have learned so much.');
assert.equal(fixOne('student, I learned.', 'As a student, I learned.').text, 'As a student, I learned.');
assert.equal(fixOne('I have learned.', 'I have learned so much.').text, 'I have learned so much.');
assert.equal(fixOne('I have really learned.', 'I have learned.').text, 'I have learned.');
assert.equal(fixOne('I have learned today!', 'I have learned.').text, 'I have learned!');
assert.equal(fixOne('Actually I have learned.', 'I have learned.').text, 'I have learned.');
assert.equal(fixOne('I have learned so so much.', 'I have learned so much.').text, 'I have learned so much.');
assert.equal(fixOne('The cat was tired.', 'The cats were tired.').text, 'The cats were tired.');
assert.equal(fixOne('我觉得 learned.', 'I learned.').text, 'I learned.');
assert.equal(fixOne('...', 'I learned.').text, 'I learned...');
assert.equal(compare.analyze({submitted:'', reference:''}).identical, true);

// Several independent differences are re-aligned after each accepted suggestion.
let draft = 'I has learnd so many!';
for (let attempts = 0; attempts < 6; attempts++) {
  const result = compare.analyze({submitted:draft, reference:'I have learned so much.'});
  if (!result.edits.length) break;
  draft = compare.apply(draft, result.edits[0]).text;
}
assert.equal(draft, 'I have learned so much!');

// A suggestion never changes a subsequently edited draft using stale positions.
const original = 'I have learnd.', reference = 'I have learned.';
const edit = compare.analyze({submitted:original, reference}).edits[0];
assert.equal(compare.apply('We have learnd.', edit), null);
assert.equal(compare.apply('I had  learnd.', edit), null);
assert.equal(compare.apply(original, {...edit, start:-1}), null);
assert.equal(compare.apply(original, {...edit, insert:null}), null);
assert.equal(compare.apply(original, {dataset:{btCompareEdit:'invalid JSON'}}), null);
assert.equal(compare.apply(original, {dataset:{btCompareEdit:JSON.stringify(edit)}}).text, 'I have learned.');

// Text and data attributes are inert, including quote and angle-bracket content.
const html = compare.render({submitted:'I <img src=x onerror="alert(1)"> learnd.', reference:'I learned <script>alert(1)</script>.'});
assert(!/<(?:img|script)\b/i.test(html));
assert(html.includes('&lt;'));
assert(!/\s(?:onclick|onerror)=/.test(html));
const suggestionMatch = html.match(/data-bt-compare-edit="([^"]*)"/);
assert(suggestionMatch, 'suggestions expose data rather than inline JavaScript');
assert(html.indexOf('你的句子') < html.indexOf('原文'));
assert(html.includes('同义改写不必修改'));
assert(compare.render({submitted:'I learned.', reference:'I learned.'}).includes('已忽略大小写和标点'));

// Unified workbench callers reuse these fragments without creating a second card.
const answerOnly = compare.renderAnswer({submitted:'I learnd.', reference:'I learned.'});
assert(answerOnly.startsWith('<p class="bt-compare-answer bt-compare-sentence"'));
assert(answerOnly.includes('data-bt-compare-edit='));
assert(!answerOnly.includes('<section'));
assert(!answerOnly.includes('原文'));
assert(!answerOnly.includes('bt-compare-note'));
const referenceOnly = compare.renderReference({reference:'我的中文 <参考>', label:'中文参考', lang:'zh-Hans'});
assert(referenceOnly.includes('class="bt-inline-reference bt-compare-reference"'));
assert(referenceOnly.includes('<h3>中文参考</h3>'));
assert(referenceOnly.includes('lang="zh-Hans"'));
assert(referenceOnly.includes('我的中文 &lt;参考&gt;'));
assert(!referenceOnly.includes('data-bt-compare-edit='));
assert(!compare.renderReference({reference:'<img>',label:'<script>',lang:'en" onclick="alert(1)'}).includes('<script>'));

console.log('PASS inline sentence comparison: local edits, omissions, repeats, contractions, stale drafts, and XSS');
