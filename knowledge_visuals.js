/* Flexible, theme-aware knowledge visualizations (custom SVG & sandboxed interactive widgets). */
(() => {
  'use strict';

  const THEME_VARS = [
    '--bg', '--card', '--secondary', '--foreground', '--muted-foreground',
    '--border', '--primary', '--primary-foreground', '--success', '--warning', '--error'
  ];

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  const visualIcon = '<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M10 6.5h4M17.5 10v4M6.5 10v4a3.5 3.5 0 0 0 3.5 3.5h4"/></svg>';

  function readThemeVars() {
    const style = getComputedStyle(document.documentElement);
    const out = {};
    for (const name of THEME_VARS) {
      const val = style.getPropertyValue(name).trim();
      if (val) out[name] = val;
    }
    out['--kv-dark'] = isDarkTheme() ? '1' : '0';
    return out;
  }

  function isDarkTheme() {
    const theme = document.documentElement.dataset.theme;
    if (theme) {
      return ['dark', 'forest', 'dusk', 'nord', 'espresso', 'crimson', 'plum', 'eink', 'obsidian', 'abyss', 'indigo', 'olive', 'amber', 'terracotta', 'jade', 'violet', 'slate', 'charcoal', 'midnight', 'velvet', 'mahogany', 'sapphire', 'aubergine', 'bronze', 'onyx'].includes(theme);
    }
    return !!window.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
  }

  function sanitizeSvg(raw) {
    try {
      const doc = new DOMParser().parseFromString(String(raw || ''), 'image/svg+xml');
      const svg = doc.querySelector('svg');
      if (!svg || doc.querySelector('parsererror')) return null;
      svg.querySelectorAll('script, foreignObject, iframe, object, embed').forEach(el => el.remove());
      for (const el of [svg, ...svg.querySelectorAll('*')]) {
        for (const attr of [...el.attributes]) {
          const name = attr.name.toLowerCase();
          const val = String(attr.value || '').trim().toLowerCase();
          if (name.startsWith('on') || val.startsWith('javascript:')) {
            el.removeAttribute(attr.name);
          }
        }
      }
      svg.setAttribute('width', '100%');
      svg.removeAttribute('height');
      svg.classList.add('kv-svg');
      return document.importNode(svg, true);
    } catch {
      return null;
    }
  }

  function buildInteractiveSrcdoc(visual, vars) {
    const varCss = Object.entries(vars).map(([k, v]) => `${k}:${v};`).join('');
    const idJson = JSON.stringify(String(visual.id || 'v'));
    const userCss = String(visual.css || '');
    const userHtml = String(visual.html || '');
    const userJs = String(visual.js || '');
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{${varCss}}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;background:transparent;color:var(--foreground,#1f2937);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased;}
body{padding:2px 2px 6px;overflow-x:hidden;}
button,input,select{font:inherit;color:inherit;}
button{cursor:pointer;}
input[type="range"]{accent-color:var(--primary,#2563eb);cursor:pointer;}
.kv-box{background:color-mix(in srgb,var(--secondary,#f3f4f6) 55%,var(--card,#fff));border:1px solid var(--border,#e5e7eb);border-radius:10px;padding:12px;}
.kv-muted{color:var(--muted-foreground,#6b7280);}
.kv-accent{color:var(--primary,#2563eb);}
${userCss}
</style>
</head>
<body>
${userHtml}
<script>
(function(){
  const VID=${idJson};
  function sendHeight(){
    const h=Math.max(120,Math.ceil(Math.max(document.body.scrollHeight,document.documentElement.scrollHeight))+4);
    try{window.parent.postMessage({type:'reading-visual-height',id:VID,height:h},'*');}catch(e){}
  }
  window.addEventListener('message',function(ev){
    const d=ev.data;
    if(d && d.type==='reading-visual-theme' && d.vars){
      for(const k of Object.keys(d.vars)){document.documentElement.style.setProperty(k,d.vars[k]);}
    }
  });
  if(window.ResizeObserver){
    const ro=new ResizeObserver(sendHeight);
    ro.observe(document.body);
  }
  window.addEventListener('load',function(){sendHeight();setTimeout(sendHeight,120);});
  setTimeout(sendHeight,40);
})();
</script>
<script>
try{
${userJs}
}catch(e){
  const pre=document.createElement('pre');
  pre.style.cssText='color:var(--error,#dc2626);font-size:11px;white-space:pre-wrap;padding:8px;';
  pre.textContent='图解脚本运行异常: '+(e&&e.message||e);
  document.body.appendChild(pre);
}
</script>
</body>
</html>`;
  }

  let session = null;
  let visuals = [];
  let activeId = '';
  let panelOpen = false;
  let dialogEl = null;
  let toolbarBtn = null;
  const frameHeights = new Map();

  function canUseSideDock() {
    return document.body.classList.contains('questions-hidden') &&
      window.innerWidth > 850 &&
      document.body.dataset.readerMode !== 'listening';
  }

  function currentDockSide() {
    try {
      const saved = localStorage.getItem('reading-studio.analysis-dock.v1');
      return saved === 'left' ? 'left' : 'right';
    } catch {
      return 'right';
    }
  }

  function syncToolbarButton() {
    if (!toolbarBtn) return;
    toolbarBtn.setAttribute('aria-pressed', String(panelOpen));
    toolbarBtn.hidden = !visuals.length;
    document.querySelectorAll('.para-visual-toggle').forEach(btn => {
      const match = panelOpen && btn.dataset.visualId === activeId;
      btn.setAttribute('aria-pressed', String(match));
    });
  }

  function locateParagraph(label) {
    if (!label) return;
    const para = document.getElementById(`paragraph-${label}`);
    if (!para) return;
    para.scrollIntoView({ behavior: 'smooth', block: 'center' });
    para.classList.remove('visual-locate-pulse');
    void para.offsetWidth;
    para.classList.add('visual-locate-pulse');
    setTimeout(() => para.classList.remove('visual-locate-pulse'), 1600);
  }

  function renderVisualContent(container, visual, inDialog) {
    const vars = readThemeVars();
    const hasOpenAnalysis = !!document.querySelector('#passage .paragraph-analysis[open]');
    const dockSide = currentDockSide();
    const pills = visuals.length > 1
      ? `<div class="kv-pills" role="tablist" aria-label="切换知识图解">${visuals.map((v, i) =>
          `<button type="button" class="kv-pill" role="tab" data-kv-select="${esc(v.id)}" aria-selected="${v.id === visual.id ? 'true' : 'false'}"><span>图 ${i + 1}</span>${v.badge ? `<small>${esc(v.badge)}</small>` : ''}</button>`
        ).join('')}</div>`
      : '';

    const modeTabs = !inDialog
      ? `<div class="kv-mode-tabs" role="tablist" aria-label="侧栏视图">
          <button type="button" class="kv-mode-tab" data-kv-to-analysis aria-selected="false">${hasOpenAnalysis ? '中英解析' : '打开解析'}</button>
          <button type="button" class="kv-mode-tab" aria-selected="true">知识图解 (${visuals.length})</button>
        </div>`
      : `<div class="an-dock-title"><span class="an-dock-para">图解</span><span>知识可视化 (${visuals.length})</span></div>`;

    const dockSwitch = !inDialog
      ? `<div class="an-dock-switch" role="group" aria-label="停靠位置">
          <button type="button" data-kv-dock="left" aria-pressed="${dockSide === 'left' ? 'true' : 'false'}" title="停靠在左侧">左</button>
          <button type="button" data-kv-dock="right" aria-pressed="${dockSide === 'right' ? 'true' : 'false'}" title="停靠在右侧">右</button>
        </div>`
      : '';

    const topBar = `<div class="an-dock-sticky kv-sticky">
      <div class="an-dock-bar">
        ${modeTabs}
        <div class="kv-bar-actions">${dockSwitch}<button type="button" class="an-nav-btn an-close" data-kv-close aria-label="收起知识图解" title="收起知识图解">×</button></div>
      </div>
      ${pills}
    </div>`;

    const metaRow = `<div class="kv-head">
      <div class="kv-head-tags">
        <span class="kv-badge">${esc(visual.badge || (visual.kind === 'interactive' ? '交互图解' : '概念图解'))}</span>
        ${visual.anchorPara ? `<button type="button" class="kv-locate" data-kv-locate="${esc(visual.anchorPara)}" title="定位到 ${esc(visual.anchorPara)}">定位 ${esc(visual.anchorPara)}</button>` : ''}
      </div>
      <h3 class="kv-title">${esc(visual.title)}</h3>
      ${visual.summary ? `<p class="kv-summary">${esc(visual.summary)}</p>` : ''}
    </div>`;

    container.innerHTML = `<section class="kv-card" aria-label="${esc(visual.title)}">${topBar}<div class="kv-body">${metaRow}<div class="kv-stage"></div></div></section>`;
    const stage = container.querySelector('.kv-stage');

    if (visual.kind === 'svg') {
      const svgNode = sanitizeSvg(visual.svg);
      if (svgNode) {
        const wrap = document.createElement('div');
        wrap.className = 'kv-svg-stage';
        wrap.append(svgNode);
        stage.append(wrap);
      } else {
        stage.innerHTML = '<p class="kv-error">图解 SVG 无法解析。</p>';
      }
    } else if (visual.kind === 'interactive') {
      const iframe = document.createElement('iframe');
      iframe.className = 'kv-frame';
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('title', visual.title || '交互知识图解');
      iframe.dataset.visualId = visual.id;
      const initialH = frameHeights.get(visual.id) || Number(visual.height) || 340;
      iframe.style.height = `${Math.max(160, Math.min(720, initialH))}px`;
      iframe.srcdoc = buildInteractiveSrcdoc(visual, vars);
      stage.append(iframe);
    }

    container.querySelector('[data-kv-close]')?.addEventListener('click', () => close());
    container.querySelector('[data-kv-to-analysis]')?.addEventListener('click', () => {
      panelOpen = false;
      syncToolbarButton();
      const openPara = document.querySelector('#passage .paragraph-analysis[open]');
      if (!openPara) {
        const anchor = visual.anchorPara ? document.getElementById(`analysis-${visual.anchorPara}`) : null;
        const first = anchor || document.querySelector('#passage .paragraph-analysis');
        if (first) first.open = true;
      }
      window.ReadingAnalysis?.refresh?.();
    });
    container.querySelectorAll('[data-kv-select]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeId = btn.dataset.kvSelect;
        renderPanel();
      });
    });
    container.querySelectorAll('[data-kv-dock]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.kvDock;
        try { localStorage.setItem('reading-studio.analysis-dock.v1', mode); } catch {}
        window.ReadingAnalysis?.setDockMode?.(mode);
        renderPanel();
      });
    });
    container.querySelector('[data-kv-locate]')?.addEventListener('click', ev => {
      const paraLabel = ev.currentTarget.dataset.kvLocate;
      if (inDialog) close();
      locateParagraph(paraLabel);
    });
  }

  function ensureDialog() {
    if (dialogEl) return dialogEl;
    dialogEl = document.createElement('dialog');
    dialogEl.className = 'visuals-dialog';
    dialogEl.setAttribute('aria-label', '知识图解');
    dialogEl.addEventListener('close', () => {
      if (panelOpen && !canUseSideDock()) {
        panelOpen = false;
        syncToolbarButton();
      }
    });
    dialogEl.addEventListener('click', ev => {
      if (ev.target === dialogEl) dialogEl.close();
    });
    document.body.append(dialogEl);
    return dialogEl;
  }

  function renderPanel() {
    const dock = document.getElementById('analysis-dock');
    if (!panelOpen || !visuals.length) {
      if (dialogEl?.open) dialogEl.close();
      if (dock?.dataset.panelMode === 'visuals') {
        delete dock.dataset.panelMode;
        dock.hidden = true;
        dock.replaceChildren();
        document.body.classList.remove('has-analysis-dock');
        delete document.body.dataset.analysisDock;
        requestAnimationFrame(() => {
          window.readingListening?.renderMarkLines?.();
          window.readingListening?.renderInk?.();
        });
      }
      syncToolbarButton();
      return;
    }

    const visual = visuals.find(v => v.id === activeId) || visuals[0];
    activeId = visual.id;

    if (canUseSideDock() && dock) {
      if (dialogEl?.open) dialogEl.close();
      dock.dataset.panelMode = 'visuals';
      dock.style.marginTop = '';
      renderVisualContent(dock, visual, false);
      dock.hidden = false;
      dock.scrollTop = 0;
      document.body.classList.add('has-analysis-dock');
      document.body.dataset.analysisDock = currentDockSide();
      requestAnimationFrame(() => {
        window.readingListening?.renderMarkLines?.();
        window.readingListening?.renderInk?.();
      });
    } else {
      if (dock?.dataset.panelMode === 'visuals') {
        delete dock.dataset.panelMode;
        dock.hidden = true;
        dock.replaceChildren();
        document.body.classList.remove('has-analysis-dock');
        delete document.body.dataset.analysisDock;
      }
      const dlg = ensureDialog();
      renderVisualContent(dlg, visual, true);
      if (!dlg.open) dlg.showModal();
    }
    syncToolbarButton();
  }

  function open(visualId = '') {
    if (!visuals.length) return;
    if (visualId && visuals.some(v => v.id === visualId)) activeId = visualId;
    else if (!activeId) activeId = visuals[0].id;
    panelOpen = true;
    renderPanel();
  }

  function close() {
    if (!panelOpen) return;
    panelOpen = false;
    renderPanel();
    if (document.querySelector('#passage .paragraph-analysis[open]')) {
      window.ReadingAnalysis?.refresh?.();
    }
  }

  function toggle() {
    if (panelOpen) close();
    else open();
  }

  function syncTheme() {
    const vars = readThemeVars();
    document.querySelectorAll('iframe.kv-frame').forEach(frame => {
      try {
        frame.contentWindow?.postMessage({ type: 'reading-visual-theme', vars }, '*');
      } catch {}
    });
  }

  function mountControls() {
    if (!visuals.length) return;
    const toolbarMain = document.querySelector('#listening-toolbar .toolbar-main');
    if (toolbarMain && !toolbarMain.querySelector('[data-toggle="visuals"]')) {
      toolbarBtn = document.createElement('button');
      toolbarBtn.type = 'button';
      toolbarBtn.className = 'tool-chip kv-toolbar-btn';
      toolbarBtn.dataset.toggle = 'visuals';
      toolbarBtn.setAttribute('aria-pressed', 'false');
      toolbarBtn.title = '打开知识可视化图解（概念图、流程图与交互实验）';
      toolbarBtn.innerHTML = `${visualIcon}<span>图解</span><small class="kv-count">${visuals.length}</small>`;
      toolbarBtn.addEventListener('click', () => toggle());
      const immersiveBtn = toolbarMain.querySelector('[data-toggle="immersive"]');
      if (immersiveBtn) immersiveBtn.before(toolbarBtn);
      else toolbarMain.append(toolbarBtn);
    }

    // Add subtle per-paragraph visual trigger buttons for anchored visuals
    const byPara = new Map();
    for (const v of visuals) {
      if (v.anchorPara && !byPara.has(v.anchorPara)) byPara.set(v.anchorPara, v);
    }
    for (const [label, v] of byPara) {
      const rail = document.querySelector(`#paragraph-${label} .para-rail`);
      if (!rail || rail.querySelector('.para-visual-toggle')) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'para-visual-toggle';
      btn.dataset.visualId = v.id;
      btn.setAttribute('aria-pressed', 'false');
      btn.title = `打开本段知识图解：${v.title}`;
      btn.setAttribute('aria-label', `打开 ${label} 知识图解`);
      btn.innerHTML = visualIcon;
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        if (panelOpen && activeId === v.id) close();
        else open(v.id);
      });
      rail.append(btn);
    }
    syncToolbarButton();
  }

  window.addEventListener('message', ev => {
    const d = ev.data;
    if (!d || d.type !== 'reading-visual-height' || !d.id) return;
    const h = Math.max(140, Math.min(760, Math.ceil(Number(d.height) || 320)));
    frameHeights.set(d.id, h);
    const frame = document.querySelector(`iframe.kv-frame[data-visual-id="${CSS.escape(String(d.id))}"]`);
    if (frame) frame.style.height = `${h}px`;
  });

  window.addEventListener('resize', () => {
    if (panelOpen) renderPanel();
  });

  window.addEventListener('reading-session-ready', ev => {
    session = ev.detail || null;
    visuals = Array.isArray(session?.visuals)
      ? session.visuals.filter(v => v && typeof v === 'object' && v.id && v.title && (v.kind === 'svg' || v.kind === 'interactive'))
      : [];
    activeId = visuals[0]?.id || '';
    panelOpen = false;
    mountControls();
  });

  window.ReadingVisuals = {
    hasVisuals: () => visuals.length > 0,
    getCount: () => visuals.length,
    isOpen: () => panelOpen,
    isDockedOpen: () => panelOpen && canUseSideDock(),
    open,
    close,
    toggle,
    syncTheme,
    onAnalysisOpened: () => {
      if (panelOpen && canUseSideDock()) {
        panelOpen = false;
        const dock = document.getElementById('analysis-dock');
        if (dock?.dataset.panelMode === 'visuals') delete dock.dataset.panelMode;
        syncToolbarButton();
      }
    }
  };
})();
