"""The layout for the English Reading Studio Anki note type."""

_KICKER = '<div class="rv-kicker"><span></span> 阅读生词</div>'

FRONT = (
    '<main class="rv-sheet rv-question">'
    + _KICKER
    + '<h1 class="rv-word" lang="en">{{Word}}</h1>'
    '<p class="rv-prompt">回想它在原文里的意思</p>'
    '</main>'
)

V3_BACK = (
    '<main id="answer" class="rv-sheet rv-answer">'
    '<header class="rv-heading">'
    + _KICKER
    + '<h1 class="rv-word" lang="en">{{Word}}</h1>'
    '<div class="rv-pronunciation">'
    '{{#Phonetic}}<span class="rv-ipa">{{Phonetic}}</span>{{/Phonetic}}'
    '{{#Audio}}<span class="rv-audio">{{Audio}}</span>{{/Audio}}'
    '</div>'
    '{{#PronunciationCue}}<p class="rv-cue">{{PronunciationCue}}</p>{{/PronunciationCue}}'
    '</header>'
    '{{#Meaning}}<section class="rv-definition">'
    '<h2>释义</h2><div class="rv-meaning">{{Meaning}}</div>'
    '</section>{{/Meaning}}'
    '{{#Image}}<figure class="rv-visual">'
    '<div class="rv-image">{{Image}}</div>'
    '{{#ImageCaption}}<figcaption>{{ImageCaption}}</figcaption>{{/ImageCaption}}'
    '{{#ImageSource}}<div class="rv-image-source">{{ImageSource}}</div>{{/ImageSource}}'
    '</figure>{{/Image}}'
    '{{#Example}}<section class="rv-context">'
    '<h2>文章原句</h2><div class="rv-english" lang="en">{{Example}}</div>'
    '{{#ExampleMeaning}}<div class="rv-translation" lang="zh-Hans">{{ExampleMeaning}}</div>{{/ExampleMeaning}}'
    '{{#Source}}<div class="rv-source">{{Source}}</div>{{/Source}}'
    '</section>{{/Example}}'
    '{{#NaturalExample}}<section class="rv-context rv-extra">'
    '<h2>补充例句</h2><div class="rv-english">{{NaturalExample}}</div>'
    '</section>{{/NaturalExample}}'
    '</main>'
)

V3_CSS = """/* English Reading Studio — vocabulary layout v3 */
.card {
  --rv-canvas: #f0f1ec;
  --rv-paper: #fcfcf7;
  --rv-ink: #242f2a;
  --rv-muted: #54645b;
  --rv-rule: #dbe1d8;
  --rv-green: #315f4e;
  --rv-tint: #e8f0e8;
  --rv-key: #dcebe1;
  --rv-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif;
  --rv-serif: Georgia, "Noto Serif", "Times New Roman", "PingFang SC", "Noto Sans CJK SC", serif;
  box-sizing: border-box;
  margin: 0;
  padding: clamp(16px, 4.2vw, 54px) clamp(12px, 3vw, 36px) 28px;
  background-color: var(--rv-canvas);
  color: var(--rv-ink);
  font: 16px/1.65 var(--rv-sans);
  text-align: left;
}
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card {
  --rv-canvas: #181d1b;
  --rv-paper: #212824;
  --rv-ink: #eeefe7;
  --rv-muted: #b2beb3;
  --rv-rule: #38463e;
  --rv-green: #b4d6c2;
  --rv-tint: #2a3831;
  --rv-key: #35483e;
  background-color: var(--rv-canvas);
  color: var(--rv-ink);
}
.rv-sheet, .rv-sheet * { box-sizing: border-box; }
.rv-sheet {
  width: 100%;
  max-width: 43rem;
  margin: 0 auto;
  padding: clamp(19px, 5vw, 42px);
  border: 1px solid var(--rv-rule);
  border-radius: 16px;
  color: var(--rv-ink);
  background: var(--rv-paper);
  overflow-wrap: anywhere;
}
.rv-question { padding-block: clamp(31px, 7vw, 59px); }
.rv-kicker {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--rv-green);
  font-size: 12px;
  font-weight: 650;
  letter-spacing: .11em;
  margin: 0 0 12px;
}
.rv-kicker span { width: 18px; height: 2px; border-radius: 2px; background: currentColor; }
.rv-word {
  margin: 0;
  color: var(--rv-ink);
  font: 700 clamp(33px, 7.1vw, 54px)/1.08 var(--rv-serif);
  letter-spacing: -.032em;
}
.rv-prompt { color: var(--rv-muted); margin: 15px 0 0; font-size: 14px; }
.rv-pronunciation {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 11px;
  align-items: center;
  margin-top: 10px;
}
.rv-pronunciation:empty { display: none; }
.rv-ipa { font: 16px/1.4 var(--rv-sans); color: var(--rv-muted); }
.rv-audio { display: inline-flex; align-items: center; line-height: 1; }
.rv-audio :is(.replay-button, .replaybutton, .soundLink) {
  display: inline-flex;
  width: 38px;
  height: 38px;
  align-items: center;
  justify-content: center;
  margin: 0;
  border-radius: 50%;
  color: var(--rv-green);
  background: var(--rv-tint);
  text-decoration: none;
}
.rv-audio :is(.replay-button, .replaybutton, .soundLink):hover { background: var(--rv-key); }
.rv-audio :is(.replay-button, .replaybutton, .soundLink):focus-visible { outline: 2px solid var(--rv-green); outline-offset: 2px; }
.rv-audio :is(svg, img) { width: 21px; height: 21px; margin: 0; }
.rv-audio svg circle { fill: transparent; stroke: none; }
.rv-audio svg path { fill: currentColor; }
.rv-cue { margin: 7px 0 0; color: var(--rv-muted); font-size: 13px; }
.rv-definition { margin-top: 21px; padding: 13px 16px 14px; border-radius: 10px; background: var(--rv-tint); }
.rv-sheet h2 { margin: 0 0 6px; color: var(--rv-green); font: 650 12px/1.4 var(--rv-sans); letter-spacing: .06em; }
.rv-meaning { font-size: 17px; line-height: 1.72; }
.rv-visual { margin: 18px 0 0; text-align: center; }
.rv-image { display: flex; justify-content: center; }
.rv-image img {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 240px;
  object-fit: contain;
  border-radius: 10px;
}
.rv-visual figcaption { margin-top: 8px; color: var(--rv-muted); font-size: 14px; line-height: 1.6; }
.rv-image-source { margin-top: 3px; font-size: 11px; color: var(--rv-muted); }
.rv-image-source a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.rv-context { margin-top: 19px; }
.rv-extra { border-top: 1px solid var(--rv-rule); padding-top: 16px; }
.rv-english { font: 19px/1.58 var(--rv-serif); }
.rv-english :is(b, strong) {
  color: var(--rv-green);
  font-weight: 700;
  background: var(--rv-key);
  border-radius: 3px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.rv-translation { margin-top: 7px; font-size: 15px; line-height: 1.62; color: var(--rv-muted); }
.rv-source { margin-top: 7px; font-size: 12px; color: var(--rv-muted); }
@media (max-width: 480px) {
  .rv-sheet { border-radius: 12px; }
  .rv-english { font-size: 17px; }
  .rv-meaning { font-size: 16px; }
  .rv-audio :is(.replay-button, .replaybutton, .soundLink) { width: 44px; height: 44px; }
}
"""

# Self-contained HTML, including on a device without the reading server.
BLOCK = (
    '{{#PrimaryBlock}}<section class="rv-block">'
    '<details class="rv-fold"><summary><span class="rv-block-name">{{PrimaryBlock}}</span>'
    '<span class="rv-action">关系图</span></summary>'
    '<p class="rv-anchor">{{KnownAnchor}}</p>'
    '<label class="rv-hide"><input type="checkbox"> 遮住英文</label>'
    '<div class="rv-maps">{{MapPreview}}</div>'
    '</details>'
    '{{#RelationNote}}<div class="rv-link-note">{{RelationNote}}</div>{{/RelationNote}}'
    '{{#RelatedBlocks}}<div class="rv-also">也在 {{RelatedBlocks}}</div>{{/RelatedBlocks}}'
    '</section>{{/PrimaryBlock}}'
)
BACK = V3_BACK.replace('{{#Image}}', BLOCK + '{{#Image}}')
CSS = V3_CSS.replace('layout v3', 'layout v4') + """
.rv-block { margin-top: 15px; padding: 12px 0; border-block: 1px solid var(--rv-rule); }
.rv-block summary { cursor: pointer; list-style: none; color: var(--rv-green); }
.rv-block summary::-webkit-details-marker { display:none; }
.rv-block summary:focus-visible, .rv-hide input:focus-visible { outline: 2px solid var(--rv-green); outline-offset: 2px; }
.rv-fold > summary, .rv-other > summary { display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:36px; }
.rv-block-name { font-size: 15px; font-weight: 650; line-height: 1.55; }
.rv-block-name::before { content:'组块'; font-size:11px; letter-spacing:.07em; margin-right:8px; color:var(--rv-muted); }
.rv-action { flex:none; font-size:12px; background:var(--rv-tint); border-radius:20px; padding:5px 11px; }
.rv-action::after, .rv-other > summary::after { content:' ＋'; }
.rv-fold[open] > summary .rv-action::after, .rv-other[open] > summary::after { content:' －'; }
.rv-link-note, .rv-anchor, .rv-also, .rv-detail, .rv-hide { font-size:14px; line-height:1.65; }
.rv-link-note { margin-top:5px; }
.rv-fold[open] ~ .rv-also, .rv-fold[open]:has(.rv-here[open]) ~ .rv-link-note { display:none; }
.rv-also, .rv-anchor, .rv-hide { color:var(--rv-muted); }
.rv-also { margin-top:5px; font-size:12px; }
.rv-anchor { margin:10px 0 5px; }
.rv-hide { display:inline-flex; align-items:center; padding:4px 0 8px; gap:5px; cursor:pointer; font-size:13px; }
.rv-hide input { margin:0; width:16px; height:16px; accent-color:var(--rv-green); }
.rv-tree { margin:4px 0 12px; padding-left:7px; }
.rv-limb { position:relative; padding:0 0 11px 19px; }
.rv-limb::before { position:absolute; content:''; left:0; top:0; bottom:0; width:1px; background:var(--rv-rule); }
.rv-limb:first-child::before { top:13px; }
.rv-limb:last-child::before { height:13px; }
.rv-limb::after { content:''; position:absolute; width:17px; height:1px; left:0; top:13px; background:var(--rv-rule); }
.rv-limb > h3 { margin:0 0 5px; font:600 13px/26px var(--rv-sans); color:var(--rv-green); }
.rv-limb > h3::before { position:absolute; left:-3px; margin-top:10px; width:7px; height:7px; border-radius:50%; background:var(--rv-green); content:''; }
.rv-twig { border-radius:9px; margin-top:3px; background:var(--rv-paper); border:1px solid var(--rv-rule); }
.rv-twig.rv-here { background: var(--rv-tint); border-color:var(--rv-key); }
.rv-twig > summary { min-height:42px; display:flex; align-items:center; flex-wrap:wrap; gap:3px 10px; padding:8px 11px; }
.rv-twig > summary::after { content:'＋'; font:14px var(--rv-sans); }
.rv-twig[open] > summary::after { content:'－'; }
.rv-node-en { font:600 17px/1.35 var(--rv-serif); min-width:0; flex:1 1 140px; color:var(--rv-ink); }
.rv-here .rv-node-en { color:var(--rv-green); }
.rv-node-zh { color:var(--rv-muted); font:13px/1.5 var(--rv-sans); flex:0 1 auto; }
.rv-detail { margin:0 11px 10px; border-top:1px solid var(--rv-rule); padding-top:7px; }
.rv-detail p { margin:7px 0 0; font:16px/1.5 var(--rv-serif); }
.rv-detail small { display:block; font-size:12px; line-height:1.55; margin-top:5px; color:var(--rv-muted); }
.rv-other { padding:7px 0; border-top:1px solid var(--rv-rule); }
.rv-other > summary { font-weight:600; font-size:14px; }
.rv-fold:has(> .rv-hide input:checked) .rv-twig:not([open]) .rv-node-en { font-size:0; }
.rv-fold:has(> .rv-hide input:checked) .rv-twig:not([open]) .rv-node-en::before { content:'•••••'; font-size:14px; letter-spacing:3px; color:var(--rv-muted); }
@media (max-width:480px) {
  .rv-twig > summary { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 5px; }
  .rv-twig > summary::after { grid-row:1/3; grid-column:2; }
  .rv-node-en, .rv-node-zh { grid-column:1; }
  .rv-limb { padding-left:14px; }
  .rv-limb::after { width:12px; }
}
"""
