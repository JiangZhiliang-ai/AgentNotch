'use strict';

// 刘海面板共用额度预览、收件箱与任务提醒。
const api = window.islandAPI;
const root = document.getElementById('island');
const shell = root.querySelector('.island-shell');
const alertElement = document.getElementById('island-alert');
const alertIconWrap = alertElement.querySelector('.alert-icon');
const alertAppIcon = document.getElementById('alert-app-icon');
const alertStatusDot = document.getElementById('alert-status-dot');
const alertTitle = document.getElementById('alert-title');
const alertBody = document.getElementById('alert-body');
const alertProject = document.getElementById('alert-project');
const alertProjRow = document.getElementById('alert-proj-row');
const alertDurationTag = document.getElementById('alert-duration-tag');
const alertMinimalRow = document.getElementById('alert-minimal-row');
const alertMinimalName = document.getElementById('alert-minimal-name');
const alertMinimalBadge = document.getElementById('alert-minimal-badge');
const alertSource = document.getElementById('alert-source');
const alertDetail = document.getElementById('alert-detail');
const alertQueue = document.getElementById('alert-queue');
const quotaStrip = document.getElementById('quota-strip');
const quotaEars = document.getElementById('quota-ears');
const msgList = document.getElementById('msg-list');
const quotaClearBtn = document.getElementById('quota-clear-history');
const quotaOpenMain = document.getElementById('quota-open-main');
const notchHitBtn = document.getElementById('island-notch-hit');

const SHRINK_FALLBACK_MS = 420;
const MAX_QUEUE_COUNT = 99;
const SOURCE_SHORT = {
  codex: 'Codex',
  claude: 'Claude',
  'cc-cloud': 'CC Cloud',
  orca: 'Orca',
  gpt: 'GPT',
  chatgpt: 'GPT',
  antigravity: 'AG',
  gemini: 'Gemini',
  cursor: 'Cursor',
  deepseek: 'DeepSeek',
  grok: 'Grok',
  custom: 'AI',
  task: '任务',
  todo: '待办',
  timer: '专注',
};
const SOURCE_NAMES = {
  codex: 'Codex',
  claude: 'Claude',
  'cc-cloud': 'CC Cloud',
  orca: 'Orca',
  gpt: 'GPT',
  chatgpt: 'GPT',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  windsurf: 'Windsurf',
  copilot: 'Copilot',
  aider: 'Aider',
  deepseek: 'DeepSeek',
  grok: 'Grok Bot',
  custom: 'AI',
  task: '任务',
  todo: '待办',
  timer: '专注',
};

let metrics = { mode: 'hidden' };
let shrinkTimer = null;
let shrinkDone = null;
let openRaf1 = 0;
let openRaf2 = 0;
let shellGeneration = 0;
let alertEventId = null;
let alertVisible = false;
let alertHiding = false;
let alertHovering = false;

function px(value) {
  return `${Math.max(0, Number(value) || 0)}px`;
}

function clearTimer(timer) {
  if (timer) clearTimeout(timer);
  return null;
}

function cancelPendingOpen() {
  if (openRaf1) {
    cancelAnimationFrame(openRaf1);
    openRaf1 = 0;
  }
  if (openRaf2) {
    cancelAnimationFrame(openRaf2);
    openRaf2 = 0;
  }
}

function snapShape(apply) {
  root.classList.add('no-anim');
  apply();
  void shell.offsetWidth;
  requestAnimationFrame(() => root.classList.remove('no-anim'));
}

function openShell(kind = 'alert') {
  shellGeneration += 1;
  const gen = shellGeneration;
  shrinkTimer = clearTimer(shrinkTimer);
  shrinkDone = null;
  cancelPendingOpen();
  root.classList.remove('show-alert', 'show-quota');
  root.classList.add(kind === 'quota' ? 'show-quota' : 'show-alert');
  if (kind === 'quota') {
    // 悬停额度条需要首帧立即出字，避免多次快速悬停时只见黑底不见内容
    root.classList.add('is-open');
    return;
  }
  openRaf1 = requestAnimationFrame(() => {
    openRaf1 = 0;
    if (gen !== shellGeneration) return;
    openRaf2 = requestAnimationFrame(() => {
      openRaf2 = 0;
      if (gen !== shellGeneration) return;
      root.classList.add('is-open');
    });
  });
}

function closeShell(done) {
  shellGeneration += 1;
  cancelPendingOpen();
  shrinkTimer = clearTimer(shrinkTimer);
  shrinkDone = () => {
    shrinkTimer = clearTimer(shrinkTimer);
    shrinkDone = null;
    root.classList.remove('show-alert', 'show-quota');
    done();
  };
  if (!root.classList.contains('is-open')) {
    shrinkDone();
    return;
  }
  root.classList.remove('is-open');
  shrinkTimer = setTimeout(() => shrinkDone && shrinkDone(), SHRINK_FALLBACK_MS);
}

shell.addEventListener('transitionend', (event) => {
  if (event.target !== shell || event.propertyName !== 'transform') return;
  if (shrinkDone && !root.classList.contains('is-open')) shrinkDone();
});

function applyLayout(next) {
  const previousMode = metrics.mode;
  metrics = next && typeof next === 'object' ? next : { mode: 'hidden' };
  const style = document.documentElement.style;
  style.setProperty('--center-x', px(metrics.centerX));
  style.setProperty('--core-w', px(metrics.coreWidth));
  style.setProperty('--menubar-h', px(metrics.menuBarHeight));
  const width = Math.max(1, Number(metrics.canvasWidth) || 380);
  const height = Math.max(1, Number(metrics.canvasHeight) || ((Number(metrics.menuBarHeight) || 37) + 64));
  style.setProperty('--canvas-w', px(width));
  const scaleX = Math.min(1, Math.max(0.01, (Number(metrics.coreWidth) || 200) / width));
  const scaleY = Math.min(1, Math.max(0.01, (Number(metrics.menuBarHeight) || 37) / height));
  style.setProperty('--shell-scale-x', scaleX.toFixed(4));
  style.setProperty('--shell-scale-y', scaleY.toFixed(4));
  root.dataset.mode = metrics.mode;

  if (metrics.mode === 'hidden') {
    if (previousMode !== 'hidden') {
      closeShell(() => snapShape(() => root.classList.remove('is-open', 'show-alert', 'show-quota')));
    }
    return;
  }
  if (metrics.mode === 'alert' && previousMode !== 'alert') {
    snapShape(() => root.classList.remove('is-open', 'show-quota'));
  }
  if (metrics.mode === 'quota') {
    shrinkTimer = clearTimer(shrinkTimer);
    shrinkDone = null;
    if (previousMode !== 'quota') {
      snapShape(() => root.classList.remove('is-open', 'show-alert'));
    }
    openShell('quota');
  }
}

const SHORT_NAMES = {
  antigravity: 'AG',
  codex: 'Codex',
  gemini: 'Gemini',
  grok: 'Grok',
  deepseek: 'DS',
};
const FULL_NAMES = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  gemini: 'Gemini',
  grok: 'Grok Bot',
  deepseek: 'DeepSeek',
};

let currentQuotaCards = [];
let currentHistory = [];
let pointerDrag = null;

function reorderCards(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return;
  const list = [...currentQuotaCards];
  const fromIdx = list.findIndex((c) => c.id === sourceId);
  const toIdx = list.findIndex((c) => c.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return;
  [list[fromIdx], list[toIdx]] = [list[toIdx], list[fromIdx]];
  currentQuotaCards = list;
  renderQuotaStrip(list);
  if (api.setPlatformOrder) api.setPlatformOrder(list.map((c) => c.id));
}

function handleQuotaPointerMove(e) {
  if (!pointerDrag) return;
  const dx = e.clientX - pointerDrag.startX;
  const dy = e.clientY - pointerDrag.startY;
  if (!pointerDrag.active && Math.hypot(dx, dy) > 4) {
    pointerDrag.active = true;
    pointerDrag.sourceEl.classList.add('is-dragging');
  }
  if (!pointerDrag.active) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const targetChip = el && el.closest ? el.closest('.qs-chip') : null;
  root.querySelectorAll('.qs-chip.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
  if (targetChip && targetChip.dataset.id && targetChip.dataset.id !== pointerDrag.sourceId) {
    targetChip.classList.add('is-drag-over');
    pointerDrag.targetId = targetChip.dataset.id;
  } else {
    pointerDrag.targetId = null;
  }
}

function handleQuotaPointerUp(event) {
  if (!pointerDrag) return;
  const { active, sourceId, targetId, sourceEl } = pointerDrag;
  pointerDrag = null;
  window.removeEventListener('pointermove', handleQuotaPointerMove);
  window.removeEventListener('pointerup', handleQuotaPointerUp);
  window.removeEventListener('pointercancel', handleQuotaPointerUp);
  if (sourceEl) sourceEl.classList.remove('is-dragging');
  root.querySelectorAll('.qs-chip.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
  if (event.type === 'pointercancel' || !root.classList.contains('show-quota')) return;
  if (active && targetId && targetId !== sourceId) {
    reorderCards(sourceId, targetId);
  } else if (!active && sourceId && api.openPlatformApp && event.target.closest?.('.qs-chip') === sourceEl) {
    api.openPlatformApp(sourceId);
  }
}

function buildQuotaChip(card, isEar) {
  const chip = document.createElement('div');
  chip.className = isEar ? 'qs-chip qs-chip-ear' : 'qs-chip';
  chip.dataset.id = card.id || '';
  chip.title = `${FULL_NAMES[card.id] || card.name || ''} · ${[card.sourceStatus, card.sourceDesc, card.windowHint || card.resetText].filter(Boolean).join(' · ')} · 点击打开，拖拽可任意互换位置`;

  chip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    pointerDrag = {
      sourceId: card.id,
      sourceEl: chip,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      targetId: null,
    };
    window.addEventListener('pointermove', handleQuotaPointerMove);
    window.addEventListener('pointerup', handleQuotaPointerUp);
    window.addEventListener('pointercancel', handleQuotaPointerUp);
  });

  const dot = document.createElement('span');
  dot.className = 'qs-dot';
  dot.style.background = card.color || '#30d978';
  if (card.id === 'deepseek' && card.stale) {
    dot.style.background = 'transparent';
    dot.style.boxShadow = 'inset 0 0 0 1px ' + card.color;
  }

  const name = document.createElement('span');
  name.className = 'qs-name';
  name.textContent = isEar
    ? (SHORT_NAMES[card.id] || card.name || '')
    : (FULL_NAMES[card.id] || card.name || '');

  const val = document.createElement('span');
  val.className = 'qs-val';
  val.textContent = card.valueText || '--';

  chip.append(dot, name, val);
  return chip;
}

function renderQuotaStrip(cards) {
  if (!quotaStrip || !Array.isArray(cards)) return;
  currentQuotaCards = cards.slice(0, 5);
  if (quotaEars) quotaEars.replaceChildren();
  quotaStrip.replaceChildren();

  const earCards = currentQuotaCards.slice(0, 2);
  const stripCards = currentQuotaCards.slice(2);

  if (quotaEars) {
    for (const card of earCards) {
      quotaEars.append(buildQuotaChip(card, true));
    }
  }
  for (const card of stripCards) {
    quotaStrip.append(buildQuotaChip(card, false));
  }
}

function formatRelativeTime(ts) {
  const diff = Math.max(0, Date.now() - (Number(ts) || Date.now()));
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  return `${Math.floor(mins / 60)}小时前`;
}

function dismissInboxRow(row, eventId, direction = 'left') {
  if (!row || row.dataset.dismissing === '1') return;
  row.dataset.dismissing = '1';
  row.classList.add(direction === 'right' ? 'is-dismissing-right' : 'is-dismissing-left');
  setTimeout(() => {
    currentHistory = currentHistory.filter((entry) => entry && entry.eventId !== eventId);
    renderInboxHistory(currentHistory);
    if (api.dismissHistoryItem && eventId) api.dismissHistoryItem(eventId);
  }, 150);
}

function sender(item) {
  const host = SOURCE_NAMES[item.source] || 'AI';
  const engine = SOURCE_NAMES[item.engine];
  return engine && engine !== host ? host + ' · ' + engine : host;
}

function actionLabel(item) {
  if (item.openFailed) return '重试';
  if (item.source === 'timer') return '打开面板';
  if (item.destination === 'thread') return '进入会话';
  if (item.destination === 'bot') return '打开对话';
  return item.source === 'orca' ? '返回 Orca' : '打开应用';
}

function reminderLines(item) {
  const app=SOURCE_NAMES[item.source] || '任务';
  const project=item.project || '';
  const technical=/^(?:[a-z0-9]+[-_]){2,}[a-z0-9_-]+$|^[/~]|^会话 #/i.test(project);
  const heading=item.sessionTitle || (!technical && project) || (item.isBadge ? app : app+' 会话');
  let summary=item.title || item.detail || '任务已完成';
  if (item.isBadge) summary=item.detail || summary;
  if (item.openFailed) summary='无法打开应用，请检查是否已安装';
  else if (item.destination==='fallback') summary='未能定位，点击打开应用';
  return [heading,summary];
}

function renderInboxHistory(history) {
  if (!msgList) return;
  currentHistory = Array.isArray(history) ? history.slice(0, 20) : [];
  msgList.replaceChildren();
  msgList.hidden = currentHistory.length === 0;
  if (!currentHistory.length) {
    return;
  }
  for (const item of currentHistory) {
    const row = document.createElement('div');
    row.className = 'msg-item';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;

    let swipe = null;
    let ignoreClick = false;
    row.addEventListener('click', event => {
      if (event.target.closest('.msg-del') || (ignoreClick && event.detail)) return;
      if (item.eventId) void api.activateHistoryItem(item.eventId);
    });
    let wheelAccum = 0;
    let wheelTimer = null;

    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target && e.target.closest && e.target.closest('.msg-del'))) return;
      ignoreClick = false;
      swipe = { startX: e.clientX, startY: e.clientY, dx: 0, horizontal: false };
      const onMove = (ev) => {
        if (!swipe) return;
        const dx = ev.clientX - swipe.startX;
        const dy = ev.clientY - swipe.startY;
        if (!swipe.horizontal && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          swipe.horizontal = true;
          row.classList.add('is-swiping');
        }
        if (swipe.horizontal) {
          swipe.dx = dx;
          row.style.transform = `translateX(${dx}px)`;
          row.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / 140));
        }
      };
      const onUp = (up) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (!swipe) return;
        const { horizontal, dx, startY } = swipe;
        swipe = null;
        row.classList.remove('is-swiping');
        ignoreClick = horizontal || up.type === 'pointercancel' || Math.abs(up.clientY - startY) >= 8;
        if (up.type !== 'pointercancel' && horizontal && Math.abs(dx) >= 56) {
          dismissInboxRow(row, item.eventId, dx > 0 ? 'right' : 'left');
          return;
        }
        row.style.transform = '';
        row.style.opacity = '';
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    // 支持触控板双指左右轻扫移除单条消息
    row.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 3) return;
      wheelAccum += e.deltaX;
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => { wheelAccum = 0; }, 180);
      if (Math.abs(wheelAccum) >= 48) {
        const dir = wheelAccum > 0 ? 'left' : 'right';
        wheelAccum = 0;
        dismissInboxRow(row, item.eventId, dir);
      }
    }, { passive: true });

    const srcKey = String(item.source || 'task').toLowerCase();
    let leadEl;
    if (typeof item.iconUrl === 'string' && item.iconUrl.startsWith('data:image/')) {
      leadEl = document.createElement('img');
      leadEl.className = 'msg-app-icon';
      leadEl.src = item.iconUrl;
      leadEl.alt = '';
    } else {
      leadEl = document.createElement('span');
      leadEl.className = 'msg-badge';
      leadEl.dataset.source = srcKey;
      leadEl.textContent = SOURCE_NAMES[srcKey] || srcKey.toUpperCase();
    }

    const body = document.createElement('div');
    body.className = 'msg-body';
    const title = document.createElement('div');
    title.className = 'msg-title';
    const [heading,summary] = reminderLines(item);
    title.textContent = heading;
    const sub = document.createElement('div');
    sub.className = 'msg-sub';
    sub.textContent = summary;
    row.title = (item.source === 'orca' ? sender(item)+'\n' : '') + heading + '\n' + summary;
    row.setAttribute('aria-label',[sender(item),heading,summary,actionLabel(item)].join('，'));
    row.addEventListener('keydown', event => {
      if (event.target === row && ['Enter',' '].includes(event.key)) {
        event.preventDefault();
        void api.activateHistoryItem(item.eventId);
      }
    });
    body.append(title, sub);

    const right = document.createElement('div');
    right.className = 'msg-right';
    const time = document.createElement('span');
    time.textContent = formatRelativeTime(item.completedAt);
    const go = document.createElement('span');
    go.className = 'msg-go';
    go.textContent = actionLabel(item) + ' ↗';
    right.append(time, go);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'msg-del';
    delBtn.title = '移除此消息';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissInboxRow(row, item.eventId, 'left');
    });

    row.append(leadEl, body, right, delBtn);
    msgList.append(row);
  }
}

function renderQuotaCards(payload) {
  const cards = Array.isArray(payload) ? payload : (payload && payload.cards) || [];
  const history = payload && Array.isArray(payload.history) ? payload.history : currentHistory;
  renderQuotaStrip(cards);
  renderInboxHistory(history);
}

function label(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return (typeof value === 'string' && value.trim()) || fallback;
}

function setQueueCount(message) {
  const n = Math.trunc(Number(message?.pendingCount ?? message?.count ?? message));
  const pending = Number.isFinite(n) ? Math.min(MAX_QUEUE_COUNT, Math.max(0,n)) : 0;
  alertQueue.hidden = !pending;
  alertQueue.textContent = '+' + pending;
}

function reportAlertHover(inside) {
  if (inside !== alertHovering) {
    alertHovering = inside;
    api.taskNotificationHover(inside);
  }
}

function showAlert(payload) {
  const data = typeof payload === 'object' && payload ? payload : {};
  const sourceKey = label(data.source,'task').toLowerCase();
  const statusKey = label(data.status,'success').toLowerCase();
  const [heading,summary] = reminderLines(data);

  alertEventId = data.eventId ?? null;
  alertVisible = true;
  alertHiding = false;
  cancelPendingOpen();
  shrinkTimer = clearTimer(shrinkTimer);
  shrinkDone = null;

  const statusLabel = statusKey === 'error'
    ? '异常'
    : statusKey === 'warning'
      ? '待确认'
      : data.isReply ? '新回复' : statusKey === 'info' ? '消息' : '已完成';

  if (alertAppIcon && alertIconWrap && alertStatusDot) {
    if (typeof data.iconUrl === 'string' && data.iconUrl.startsWith('data:image/')) {
      alertAppIcon.src = data.iconUrl;
      alertAppIcon.hidden = false;
      alertIconWrap.classList.add('has-app-icon');
      alertStatusDot.hidden = false;
      alertStatusDot.textContent = '';
    } else {
      alertAppIcon.hidden = true;
      alertIconWrap.classList.remove('has-app-icon');
      alertStatusDot.hidden = true;
    }
  }

  const sourceLabel = SOURCE_NAMES[sourceKey] || sourceKey.toUpperCase();
  const earShortLabel = SOURCE_SHORT[sourceKey] || sourceLabel;

  const isMinimal = data.isMinimal === true || Boolean(data.badgeCount);
  alertElement.title = [sourceKey === 'orca' ? sender(data) : '',heading,actionLabel(data)].filter(Boolean).join(' · ');
  alertElement.setAttribute('aria-label', [sender(data), isMinimal ? '新增未读' : statusLabel, heading, summary, actionLabel(data)].join('，'));

  alertElement.classList.toggle('is-minimal', isMinimal);
  alertSource.textContent = earShortLabel;

  if (isMinimal) {
    if (alertMinimalRow) alertMinimalRow.hidden = false;
    if (alertProjRow) alertProjRow.hidden = true;
    alertTitle.hidden = true;
    if (alertMinimalName) alertMinimalName.textContent = sourceLabel;
    if (alertMinimalBadge) {
      const badgeNum = data.badgeCount ? `新增 ${data.badgeCount} 条未读` : label(data.detail, '有未读消息');
      alertMinimalBadge.textContent = badgeNum;
    }
    alertDetail.textContent = '刚刚';
  } else {
    if (alertMinimalRow) alertMinimalRow.hidden = true;
    if (alertProjRow) alertProjRow.hidden = false;
    alertTitle.hidden = false;
    if (alertProject) alertProject.textContent = heading;
    if (alertDurationTag) {
      alertDurationTag.textContent = actionLabel(data) + ' ↗';
      alertDurationTag.hidden = false;
    }
    alertTitle.textContent = summary;
    alertDetail.textContent = sourceKey === 'todo' ? '待处理' : statusLabel;
  }

  alertElement.dataset.source = sourceKey;
  alertElement.dataset.status = statusKey;
  alertElement.tabIndex = 0;
  setQueueCount(data.pendingCount);
  openShell();
  requestAnimationFrame(() => {
    if (alertBody && api.resizeAlertHeight) {
      const measured = Math.ceil(alertBody.getBoundingClientRect().height) + 4;
      if (measured >= 28) api.resizeAlertHeight(measured);
    }
  });
}

function hideAlert(eventId) {
  if (!alertVisible || alertHiding) return;
  if (eventId != null && eventId !== alertEventId) return;
  alertHiding = true;
  reportAlertHover(false);
  closeShell(() => {
    alertVisible = false;
    alertHiding = false;
    alertElement.tabIndex = -1;
    api.taskNotificationDismissed(alertEventId);
  });
}

alertElement.addEventListener('pointerenter', () => reportAlertHover(true));
alertElement.addEventListener('pointerleave', () => reportAlertHover(false));
alertElement.addEventListener('click', async () => {
  if (!alertVisible || alertHiding) return;
  const id = alertEventId;
  try {
    const ok = await api.activateTaskNotification(id);
    if (!ok && alertEventId === id) {
      alertDetail.textContent = '未打开';
      if (alertDurationTag && !alertDurationTag.hidden) {
        alertDurationTag.textContent = '打开应用 ↗';
        alertElement.title = '未能定位，点击打开应用';
      }
    }
  } catch { if (alertEventId === id) alertDetail.textContent = '未打开'; }
});
alertElement.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  hideAlert(alertEventId);
});

window.addEventListener('blur', () => reportAlertHover(false));
if (quotaClearBtn) {
  quotaClearBtn.addEventListener('click', () => api.clearHistory && api.clearHistory());
}
if (quotaOpenMain) {
  quotaOpenMain.addEventListener('click', () => api.openMainPanel && api.openMainPanel());
}
if (notchHitBtn) {
  notchHitBtn.addEventListener('click', () => api.openMainPanel && api.openMainPanel());
}
api.onLayout(applyLayout);
if (api.onQuota) api.onQuota(renderQuotaCards);
api.onTaskNotification(showAlert);
api.onTaskNotificationQueue(setQueueCount);
api.onTaskNotificationHide(hideAlert);
api.viewReady();
