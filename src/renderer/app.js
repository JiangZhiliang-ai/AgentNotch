'use strict';

const api = window.workbenchApi || null;
const FALLBACK_KEY = 'agentnotch-preview-v1';

const ALL_MODULE_IDS = ['ai', 'todo', 'clip', 'notes', 'timer', 'recorder', 'commands'];
const WIDGET_IDS = Board.ids;
const WIDGET_DEFAULT_SIZES = {
  todo: 'medium',
  clip: 'medium',
  notes: 'medium',
  timer: 'medium',
  recorder: 'medium',
  commands: 'medium',
};
const WIDGET_AREA = { mini:2, small:4, medium:8, large:16 };

// Convert the old saved size labels using a six-column occupancy mask.
function resolveBentoPlacements(ids, sizes) {
  const result = {};
  if (ids.length < 6) {
    const rows = ids.length <= 3 ? 1 : 2;
    const span = ids.length === 5 ? 4 : 12 * rows / Math.max(1,ids.length);
    ids.forEach((id,i) => {
      const offset = ids.length === 5 && i > 2 ? i + 1 : i;
      result[id] = { column:(offset*span)%12, row:2*Math.floor(offset*span/12),
        width:span, height:ids.length===5 && !i ? 4 : 4/rows };
    });
    return result;
  }
  const seen = new Set();
  function assign(mask, i) {
    if (i === ids.length) return mask === 0xffffff;
    if (seen.has(mask)) return false;
    seen.add(mask);
    const area = WIDGET_AREA[sizes[ids[i]]] || 8;
    const wide = area >= 8 ? 2 : 1;
    const tall = area / (wide * 2);
    let stamp = 0;
    for (let r=0; r<tall; ++r) stamp |= ((1<<wide)-1) << (6*r);
    for (let slot=0; slot<6*(5-tall); ++slot) {
      if (slot%6 + wide > 6 || mask & (stamp<<slot)) continue;
      if (!assign(mask | (stamp<<slot),i+1)) continue;
      result[ids[i]] = { column:2*(slot%6), row:Math.floor(slot/6), width:wide*2, height:tall };
      return true;
    }
    return false;
  }
  if (!assign(0,0)) ids.forEach((id,i) => {
    result[id]={column:4*(i%3), row:i<3 ? 0 : 2, width:4, height:2};
  });
  return result;
}

function ensureBentoState() {
  if (!Array.isArray(appState.bentoOrder) || appState.bentoOrder.length !== 6) {
    appState.bentoOrder = [...WIDGET_IDS];
  } else {
    const clean = [...new Set(appState.bentoOrder.filter(id => WIDGET_IDS.includes(id)))];
    for (const id of WIDGET_IDS) {
      if (!clean.includes(id)) clean.push(id);
    }
    appState.bentoOrder = clean;
  }
  const sizes = {...WIDGET_DEFAULT_SIZES,...appState.bentoSizes};
  appState.bentoSizes = WIDGET_IDS.reduce((sum,id) => sum+WIDGET_AREA[sizes[id]],0) === 48
    ? sizes : {...WIDGET_DEFAULT_SIZES};
  if (!Array.isArray(appState.bentoHidden)) appState.bentoHidden = [];
}

function widgetSizeIconSvg(size) {
  if (size === 'large') return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="2" width="12" height="12" rx="2.5"/><path d="M5 11 11 5M11 5H7.5M11 5v3.5"/></svg>';
  if (size === 'medium') return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="4" width="12" height="8" rx="2"/></svg>';
  if (size === 'small') return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="8" height="8" rx="2"/></svg>';
  return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="6" width="10" height="4" rx="1.5"/></svg>';
}

function measureNaturalPanelHeight() {
  const topbar = document.getElementById('notch-topbar');
  // Other pages share the last measured home height and scroll below the header.
  const activePage = document.querySelector('#page-home.active');
  if (!topbar || !activePage) return 0;
  const topRect = topbar.getBoundingClientRect();
  const topStyle = getComputedStyle(topbar);
  let total = topRect.height + (parseFloat(topStyle.marginBottom) || 0);
  if (!byId('rec-status').hidden) total += byId('rec-status').offsetHeight + 8;
  for (const ch of activePage.children) {
    const cs = getComputedStyle(ch);
    if (cs.display === 'none') continue;
    const h = Math.max(ch.getBoundingClientRect().height, ch.scrollHeight);
    total += h + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
  }
  // bottom padding of .wrap (14px)
  total += 14;
  return Math.ceil(total);
}

let resizeRaf = null;
let resizeSettleTimer = null;
function schedulePanelResize(settle = false) {
  if (!api || !api.resizePanelHeight) return;
  if (resizeRaf) cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = null;
    const h = measureNaturalPanelHeight();
    if (h >= 120) api.resizePanelHeight(h);
  });
  if (settle) {
    if (resizeSettleTimer) clearTimeout(resizeSettleTimer);
    resizeSettleTimer = setTimeout(() => {
      resizeSettleTimer = null;
      const h = measureNaturalPanelHeight();
      if (h >= 120) api.resizePanelHeight(h);
    }, 80);
  }
}

let appState = {
  bentoOrder: [...WIDGET_IDS],
  bentoSizes: { ...WIDGET_DEFAULT_SIZES },
  bentoHidden: [],
  rows: [],
  layout: [],
  folders: [],
  todos: [],
  scratchNote: '',
  notes: [],
  clips: [],
  commands: [
    { id: 'cmd-1', text: '帮我检查这段代码的边界条件和潜在 Bug' },
    { id: 'cmd-2', text: '把以上结论整理成 3 条能直接拍板的方案' },
  ],
  recordings: [],
  settings: {
    alertDurationMs: 3500,
    contentProtection: false,
    autoRefreshQuota: true,
    orcaNotifyEnabled: true,
    orcaGooglePreview: false,
    grokReplyPreview: false,
    ccCloudNotifyEnabled: true,
    ccCloudReplyPreview: false,
    ccCloudQuestionPreview: false,
    clipWatchEnabled: true,
  },
};

let quotaCards = [
  { id: 'codex', name: 'GPT Codex', valueText: '--', percentLeft: null, color: '#22c55e', subText: '待连接' },
  { id: 'deepseek', name: 'DeepSeek', valueText: '--', percentLeft: null, color: '#f59e0b', subText: '本地直连' },
  { id: 'antigravity', name: 'Antigravity', valueText: '--', percentLeft: null, color: '#3b82f6', subText: 'CLI 静默' },
  { id: 'gemini', name: 'Gemini', valueText: '--', percentLeft: null, color: '#818cf8', subText: 'CLI 静默' },
  { id: 'grok', name: 'Grok Bot', valueText: '--', percentLeft: null, color: '#06b6d4', subText: 'CLI 静默' },
];
const latestByApp = new Map();
let activeFolder = 'all';
let showCompleted = false;
let clipFilter = 'all';
let pDrag = null;
let toastTimer = null;
let timerSeconds = 600;
let timerHandle = null;

// Real MediaRecorder state
let mediaRecorder = null;
let recSeconds = 0;
let recTimer = null;

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

function setStatus(msg) {
  const el = document.getElementById('status-msg');
  if (el && msg) el.textContent = msg;
}

function persist(patch, msg) {
  const settings = { ...appState.settings, ...patch.settings };
  Object.assign(appState, patch, { settings });
  if (api) api.saveState(patch).catch(() => toast('写入失败，请检查磁盘空间和权限'));
  else {
    try { window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(appState)); } catch {}
  }
  if (msg) setStatus(msg);
}

function copyLabel(clip) {
  return clip.type !== 'image' ? '复制文字' : clip.original ? '复制原图' : '复制预览';
}
async function copyClip(clip, button) {
  try {
    const result = api ? await api.restoreClip(clip.id)
      : clip.type !== 'image' && await copyText(clip.text) ? 'text' : 'failed';
    if (result === 'missing') {
      toast('记录已不存在，请重新选择');
      return false;
    }
    const message = {original:'原图已复制', preview:'已复制预览，原图不可用', text:'文字已复制'}[result];
    if (!message) throw Error('Clipboard unavailable');
    if (button) {
      button.classList.add('copied');
      setTimeout(() => button.classList.remove('copied'),1100);
    }
    toast(message);
    return true;
  } catch {
    toast('系统剪贴板写入失败，请重试');
    return false;
  }
}

function renderRecentClips() {
  const list = byId('home-clip-list');
  if (!list) return;
  const clips = appState.clips;
  let next = 0;
  function appendPage() {
    const batch = document.createDocumentFragment();
    const end = Math.min(next + 30, clips.length);
    while (next < end) {
      const clip = clips[next++];
      const row = element('div','mini-clip');
      const left = element('div','mini-clip-left');
      if (clip.type === 'image' && clip.imageUrl) {
        const img = element('img','mini-thumb');
        img.loading = 'lazy';
        img.alt = '';
        img.src = clip.imageUrl;
        left.append(img);
      }
      left.append(element('span','',clip.text || '图片'));
      const copy = iconAction(copyLabel(clip), 'copy', () => copyClip(clip, copy));
      row.append(left, copy, clipOriginLine(clip, true));
      row.onclick = () => copyClip(clip, copy);
      batch.append(row);
    }
    list.append(batch);
  }
  appendPage();
  list.onscroll = () => {
    if (next < clips.length && list.scrollHeight - list.clientHeight - list.scrollTop < 120) appendPage();
  };
}

async function copyText(text) {
  try {
    if (api) {
      if (!await api.copyText(text)) throw Error('Clipboard unavailable');
    } else await navigator.clipboard.writeText(text);
    toast('文字已复制');
    return true;
  } catch {
    toast('系统剪贴板写入失败，请重试');
    return false;
  }
}

function formatTime(ts) {
  const diff = Math.max(0, Date.now() - (Number(ts) || Date.now()));
  const m = Math.floor(diff / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m}分钟前`;
  return `${Math.floor(m / 60)}小时前`;
}

function formatTimerText(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

let currentPage = 'home';
let lastNonSettingsPage = 'home';
let focusedCard = null; // { r, c, prevWeights, prevH }


function goPage(page, opts = {}) {
  const toggleSettings = Boolean(opts.toggleSettings);
  let target = page;
  if (target === 'settings' && toggleSettings && currentPage === 'settings') {
    target = lastNonSettingsPage || 'home';
  }
  if (target !== 'settings') lastNonSettingsPage = target;
  if (currentPage === 'recordings' && target !== 'recordings') stopPlayback();
  currentPage = target;
  byId('page-' + target).scrollTop = 0;
  if (target === 'home') renderHome();
  topNavigation.activate(target);
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${target}`));
  if (target === 'commands') renderCommandsPage();
  if (target === 'notes') renderNotesPage();
  if (target === 'recordings') renderRecordingsPage();
  if (target === 'clip') renderClipsPage();
  if (target === 'todo') { showCompleted = false; renderTodos(); }
  if (target === 'settings') { void refreshHookStatusUI(); initLimits(); }
  schedulePanelResize(true);
}

function buildQuotaHtml() {
  return quotaCards.slice(0, 5).map((c) => {
    const known = Number.isFinite(c.percentLeft);
    const pct = known ? Math.max(0, Math.min(100, c.percentLeft)) : 0;
    const color = c.color || '#22c55e';
    const sub = c.subText || c.metaLeft || c.subtitle || '';
    const reset = c.resetText || c.sourceStatus || '';
    const gemini = c.id === 'gemini';
    const action = gemini && (c.needsLogin || c.retry)
      ? `<button type="button" class="q-action" data-action="${c.needsLogin ? 'login' : 'retry'}" title="${c.needsLogin ? '登录以同步 Gemini 额度' : '仅刷新 Gemini 额度'}">${c.needsLogin ? '登录' : '重试'}</button>`
      : '';
    const name = gemini ? '<button type="button" class="q-open" aria-label="打开 Gemini">Gemini</button>' : c.name || c.id;
    const tip = `${gemini ? '点击打开 Gemini' : c.name || c.id} · ${[c.sourceStatus, c.sourceDesc, c.windowHint, latestByApp.get(c.id)].filter(Boolean).join(' · ') || '点击打开应用'}`.replace(/"/g, '&quot;');
    if (c.windows?.length) {
      const rows = c.windows.map(w => {
        const hasValue = Number.isFinite(w.percent);
        const amount = hasValue ? w.percent + '%' : '—';
        return `<div class="q-window" aria-label="${w.detail}">
          <span>${w.label}</span>
          <div class="bar-bg" style="visibility:${hasValue ? 'visible' : 'hidden'}"><div class="bar-fg" style="width:${hasValue ? w.percent : 0}%;background:${color}"></div></div>
          <strong style="color:${color}">${amount}</strong><span>${w.reset}</span>
        </div>`;
      }).join('');
      return `<div class="q-item q-pair${c.stale ? ' q-previous' : ''}" data-open="${c.id}" title="${tip}">
        <div class="q-top"><span>${name}</span><small>${c.stale ? '上次 · ' + action : '剩余'}</small><small>距重置</small></div>
        ${rows}
      </div>`;
    }
    return `
      <div class="q-item" data-open="${c.id || ''}" title="${tip}">
        <div class="q-top"><span>${name}</span><span style="color:${color}">${c.valueText || '--'}</span></div>
        <div class="bar-bg" style="visibility:${known ? 'visible' : 'hidden'};opacity:${c.stale ? 0.45 : 1}"><div class="bar-fg" style="width:${pct}%;background:${color}"></div></div>
        <div class="q-meta"><span>${sub}</span><span>${action || reset}</span></div>
      </div>`;
  }).join('');
}

const MODULES = {
  ai: { id: 'ai', name: 'AI 平台中控', cls: 'ai', extra: null, render: buildQuotaHtml },
  todo: {
    id: 'todo',
    name: '今日待办',
    cls: '',
    extra: { label: '待办库 ↗', page: 'todo' },
    render: () => `<div id="home-todo-list"></div><div class="todo-inp-wrap"><span class="todo-plus-ring">＋</span><input class="inp" id="home-todo-inp" placeholder="添加待办回车保存..." /></div>`,
  },
  clip: {
    id: 'clip',
    name: '最近剪贴',
    cls: '',
    extra: { label: '剪贴库 ↗', page: 'clip' },
    render: () => {
      if (!appState.clips.length) return `<div class="muted" style="text-align:center;">复制文字或截图后自动出现在这里</div>`;
      return `<div id="home-clip-list"></div>`;
    },
  },
  notes: {
    id: 'notes',
    name: '随笔记',
    cls: '',
    extra: { label: '笔记库 ↗', page: 'notes' },
    render: () => {
      const fz = Number(appState.settings.noteFontSize) || 12.5;
      const col = appState.settings.noteColor || '#e2e8f0';
      const colors = ['#e2e8f0', '#94a3b8', '#fde047', '#93c5fd', '#86efac'];
      const sizes = [12, 13.5, 15];
      const dots = colors.map((c) => `<button type="button" class="note-dot ${col === c ? 'active' : ''}" data-note-col="${c}" style="background:${c}" title="切换文字颜色"></button>`).join('');
      const szBtns = sizes.map((s) => `<button type="button" class="note-sz-btn ${fz === s ? 'active' : ''}" data-note-fz="${s}">${s === 12 ? '小' : (s === 13.5 ? '中' : '大')}</button>`).join('');
      return `<div class="note-toolbar">${dots}<span style="flex:1"></span><button type="button" class="note-sz-btn note-add" id="home-add-image" title="插入图片，也可按 ⌘V 粘贴">＋ 图片</button>${szBtns}</div><div class="note-ta" id="home-editor" style="font-size:${fz}px;color:${col};"></div>`;
    },
  },
  timer: {
    id: 'timer',
    name: '专注计时',
    cls: 'timer',
    extra: null,
    render: () => {
      const defMins = Math.max(1, Math.min(180, Number(appState.settings.timerDefaultMinutes) || 10));
      const tCol = appState.settings.timerColor || '#facc15';
      const tColors = ['#f8fafc', '#facc15', '#60a5fa', '#4ade80', '#fb7185'];
      const tDots = tColors.map((c) => `<button type="button" class="note-dot ${tCol === c ? 'active' : ''}" data-timer-col="${c}" style="background:${c}" title="切换计时数字颜色"></button>`).join('');
      const presets = [5, 10, 25, 45];
      const pills = presets.map((m) => `<button type="button" class="t-pill ${defMins === m ? 'active' : ''}" data-t-min="${m}" style="${defMins === m ? `border-color:${tCol};color:${tCol};` : ''}">${m}m</button>`).join('');
      return `<div class="note-toolbar" style="justify-content:center;">${tDots}</div><div style="text-align:center;cursor:pointer;" id="timer-box"><div class="timer-num" id="timer-num" style="color:${tCol};">${formatTimerText(timerSeconds)}</div><div class="muted">${timerHandle ? '点击暂停' : !timerSeconds ? '已结束 · 点击重新开始' : timerSeconds < defMins * 60 ? '点击继续' : `点击开始 ${defMins} 分钟专注`}</div></div><div class="timer-presets">${pills}<button type="button" class="t-pill" id="btn-timer-reset" title="重置为 ${defMins} 分钟">重置</button></div>`;
    },
  },
  recorder: {
    id: 'recorder',
    name: '快速录音',
    cls: 'recorder',
    extra: { label: '录音库 ↗', page: 'recordings' },
    render: () => `<div class="rec-primary">
      <button class="rec-dot" id="home-rec-btn" type="button"></button>
      <div><b id="home-rec-time">00:00</b><div class="muted" id="home-rec-label"></div></div>
    </div><button id="rec-latest" class="rec-latest" type="button" hidden></button>`,
  },
  commands: {
    id: 'commands',
    name: '常用指令',
    cls: '',
    extra: { label: '指令库 ↗', page: 'commands' },
    render: () => `<div class="cmd-tools">
      <input class="inp" type="search" id="home-cmd-search" placeholder="搜索用途、标题或正文" aria-label="搜索全部指令" />
      <button id="home-cmd-new" class="btn primary" type="button" aria-label="新建指令" title="新建指令">＋</button>
    </div><div id="home-cmd-filters" class="cmd-filters"></div><div id="home-cmd-list"></div>`,
  },
};

// Use only real background hits. A child control can remove itself during
// its own click, so do not infer a blank hit just from a missing parent.
function bindLibrarySurface(card, openLibrary) {
  card.classList.add('has-library');
  const blank = '.card, .c-body, .c-head, .c-title, .c-title span, .c-actions, ' +
    '#home-todo-list, #home-cmd-list, #home-clip-list, #home-editor, .note-picture, ' +
    '.library-empty, .c-body > .muted, #home-todo-list > .muted, .rec-primary';
  let press;
  function available(e) {
    if (dragSrc || card.closest('.editing') || card.querySelector('[aria-busy="true"]')) return false;
    const el = e.target;
    if (!el.matches(blank) || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return false;
    const rect = el.getBoundingClientRect();
    return !(el.scrollHeight > el.clientHeight && e.clientX >= rect.right - 9);
  }
  card.addEventListener('pointerdown', e => {
    press = available(e) ? { x:e.clientX, y:e.clientY, target:e.target } : null;
  }, true);
  for (const type of ['dragstart', 'pointercancel', 'scroll']) {
    card.addEventListener(type, () => { press = null; }, true);
  }
  card.addEventListener('click', e => {
    const start = press;
    press = null;
    if (!available(e) || e.defaultPrevented) return;
    if (e.detail && (!start || start.target !== e.target ||
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5)) return;
    openLibrary();
  });
}

function renderHome() {
  const todoScroll = byId('home-todo-list')?.scrollTop || 0;
  const noteScroll = byId('home-editor')?.scrollTop || 0;
  if (dragSrc) return;
  const layout = currentLayout();
  drawBoardTools(layout);
  const root = document.getElementById('grid');
  root.replaceChildren();

  // 2. 顶部超薄 66px AI 额度胶囊条（去掉冗余标题行与底部绿条，省出 ~86px 全部还给下方随笔记/待办）
  if (!layout.hideAI) {
    const heroSlot = document.createElement('div');
    heroSlot.className = 'ai-hero-slot';
    const aiBar = document.createElement('div');
    aiBar.className = 'ai-slim-bar';
    aiBar.dataset.id = 'ai';
    aiBar.innerHTML = MODULES.ai.render();
    heroSlot.append(aiBar);
    root.append(heroSlot);
  }

  if (layout.tiles.length) {
    const bento = document.createElement('div');
    bento.className = 'widget-bento';
    for (const t of layout.tiles) {
      const id = t.id;
      const mod = MODULES[id];
      const c = document.createElement('section');
      c.className = `card ${mod.cls}`.trim();
      c.dataset.id = id;
      positionTile(c,t);
      const head = document.createElement('div');
      head.className = 'c-head';
      const title = document.createElement('div');
      title.className = 'c-title';
      title.innerHTML = `<span style="color:#64748b">⋮⋮</span><span>${mod.name}</span>`;

      const acts = document.createElement('div');
      acts.className = 'c-actions';
      if (mod.extra) {
        const lnk = document.createElement('button');
        lnk.type = 'button';
        lnk.className = 'icon-link';
        lnk.textContent = mod.extra.label;
        lnk.title = '打开' + mod.extra.label.replace(' ↗','');
        const openLibrary = () => {
          if (id === 'commands') return openCommands(null);
          if (id === 'notes') { selectedNote = 'live'; groupValues.note=''; }
          goPage(mod.extra.page);
        };
        lnk.onclick = ev => { ev.stopPropagation(); openLibrary(); };
        bindLibrarySurface(c, openLibrary);
        acts.append(lnk);
      }
      if (layout.tiles.length > 1) {
        const szBtn = document.createElement('button');
        szBtn.type = 'button';
        szBtn.className = 'widget-size-control';
        szBtn.title = `当前 ${t.w} × ${t.h} · 切换尺寸`;
        szBtn.innerHTML = widgetSizeIconSvg(c.dataset.widgetSize);
        szBtn.onclick = (ev) => {
          ev.stopPropagation();
          changeLayout({...layout,tiles:Board.cycle(layout.tiles,id)},'已调整'+mod.name);
        };
        acts.append(szBtn);
      }
      head.append(title, acts);

      const body = document.createElement('div');
      body.className = 'c-body';
      body.innerHTML = mod.render();

      c.append(head, body);

      bento.append(c);
    }
    bindBoard(bento,layout);
    root.append(bento);
  }
  const g = root;

  // Bind Home Todo card
  const homeTodoList = document.getElementById('home-todo-list');
  if (homeTodoList) {
    homeTodoList.replaceChildren();
    const activeItems = appState.todos.filter(t => !t.done);
    if (!activeItems.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.style.cssText = 'text-align:center;padding:8px 0;';
      empty.textContent = '暂无待办';
      homeTodoList.append(empty);
    } else {
      for (const t of activeItems) {
        const row = document.createElement('div');
        row.className = 'home-todo-row' + (t.done ? ' done' : '');
        const chk = document.createElement('span');
        chk.className = 'chk';
        chk.textContent = t.done ? '✓' : '';
        const txt = document.createElement('span');
        txt.className = 'home-todo-txt';
        txt.title = t.text;
        txt.textContent = t.text;
        row.append(chk, txt);
        if (t.source) {
          const tag = document.createElement('span');
          tag.className = 'src-tag ' + (t.source === 'Codex' ? 'codex' : t.source === 'CC Cloud' ? 'cc' : '');
          tag.textContent = t.source;
          row.append(tag);
        }
        row.onclick = () => toggleTodo(t);
        row.append(dueButton(t));
        row.append(iconAction('删除待办', 'trash', () => removeTodo(t, true)));
        homeTodoList.append(row);
      }
    }
  }
  if (homeTodoList) homeTodoList.scrollTop = todoScroll;
  const homeTodoInp = document.getElementById('home-todo-inp');
  if (homeTodoInp) {
    homeTodoInp.value = todoDraft;
    homeTodoInp.oninput = () => { todoDraft = homeTodoInp.value; };
    homeTodoInp.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && homeTodoInp.value.trim()) {
        todoDraft = '';
        appState.todos.unshift({
          id: `t-${Date.now()}`,
          folder: '',
          text: homeTodoInp.value.trim(),
          source: '',
          done: false,
          createdAt: Date.now(),
        });
        persist({ todos: appState.todos });
        renderHome();
        renderTodos();
        byId('home-todo-list').scrollTop = 0;
        toast('已添加待办');
      }
    };
  }

  schedulePanelResize();

  bindQuotaCards(g);

  renderRecentClips();

  const ta = byId('home-editor');
  if (ta) {
    const editor=noteEditor(ta,liveNote(),true);
    byId('home-add-image').onclick=editor.choose;
    ta.scrollTop=noteScroll;
  }
  document.querySelectorAll('[data-note-col]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const col = btn.dataset.noteCol;
      persist({ settings: { noteColor: col } });
      if (ta) ta.style.color = col;
      document.querySelectorAll('[data-note-col]').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });
  document.querySelectorAll('[data-note-fz]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const fz = Number(btn.dataset.noteFz) || 12.5;
      persist({ settings: { noteFontSize: fz } });
      if (ta) ta.style.fontSize = `${fz}px`;
      document.querySelectorAll('[data-note-fz]').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });

  const tBox = document.getElementById('timer-box');
  if (tBox) {
    tBox.onclick = () => {
      const defSec = (Math.max(1, Math.min(180, Number(appState.settings.timerDefaultMinutes) || 10))) * 60;
      if (timerHandle) {
        clearInterval(timerHandle);
        timerHandle = null;
      } else {
        if (!timerSeconds) timerSeconds = defSec;
        const end = Date.now() + timerSeconds * 1000;
        timerHandle = setInterval(() => {
          timerSeconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
          if (!timerSeconds) {
            clearInterval(timerHandle);
            timerHandle = null;
            toast('本次专注已结束');
            api?.timerDone?.();
            renderHome();
            return;
          }
          const n = document.getElementById('timer-num');
          if (n) n.textContent = formatTimerText(timerSeconds);
        }, 1000);
      }
      renderHome();
    };
  }
  document.querySelectorAll('[data-t-min]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const mins = Number(btn.dataset.tMin) || 10;
      if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
      timerSeconds = mins * 60;
      persist({ settings: { timerDefaultMinutes: mins } }, `计时已设为 ${mins} 分钟`);
      renderHome();
    };
  });
  const tResetBtn = document.getElementById('btn-timer-reset');
  if (tResetBtn) {
    tResetBtn.onclick = (e) => {
      e.stopPropagation();
      if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
      const mins = Math.max(1, Math.min(180, Number(appState.settings.timerDefaultMinutes) || 10));
      timerSeconds = mins * 60;
      renderHome();
    };
  }
  document.querySelectorAll('[data-timer-col]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const col = btn.dataset.timerCol;
      persist({ settings: { timerColor: col } });
      const numEl = document.getElementById('timer-num');
      if (numEl) numEl.style.color = col;
      document.querySelectorAll('[data-timer-col]').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.t-pill.active').forEach((p) => { p.style.borderColor = col; p.style.color = col; });
    };
  });

  const recBtn = document.getElementById('home-rec-btn');
  if (recBtn) recBtn.onclick = () => { void toggleRecording(); };

  renderHomeCommands();
  syncRecording();
}

function removeTodo(t, home = false) {
  confirmRemoval('删除这条待办？', short(t.text), async () => {
    await saveItems({todos:appState.todos.filter(x => x.id !== t.id)});
    if (home) renderHome();
    renderTodos();
  });
}

function boardName(value, except) {
  const name = value.trim();
  if (!name) { toast('请输入板块名称'); return ''; }
  if (name === '全部待办' || appState.folders.some(f => f.id !== except && f.name === name)) {
    toast('这个名称已在使用'); return '';
  }
  return name;
}

function renameBoard(f) {
  const box = element('input','inp');
  box.setAttribute('aria-label','板块名称');
  box.maxLength = 40;
  box.value = f.name;
  showDialog('重命名板块', box, '保存', async () => {
    const name = boardName(box.value, f.id);
    if (!name) {
      box.setCustomValidity(box.value.trim() ? '这个名称已在使用' : '请输入板块名称');
      box.reportValidity();
      return false;
    }
    await saveItems({ folders: appState.folders.map(x => x.id === f.id ? {...x,name} : x) });
    renderTodos();
  });
  box.oninput = () => box.setCustomValidity('');
  box.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) byId('dialog-actions').lastElementChild.click();
  };
  box.select();
}

function removeBoard(f) {
  const count = appState.todos.filter(t => t.folder === f.id).length;
  confirmRemoval('删除板块「' + f.name + '」？', count
    ? count + ' 条待办将保留在「全部待办」中，完成状态不变。' : '这个板块中没有待办。', async () => {
    await saveItems({
      folders: appState.folders.filter(x => x.id !== f.id),
      todos: appState.todos.map(t => t.folder === f.id ? {...t,folder:''} : t),
    });
    if (activeFolder === f.id) activeFolder = 'all';
    renderTodos();
  }, '删除板块');
}

async function toggleTodo(t) {
  const prev = appState.todos;
  const next = prev.map(item => item.id === t.id ? {...item,done:!item.done} : item);
  appState.todos = next;
  showCompleted = false;
  renderTodos();
  if (currentPage === 'home') renderHome();
  try {
    if (api) await api.saveState({todos:next});
    else localStorage.setItem(FALLBACK_KEY, JSON.stringify(appState));
  } catch {
    if (appState.todos === next) appState.todos = prev;
    renderTodos();
    if (currentPage === 'home') renderHome();
    toast('待办状态保存失败，请重试');
  }
}

function renderTodos() {
  const fList = byId('folder-list');
  const previousScroll = fList.scrollTop;
  fList.replaceChildren();
  const pushRow = (id, label, count, board) => {
    const row = element('div', 'folder-item' + (activeFolder === id ? ' active' : ''));
    const choose = action('', () => {
      showCompleted = false;
      activeFolder = id;
      renderTodos();
      byId('todo-list').scrollTop = 0;
    }, 'board-select');
    choose.title = label;
    choose.setAttribute('aria-pressed', String(activeFolder === id));
    choose.append(element('span','board-label',label), element('span','folder-count',count));
    row.append(choose);
    if (board) row.append(
      iconAction('重命名板块', 'edit', () => renameBoard(board)),
      iconAction('删除板块', 'trash', () => removeBoard(board))
    );
    fList.append(row);
  };
  pushRow('all', '全部待办', appState.todos.filter(t => !t.done).length);
  for (const f of appState.folders) {
    pushRow(f.id, f.name, appState.todos.filter(t => t.folder === f.id && !t.done).length, f);
  }

  fList.scrollTop = previousScroll;
  const shown = activeFolder === 'all' ? appState.todos : appState.todos.filter((t) => t.folder === activeFolder);
  const fObj = appState.folders.find((f) => f.id === activeFolder);
  document.getElementById('todo-heading').textContent = fObj?.name || '全部待办';
  const active = shown.filter(t => !t.done), done = shown.filter(t => t.done);
  if (!done.length) showCompleted = false;
  byId('todo-stats').textContent = '未完成 ' + active.length;
  const toggle = byId('toggle-completed');
  toggle.hidden = !done.length;
  toggle.textContent = (showCompleted ? '收起已完成 ' : '已完成 ') + done.length + (showCompleted ? '  ▴' : '  ▾');
  toggle.setAttribute('aria-expanded',String(showCompleted));
  toggle.onclick = () => {
    showCompleted = !showCompleted;
    renderTodos();
    if (showCompleted) byId('completed-title')?.scrollIntoView({block:'nearest'});
    else byId('todo-list').scrollTop = 0;
  };
  const tList = byId('todo-list');
  tList.replaceChildren();
  if (!active.length && !showCompleted) {
    tList.append(element('div','muted todo-empty',done.length ? '全部完成，可在右上角查看已完成事项' : '暂无待办，在下方输入添加'));
  }
  for (const t of showCompleted ? [...active, ...done] : active) {
    if (t === done[0]) {
      const heading = element('div','section-label','已完成 · ' + done.length);
      heading.id = 'completed-title';
      tList.append(heading);
    }
    const row = document.createElement('div');
    row.className = 'todo-row' + (t.done ? ' done' : '');
    const left = element('button','todo-left');
    left.type = 'button';
    left.title = t.done ? '恢复为未完成' : '标记为完成';
    const chk = document.createElement('span');
    chk.className = 'chk';
    chk.textContent = t.done ? '✓' : '';
    const txt = document.createElement('span');
    txt.textContent = t.text;
    left.append(chk, txt);
    left.onclick = () => toggleTodo(t);
    const right = document.createElement('div');
    right.className = 'row-gap';
    if (t.source) {
      const tag = document.createElement('span');
      tag.className = 'src-tag ' + (t.source === 'Codex' ? 'codex' : t.source === 'CC Cloud' ? 'cc' : '');
      tag.textContent = t.source;
      right.append(tag);
    }
    if (!t.done) right.append(dueButton(t));
    if (appState.folders.length) {
      const move = element('select','board-move');
      move.setAttribute('aria-label','移动待办到板块');
      move.add(new Option('未分组',''));
      for (const f of appState.folders) move.add(new Option(f.name, f.id));
      move.value = appState.folders.some(f => f.id === t.folder) ? t.folder : '';
      move.title = '移动待办到板块';
      move.onchange = async () => {
        try {
          await saveItems({todos:appState.todos.map(x => x.id === t.id ? {...x, folder:move.value} : x)});
        } catch { toast('移动失败，请重试'); }
        renderTodos();
      };
      right.append(move);
    }
    right.append(action('编辑', () => editText('编辑待办',t.text, async text => {
      await saveItems({todos:appState.todos.map(x => x.id === t.id ? {...x,text} : x)});
      renderTodos();
    }), 'text-action'), action('删除', () => removeTodo(t), 'text-action danger'));
    row.append(left, right);
    tList.append(row);
  }
}

function clipDate(ms) {
  const d = new Date(ms);
  if (!ms || Number.isNaN(d.valueOf())) return '时间未知';
  const two = n => String(n).padStart(2,'0');
  return d.getFullYear() + '-' + two(d.getMonth()+1) + '-' + two(d.getDate()) +
    ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
}
function clipSource(c) { return c.sourceApp || (c.observedChange === undefined ? '未记录来源' : '来源未知'); }
function clipStamp(ms) {
  const date = clipDate(ms);
  return date === '时间未知' ? date : date + ':' + String(new Date(ms).getSeconds()).padStart(2,'0');
}
function sourceSite(c) {
  if (!c.sourceUrl) return '';
  try { return new URL(c.sourceUrl).hostname; } catch { return ''; }
}
function clipOriginLine(clip,mini = false) {
  const line = action('', () => showClipDetail(clip), 'clip-origin' + (mini ? ' mini-origin' : ''));
  const stamp = clipStamp(clip.createdAt);
  const site = sourceSite(clip);
  const name = [clip.sourceApp,site].filter(Boolean).join(' · ') || clipSource(clip);
  const summary = stamp + ' · ' + name + ' · 查看剪贴详情';
  line.title = summary;
  line.setAttribute('aria-label',summary);
  line.append(element('time','mini-time',stamp));
  if (mini || site) line.append(element('span',clip.sourceApp || site ? 'known-origin' : '',mini ? name : site));
  return line;
}

function renderClipsPage() {
  const apps = byId('clip-app');
  const selected = apps.value;
  const sources = [...new Set(appState.clips.map(clipSource))].sort((a,b)=>a.localeCompare(b,'zh'));
  if (selected && !sources.includes(selected)) sources.push(selected);
  apps.replaceChildren(new Option('全部应用',''),...sources.map(name => new Option(name,name)));
  apps.value = selected;
  apps.onchange = renderClipsPage;
  const kw = (document.getElementById('clip-search').value || '').trim().toLowerCase();
  const statsEl = document.getElementById('clip-stats');

  const el = document.getElementById('clip-grid');
  el.replaceChildren();
  const favView=clipFilter==='fav';
  byId('org-link').hidden=!favView;
  const matchesGroup=favView ? groupSelector('link',appState.clips.filter(c=>c.fav),renderClipsPage) : ()=>true;
  const filtered = appState.clips.filter((c) => {
    const matchType = clipFilter === 'all' || (clipFilter === 'fav' ? c.fav : c.type === clipFilter);
    if (!matchType || !matchesGroup(c) || (selected && clipSource(c) !== selected)) return false;
    if (!kw) return true;
    const stamp = clipStamp(c.createdAt);
    const haystack = [c.organization?.title,c.organization?.group,c.text, clipSource(c), c.sourceUrl, stamp, stamp.replace(/-/g,'/'), created(c.createdAt)].join(' ').toLowerCase();
    return kw.split(/\s+/).every(word => haystack.includes(word));
  });
  const filtering = Boolean(selected || kw || clipFilter !== 'all');
  statsEl.textContent = filtering ? '匹配 ' + filtered.length + ' 条' :
    appState.clips.length + ' / 2000 条 · ' + (appState.settings.clipDays || 14) + ' 天';
  const clear = byId('btn-clear-clips');
  clear.disabled = !filtered.length;
  clear.textContent = filtering ? '清空筛选结果' : '清空全部';
  clear.onclick = () => clearVisibleClips(filtered,filtering);
  if (!filtered.length) {
    el.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:42px 0;">${filtering ? '没有匹配的记录，试试其他日期或应用' : '暂无剪贴记录'}</div>`;
    return;
  }
  for (const c of filtered) {
    const card = document.createElement('div');
    card.className = 'clip-card';
    if (c.type === 'image' && c.imageUrl) {
      const img = document.createElement('img');
      img.className = 'clip-img';
      img.loading = 'lazy';
      img.src = c.imageUrl;
      img.alt = '';
      card.append(img);
    }
    const body = document.createElement('div');
    body.className = 'clip-summary';
    body.textContent = c.text || '';
    const meta = document.createElement('div');
    meta.className = 'clip-meta';
    const line = clipOriginLine(c);
    meta.append(element('span','', c.fav ? '★ 收藏' : (c.type === 'image' ? (c.original ? '原图' : '预览') : '文字')));
    const app = action(clipSource(c), () => showClipDetail(c), 'clip-app-name' + (c.sourceApp ? ' known-origin' : ''));
    app.title = line.title;
    meta.append(app);
    clipControls(c,meta);
    const footer = element('div','clip-footer');
    footer.append(line,meta);
    if (c.fav && c.type!=='image' && (favView || c.organization)) {
      const top=element('div','org-link-head');
      const title=element('b','',c.organization?.title || '收藏链接');
      title.title=title.textContent;
      top.append(title,organizeButton('link',c));
      card.append(top);
    }
    card.append(body,footer);
    card.onclick = () => copyClip(c);
    el.append(card);
  }
}

async function refreshHookStatusUI() {
  const txt = document.getElementById('hook-status-text');
  const btn = document.getElementById('btn-switch-hooks');
  if (!txt || !api || !api.getHookStatus) return;
  const st = await api.getHookStatus();
  btn.hidden = !st.oldCount;
  if (st.oldCount > 0) {
    txt.textContent = `发现 ${st.oldCount} 条可迁移的通知绑定。确认后仅更新对应脚本路径。`;
    txt.style.color = '#fbbf24';
    if (btn) btn.disabled = false;
  } else if (st.newCount > 0) {
    txt.textContent = `检测到 ${st.newCount} 条 AgentNotch 通知绑定`;
    txt.style.color = '#86efac';
    btn.textContent = '查看迁移';
  } else {
    txt.textContent = '暂未检测到 Codex / Claude 钩子配置';
  }
}

function showCCMode(mode) {
  const s = appState.settings;
  const on = s.ccCloudNotifyEnabled && s.ccCloudReplyPreview;
  reminderSettings.sync(s);
  const master = byId('sw-cc');
  master.classList.toggle('on', !!s.ccCloudNotifyEnabled);
  master.setAttribute('aria-checked', String(!!s.ccCloudNotifyEnabled));
  const btn = byId('sw-cc-preview');
  btn.disabled = !s.ccCloudNotifyEnabled;
  btn.classList.toggle('on', !!on);
  btn.setAttribute('aria-checked', String(!!on));
  byId('cc-question-row').hidden = !on;
  byId('cc-question').checked = Boolean(s.ccCloudQuestionPreview);
  byId('cc-mode').textContent = !s.ccCloudNotifyEnabled ? '请先开启 CC Cloud 消息提醒' :
    !on ? '预览已关闭' : mode === 'local' ? '已读到本机会话事件' :
    mode === 'unavailable' ? '暂时读不到缓存，请打开 CC Cloud。将自动重试。' : '等待新的会话事件';
}

function syncSettingsUI() {
  showBalanceStatus();
  const s = appState.settings;
  const map = {
    'sw-protect': 'contentProtection',
    'sw-quota': 'autoRefreshQuota',
    'sw-clip': 'clipWatchEnabled',
    'sw-clip-source': 'clipSourceEnabled',
    'sw-orca': 'orcaNotifyEnabled',
    'sw-orca-google': 'orcaGooglePreview',
    'sw-grok-preview': 'grokReplyPreview',
  };
  Object.entries(map).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('on', Boolean(s[key]));
    el.setAttribute('aria-checked',String(Boolean(s[key])));
    el.onclick = () => {
      persist({ settings: { [key]: !appState.settings[key] } });
      if (key === 'autoRefreshQuota') showBalanceStatus();
      el.classList.toggle('on', Boolean(appState.settings[key]));
      el.setAttribute('aria-checked',String(Boolean(appState.settings[key])));
    };
  });
  const googlePreview = byId('sw-orca-google');
  googlePreview.disabled = !s.orcaNotifyEnabled;
  byId('sw-orca').onclick = () => {
    persist({settings:{orcaNotifyEnabled:!s.orcaNotifyEnabled, orcaGooglePreview:false}});
    syncSettingsUI();
  };
  let savingCC = false;
  async function saveCC(settings) {
    if (savingCC) return;
    savingCC = true;
    const controls = ['sw-cc','sw-cc-preview','cc-question'].map(id => byId(id));
    controls.forEach(el => { el.disabled = true; });
    try {
      if (api) {
        await api.saveState({ settings });
        Object.assign(appState.settings, settings);
      } else persist({ settings });
    } catch {
      toast('CC Cloud 设置未保存，已保留原设置');
    } finally {
      savingCC = false;
      controls.forEach(el => { el.disabled = false; });
      showCCMode('waiting');
      if (api?.getCCMode) api.getCCMode().then(showCCMode);
    }
  }
  byId('sw-cc').onclick = () => saveCC(appState.settings.ccCloudNotifyEnabled
    ? { ccCloudNotifyEnabled: false, ccCloudReplyPreview: false, ccCloudQuestionPreview: false }
    : { ccCloudNotifyEnabled: true });
  byId('sw-cc-preview').onclick = () => saveCC({
    ccCloudReplyPreview: !appState.settings.ccCloudReplyPreview, ccCloudQuestionPreview: false,
  });
  byId('cc-question').onchange = e => saveCC({ ccCloudQuestionPreview: e.target.checked });
  showCCMode('waiting');
  if (api?.getCCMode) api.getCCMode().then(showCCMode);
  api?.onCCMode?.(showCCMode);
  const sec = ((Number(s.alertDurationMs) || 3500) / 1000).toFixed(1);
  const range = document.getElementById('dur-range');
  const val = document.getElementById('dur-val');
  if (range) {
    range.value = sec;
    range.oninput = () => {
      val.textContent = `${range.value}s`;
      persist({ settings: { alertDurationMs: Math.round(Number(range.value) * 1000) } });
    };
  }
  if (val) val.textContent = `${sec}s`;
}

// Topbar bindings
function hidePanel() { api?.hideMainWindow(); }

function afterPanelHidden() {
  topNavigation.closeMenu();
  if (currentPage === 'home' || appState.settings.resumeLastPage ||
      document.querySelector('dialog[open]') || byId('shell').classList.contains('editing') ||
      (currentPage === 'todo' && (byId('new-todo-inp').value.trim() || byId('new-folder-inp').value.trim())) ||
      (currentPage === 'recordings' && (recPhase !== 'idle' || speechJob || (currentAudio && !currentAudio.paused)))) return;
  goPage('home');
}

const reminderSettings = createReminderSettings();
const topNavigation = createTopbar({
  navigate(page, customize) {
    const editing = byId('shell').classList.contains('editing');
    if (editing) byId('btn-edit-layout').click();
    if (customize || page !== currentPage || page === 'settings') {
      goPage(page, { toggleSettings: !customize && page === 'settings' });
    }
  },
  save: navigationTabs => persist({settings:{navigationTabs}}),
  hide: hidePanel,
});
document.getElementById('btn-edit-layout').onclick = () => {
  const shell = document.getElementById('shell');
  const btn = document.getElementById('btn-edit-layout');
  const on = shell.classList.toggle('editing');
  btn.classList.toggle('on', on);
  if (on) goPage('home');
  schedulePanelResize(true);
};
byId('btn-hide-to-notch').onclick = hidePanel;
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('dialog[open]')) hidePanel();
});

byId('btn-command-back').onclick = () => goPage('home');
byId('new-command').onclick = () => editCommand();
byId('rec-toggle').onclick = toggleRecording;
api?.onRecordingBlocked?.(() => { goPage('recordings'); toast('请先停止录音并完成保存，再退出应用'); });
document.getElementById('btn-notes-back').onclick = () => goPage('home');
document.getElementById('btn-rec-back').onclick = () => goPage('home');
setupBoardTools();

byId('btn-add-folder').onclick = async () => {
  const inp = byId('new-folder-inp');
  const name = boardName(inp.value);
  if (!name) return;
  const id = crypto.randomUUID();
  const add = byId('btn-add-folder');
  add.disabled = true;
  try {
    await saveItems({ folders: [...appState.folders,{ id, name }] });
    activeFolder = id;
    inp.value = '';
    renderTodos();
    byId('folder-list').scrollTop = byId('folder-list').scrollHeight;
    byId('new-todo-inp').focus();
  } catch { toast('板块未保存，请重试'); }
  finally { add.disabled = false; }
};
document.getElementById('new-folder-inp').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) document.getElementById('btn-add-folder').click(); };

function addTodo() {
  const inp = document.getElementById('new-todo-inp');
  const text = inp.value.trim();
  if (!text) return;
  appState.todos.unshift({ id: `t-${Date.now()}`, folder: activeFolder === 'all' ? '' : activeFolder, text, source: '', done: false, createdAt: Date.now() });
  inp.value = '';
  persist({ todos: appState.todos });
  renderTodos();
  byId('todo-list').scrollTop = 0;
}
document.getElementById('btn-add-todo').onclick = addTodo;
document.getElementById('new-todo-inp').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) addTodo(); };
document.querySelectorAll('#clip-filters .btn').forEach((b) => {
  b.onclick = () => {
    clipFilter = b.dataset.f;
    document.querySelectorAll('#clip-filters .btn').forEach((x) => x.classList.toggle('active', x === b));
    renderClipsPage();
  };
});
document.getElementById('clip-search').oninput = renderClipsPage;
document.getElementById('btn-save-note').onclick = async () => {
  const {body,images}=liveNote();
  if (!body.trim() && !images.length) return toast('首页随笔记为空');
  const title = (body.trim().split('\n')[0] || '图片笔记').slice(0, 24);
  const note = { id: crypto.randomUUID(), title, createdAt: Date.now(), body, images: images.map(pic=>({...pic})) };
  try { await saveItems({ notes: [note, ...appState.notes] }); }
  catch { return toast('归档失败，原文仍在首页'); }
  selectedNote = note.id;
  groupValues.note='';
  if(body.trim()) void autoOrganize('note',note.id);
  renderNotesPage();
  toast(`已归档：${title}`);
};

document.getElementById('btn-login-gemini').onclick = () => {
  if (api && api.loginGemini) api.loginGemini();
};
document.getElementById('btn-switch-hooks').onclick = async () => {
  if (!api || !api.switchHooks) return;
  const res = await api.switchHooks();
  if (!res.cancelled) toast(res.failed ? '部分配置未更新，请检查文件或权限' :
    res.changed ? '已更新 ' + res.changed + ' 个配置文件' : '没有需要迁移的绑定');
  void refreshHookStatusUI();
};
document.querySelectorAll('[data-demo]').forEach((btn) => {
  btn.onclick = () => {
    if (api) api.triggerDemoAlert(btn.dataset.demo);
    else toast(`预览模式：触发 ${btn.dataset.demo}`);
  };
});

function isTypingInHome() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = String(active.tagName || '').toLowerCase();
  return (tag === 'textarea' || tag === 'input') && Boolean(active.closest && active.closest('#page-home'));
}

let geminiBusy = false;
function bindQuotaCards(root) {
  for (const el of root.querySelectorAll('.q-item')) {
    const action = el.querySelector('.q-action');
    if (action && geminiBusy) {
      action.disabled = true;
      action.textContent = '处理中';
    }
    el.onclick = async event => {
      const target = el.dataset.open;
      if (!target || !api) return;
      if (target !== 'gemini' || !event.target.closest('.q-action')) {
        try {
          if (!await api.openPlatformApp(target)) toast('无法打开应用，请检查是否已安装');
        } catch { toast('无法打开应用，请稍后再试'); }
        return;
      }
      if (geminiBusy) return;
      geminiBusy = true;
      const login = action.dataset.action === 'login';
      action.disabled = true;
      action.textContent = login ? '打开中' : '刷新中';
      try {
        if (login) await api.loginGemini();
        else {
          const card = await api.refreshGemini();
          if (card) quotaCards = quotaCards.map(old => old.id === 'gemini' ? card : old);
          toast(!card || card.retry || card.needsLogin || !Number.isFinite(card.percentLeft)
            ? 'Gemini 额度未更新 · ' + (card?.sourceStatus || '稍后再试') : 'Gemini 额度已刷新');
        }
      } catch { toast(login ? '无法打开登录窗口' : 'Gemini 额度刷新失败'); }
      finally {
        geminiBusy = false;
        updateAiBarInPlace();
      }
    };
  }
}

function updateAiBarInPlace() {
  const bar = document.querySelector('.ai-slim-bar');
  if (!bar) return false;
  bar.innerHTML = MODULES.ai.render();
  bindQuotaCards(bar);
  return true;
}

function updateHomeClipsInPlace() {
  const clipCardBody = document.querySelector('.card[data-id="clip"] .c-body');
  if (!clipCardBody) return false;
  clipCardBody.innerHTML = MODULES.clip.render();
  renderRecentClips();
  return true;
}

async function boot() {
  const initServices = () => { initSpeech(); initOrganizer(); };
  if (api?.onServicesReady) api.onServicesReady(initServices);
  else initServices();
  initBalance();
  if (api) {
    try {
      const loaded = await api.getState();
      if (loaded) {
        appState = { ...appState, ...loaded };
        const defMins = Math.max(1, Math.min(180, Number(appState.settings && appState.settings.timerDefaultMinutes) || 10));
        if (!timerHandle) timerSeconds = defMins * 60;
      }
      const cards = await api.getQuotas(false);
      if (Array.isArray(cards) && cards.length) quotaCards = cards;
      showBalanceStatus();
    } catch {}
    api.onStateUpdated((patch) => {
      if (patch?.clipSkipped) { toast('单条内容超过剪贴库上限，未保存'); return; }
      const {newLink,...updates} = patch || {};
      Object.assign(appState, updates);
      if (newLink) void autoOrganize('link',newLink);
      if (patch?.clips && currentPage === 'settings') void refreshUsage();
      if (patch && 'clips' in patch) updateHomeClipsInPlace();
      else if (!isTypingInHome()) renderHome();
      renderClipsPage();
    });
    api.onQuotasUpdated((cards) => {
      if (Array.isArray(cards) && cards.length) quotaCards = cards;
      showBalanceStatus();
      if (!updateAiBarInPlace() && !isTypingInHome()) renderHome();
    });
    api.onNotificationArrived((item) => {
      if (item) {
        latestByApp.set(item.source, item.title);
        if (!updateAiBarInPlace() && !isTypingInHome()) renderHome();
      }
    });
    api.onPanelHidden?.(afterPanelHidden);
    api.onPanelMetrics((m) => {
      const topbar = document.getElementById('notch-topbar');
      if (!topbar || !m) return;
      const notchW = m.hasNotch ? Math.max(160, Number(m.notchWidth) || 185) : 0;
      topNavigation.metrics(notchW);
      document.documentElement.style.setProperty('--topbar-h', `${Math.max(34, Number(m.menuBarHeight) || 37)}px`);
    });
  }
  topNavigation.load(appState.settings.navigationTabs);
  syncSettingsUI();
  renderHome();
  renderTodos();
  renderClipsPage();

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => schedulePanelResize());
    document.querySelectorAll('.page, #notch-topbar, #edit-drawer').forEach((el) => ro.observe(el));
  }
  schedulePanelResize(true);
  api?.viewReady?.();
}

boot();
