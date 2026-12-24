'use strict';

const { createClipboard } = require('./clipboard');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const {
  app,
  BrowserWindow,
  clipboard, ClipboardItem,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
} = require('electron');

const { createGeminiMonitor, geminiFailure } = require('./gemini-usage');
const { createStore } = require('./store');
const { createNotchGeometry } = require('./notch-geometry');
const {
  lookupCodexThreadTitle,
  createAgentUsageMonitor,
  buildUnifiedQuotaCards,
  refreshDirectQuotasAsync,
  readGeminiCli,
} = require('./agent-usage');

const APP_NAME = 'AgentNotch';
const HOST = '127.0.0.1';
const PORT = Number(process.env.AGENTNOTCH_PORT) || 43821;
const ISLAND_ALERT_WIDTH = 376;
const ISLAND_QUOTA_WIDTH = 404;
const MAIN_PANEL_MAX_WIDTH = 1060;
const MAIN_PANEL_MAX_HEIGHT = 650;
const { inspectBindings, migrateBindings } = require('./bindings');
const HOOK_FILES = [
  path.join(os.homedir(), '.claude', 'settings.json'),
  path.join(os.homedir(), '.codex', 'config.toml'),
  path.join(os.homedir(), '.codex', 'hooks.json'),
];

const { createNormalizer, badgeDelta, mergeResult, names: PLATFORM_NAMES } = require('./notifications');
const { createGrokReader } = require('./grok-replies');
const policy = require('../shared/notification-policy');
const popupGate = policy.createGate();
const normalizeNotification = createNormalizer();
const grokReader = createGrokReader();
const { createCCReader } = require('./cc-cloud');
const { createOrcaReader } = require('./orca-replies');
let orcaReader;
let ccReader, ccMode = 'off', ccBusy = false;
let grokMode = 'badge';
let grokPending = null;
const bundleIds = {
  codex: 'com.openai.codex', gpt: 'com.openai.chat', orca: 'com.stablyai.orca',
  claude: 'com.anthropic.claudefordesktop', 'cc-cloud': 'io.github.ccbridge.cloud',
  gemini: 'com.google.GeminiMacOS', grok: 'com.anysphere.sand', antigravity: 'com.google.antigravity',
  deepseek: 'com.deepseek.dsh', cursor: 'com.todesktop.230313mzl4w4u92',
};

const DOCK_BADGE_WATCH_APPS = [
  { bundleId: 'com.anysphere.sand', source: 'grok', labelName: 'Grok Bot' },
  { bundleId: 'com.google.GeminiMacOS', source: 'gemini', labelName: 'Gemini' },
];

let store = null;
let noteImages;
ipcMain.handle('wb:note-image', (event,op,arg) => {
  if (!trustedPanel(event)) return null;
  if (op === 'stage') return noteImages.stage(arg);
  if (op === 'discard' && Array.isArray(arg)) return noteImages.discard(arg);
  if (op === 'thumb' || op === 'full') return noteImages.read(arg,op === 'full');
  return null;
});
let mainWindow = null;
let islandWindow = null;
let tray = null;
const { watchView } = require('./view-health');
let mainReady = false;
let islandReady = false;
let mainAck, islandAck;
let showWhenReady = false;
let servicesStarted = false;
let startupFallback;
ipcMain.on('view:ready', event => {
  mainAck?.(event);
  islandAck?.(event);
});
let islandMode = 'hidden';
let islandHideTimer = null;
let alertTimer = null;
let quotaRefreshTimer = null;
let stopClipWatch;
let hoverWatchTimer = null;
let dockBadgeTimer = null;
let quotaLeaveSince = 0;
let quotaPreviewUntil = 0;
const hoverIntent = require('./hover-intent').createHoverIntent();
let clipService;
let notifyServer = null;
let agentUsageMonitor = null;
let hoverPaused = false;
let isQuitting = false;
let activeAlert = null;
let alertQueue = [];
let alertHistory = [];
let latestLocalUsage = null;
let nativeGeminiExternal = null;
let geminiLoginWin = null;
let lastPanelHeight = 520;

const lastDockBadgeByBundle = new Map();
const iconCache = new Map();

app.setName(APP_NAME);

function logMainError(tag, err) {
  try {
    const msg = `[${new Date().toISOString()}] ${tag}: ${err && err.stack ? err.stack : String(err)}\n`;
    fs.appendFileSync('/tmp/agentnotch-main.log', msg, 'utf8');
  } catch {}
}

process.on('uncaughtException', (err) => logMainError('uncaughtException', err));
process.on('unhandledRejection', (err) => logMainError('unhandledRejection', err));

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createMainWindow(true);
  });
}

const notchGeometry = createNotchGeometry({
  platform: process.platform,
  fallbackWidth: 0,
  onChange: () => {
    sendPanelMetrics();
    if (islandMode !== 'hidden') syncIslandBounds(islandMode);
  },
});

function resolvePlatformAppPath(key) {
  if (!Object.hasOwn(PLATFORM_NAMES, key)) return '';
  const names = key === 'codex' ? ['Codex','ChatGPT'] : [PLATFORM_NAMES[key]];
  for (const root of ['/Applications', path.join(os.homedir(), 'Applications')]) {
    for (const name of names) {
      const candidate = path.join(root, name + '.app');
      if (!fs.existsSync(candidate)) continue;
      if (!bundleIds[key]) return candidate;
      try {
        const id = execFileSync('/usr/bin/plutil', ['-extract','CFBundleIdentifier','raw',
          path.join(candidate, 'Contents/Info.plist')], { encoding: 'utf8', timeout: 500 }).trim();
        if (id === bundleIds[key]) return candidate;
      } catch {}
    }
  }
  return '';
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const ICNS_PREF = ['ic07', 'ic12', 'ic08', 'ic11', 'ic13', 'ic09', 'ic14', 'ic05', 'ic04'];

function extractPngFromIcns(buf) {
  if (!buf || buf.length < 8 || buf.toString('ascii', 0, 4) !== 'icns') return null;
  const candidates = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const type = buf.toString('ascii', off, off + 4);
    const len = buf.readUInt32BE(off + 4);
    if (len < 8 || off + len > buf.length) break;
    const data = buf.subarray(off + 8, off + len);
    if (data.length > 8 && data.subarray(0, 4).equals(PNG_SIG)) {
      candidates.push({ type, data });
    }
    off += len;
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const ia = ICNS_PREF.indexOf(a.type);
    const ib = ICNS_PREF.indexOf(b.type);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return candidates[0].data;
}

async function readEmbeddedAppIcon(appPath) {
  try {
    const resDir = path.join(appPath, 'Contents', 'Resources');
    const icon = await new Promise(resolve =>
      execFile('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', path.join(appPath,'Contents/Info.plist')],
        { timeout: 1000 }, (err,out) => resolve(err ? '' : out.trim())));
    if (!icon || path.basename(icon) !== icon) return '';
    const file = path.join(resDir, /\.icns$/i.test(icon) ? icon : icon + '.icns');
    const png = extractPngFromIcns(await fs.promises.readFile(file));
    if (png) return 'data:image/png;base64,' + png.toString('base64');
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) return image.resize({ width: 64 }).toDataURL();
  } catch {}
  return '';
}

async function getPlatformIconUrl(source) {
  const key = String(source || '').toLowerCase();
  if (iconCache.has(key)) return iconCache.get(key);
  const appPath = resolvePlatformAppPath(key);
  if (!appPath) return '';
  const url = await readEmbeddedAppIcon(appPath);
  if (url) iconCache.set(key, url);
  return url;
}

async function openPlatformAppById(platformId, notification = false) {
  const key = String(platformId || '').toLowerCase();
  if (process.platform !== 'darwin' || !Object.hasOwn(PLATFORM_NAMES, key)) return false;
  const appPath = resolvePlatformAppPath(key);
  const args = appPath ? [appPath] : bundleIds[key] ? ['-b',bundleIds[key]] : ['-a',PLATFORM_NAMES[key]];
  const opened = await new Promise(resolve =>
    execFile('/usr/bin/open', args, { timeout: 4000 }, err => resolve(!err)));
  if (opened || notification) return opened;
  if (key !== 'gemini' && key !== 'deepseek') return false;
  try {
    await shell.openExternal(key === 'gemini' ? 'https://gemini.google.com' : 'https://chat.deepseek.com');
    return true;
  } catch { return false; }
}

const {createSessionTargets} = require('./session-targets');
const sessionTargets = createSessionTargets({
  threadTitle: id => lookupCodexThreadTitle(os.homedir(), id),
  openApp: source => openPlatformAppById(source, true),
  openUrl: (source, url) => {
    if (process.platform !== 'darwin' || !bundleIds[source]) return false;
    // Explicitly target the verified app, including ChatGPT.app with the Codex bundle ID.
    const appPath = resolvePlatformAppPath(source);
    const target = appPath ? ['-a', appPath] : ['-b', bundleIds[source]];
    return new Promise(resolve =>
      execFile('/usr/bin/open', [...target, url], {timeout:4000}, err => resolve(!err)));
  },
});

function getQuotaBodyHeight() {
  const count = Math.min(3, alertHistory.length);
  if (count === 1) return 132;
  if (count === 2) return 180;
  if (count >= 3) return 228;
  return 76;
}

function getNotchMetrics(mode = 'hidden', alertExtraHeight = 64) {
  const display = screen.getPrimaryDisplay();
  const bounds = display.bounds;
  const workArea = display.workArea;
  const menuBarHeight = Math.max(32, workArea.y - bounds.y || 37);
  const hasNotch = notchGeometry.hasNotch(display);
  const coreWidth = hasNotch ? notchGeometry.coreWidth(display) : 185;
  const isQuota = mode === 'quota';
  const width = isQuota ? ISLAND_QUOTA_WIDTH : ISLAND_ALERT_WIDTH;
  const bodyHeight = isQuota
    ? getQuotaBodyHeight()
    : Math.max(38, Math.min(180, alertExtraHeight));
  const height = menuBarHeight + bodyHeight;
  const x = Math.round(bounds.x + (bounds.width - width) / 2);
  const y = bounds.y;
  return {
    mode,
    width,
    height,
    x,
    y,
    centerX: Math.round(width / 2),
    coreWidth,
    menuBarHeight,
    canvasWidth: Math.round(width),
    canvasHeight: Math.round(height),
    hasNotch,
  };
}

function getMainPanelBounds(desiredHeight) {
  const display = screen.getPrimaryDisplay();
  const b = display.bounds;
  const wa = display.workArea;
  const width = Math.min(MAIN_PANEL_MAX_WIDTH, b.width - 80);
  const maxHeight = Math.round(wa.height * 0.82);
  const targetH = Number.isFinite(desiredHeight) && desiredHeight > 0 ? Math.round(desiredHeight) : lastPanelHeight;
  const height = Math.max(220, Math.min(maxHeight, targetH));
  lastPanelHeight = height;
  const x = Math.round(b.x + (b.width - width) / 2);
  const y = b.y;
  return { x, y, width, height };
}

function sendPanelMetrics() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const hasNotch = notchGeometry.hasNotch(display);
  const notchWidth = hasNotch ? notchGeometry.coreWidth(display) : 0;
  const menuBarHeight = Math.max(32, display.workArea.y - display.bounds.y || 37);
  mainWindow.webContents.send('wb:panel:metrics', {
    hasNotch,
    notchWidth,
    menuBarHeight,
  });
}

function applyContentProtection(enabled) {
  const flag = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setContentProtection(flag);
  if (islandWindow && !islandWindow.isDestroyed()) islandWindow.setContentProtection(flag);
}

function presentWorkbench() {
  if (!showWhenReady || !mainReady || isQuitting) return;
  showWhenReady = false;
  hideIsland(0);
  mainWindow.setBounds(getMainPanelBounds());
  sendPanelMetrics();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(shouldShow = false, attempt = 0) {
  if (isQuitting) return;
  if (shouldShow) showWhenReady = true;
  if (!store) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    presentWorkbench();
    return;
  }
  const initial = getMainPanelBounds();
  mainWindow = new BrowserWindow({
    ...initial,
    title: APP_NAME,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    acceptFirstMouse: true,
    hiddenInMissionControl: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    roundedCorners: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  const win = mainWindow;
  mainAck = watchView(win, path.join(__dirname, '../renderer/index.html'), {
    ready() {
      mainReady = true;
      attempt = 0;
      sendPanelMetrics();
      presentWorkbench();
      if (servicesStarted) win.webContents.send('wb:services-ready');
      else startServices();
    },
    failed(reason) {
      logMainError('workbench', reason);
      showWhenReady ||= win.isVisible();
      win.destroy();
      if (attempt < 2) setTimeout(() => createMainWindow(false, attempt + 1), 350);
    },
  });
  applyContentProtection(store.getState().settings.contentProtection);
  // macOS may briefly drop key-window focus while activating a new panel.
  // A real switch away still dismisses it. Explicit close stays immediate.
  let blurTimer;
  win.on('focus', () => clearTimeout(blurTimer));
  win.on('blur', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (mainWindow === win && !win.isDestroyed() && !win.isFocused()) hideWorkbench();
    }, 180);
  });
  win.once('closed', () => clearTimeout(blurTimer));
  mainWindow.webContents.on('render-process-gone', stopTranscription);
  mainWindow.webContents.on('did-start-loading', stopTranscription);
  mainWindow.on('closed', () => {
    stopTranscription();
    recorderBusy = false;
    mainWindow = null;
    mainReady = false;
    mainAck = null;
  });
}

function hideWorkbench() {
  if (!mainWindow?.isVisible()) return;
  hoverIntent.dismiss(screen.getCursorScreenPoint(), screen.getPrimaryDisplay());
  mainWindow.hide();
  mainWindow.webContents.send('wb:panel:hidden');
}

function toggleMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    hideWorkbench();
  } else {
    createMainWindow(true);
  }
}

function createIslandWindow(attempt = 0) {
  if (isQuitting || islandWindow) return;
  const m = getNotchMetrics('hidden');
  islandWindow = new BrowserWindow({
    x: m.x,
    y: m.y,
    width: m.width,
    height: m.height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    hiddenInMissionControl: true,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    roundedCorners: false,
    focusable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload-island.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  islandWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  const win = islandWindow;
  islandAck = watchView(win, path.join(__dirname, '../renderer/island.html'), {
    ready() {
      islandReady = true;
      attempt = 0;
      void showNextAlert();
      win.webContents.send('island:layout', getNotchMetrics(islandMode));
      void broadcastQuotas();
      startServices();
    },
    failed(reason) {
      logMainError('island', reason);
      win.destroy();
    },
  });
  applyContentProtection(store.getState().settings.contentProtection);
  win.on('closed', () => {
    islandWindow = null;
    islandReady = false;
    islandAck = null;
    clearTimeout(alertTimer);
    hoverPaused = false;
    if (activeAlert) {
      popupGate.reset(activeAlert.source);
      alertQueue.unshift(activeAlert);
    }
    activeAlert = null;
    hideIsland();
    if (!isQuitting && attempt < 2) setTimeout(() => createIslandWindow(attempt + 1), 350);
  });
}

function createTray() {
  try {
    // Crisp 18x18 template icon for macOS menu bar
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18"><rect x="2" y="3" width="14" height="12" rx="4" fill="none" stroke="black" stroke-width="1.6"/><rect x="6" y="3" width="6" height="3.2" rx="1.4" fill="black"/><circle cx="6.2" cy="10.2" r="1.4" fill="black"/><rect x="9" y="9.1" width="4.2" height="2.2" rx="1.1" fill="black"/></svg>`;
    const img = nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
    img.setTemplateImage(true);
    tray = new Tray(img);
    tray.setToolTip('AgentNotch · AI 工作台');
    const menu = Menu.buildFromTemplate([
      { label: '打开主面板 (⌘⇧Space)', click: () => createMainWindow(true) },
      { label: '预览刘海悬停页', click: () => showQuotaIsland(4000) },
      { type: 'separator' },
      { label: '退出 AgentNotch', click: () => app.quit() },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => toggleMainWindow());
  } catch (err) {
    logMainError('createTray', err);
  }
}

function syncIslandBounds(mode, extraHeight) {
  if (!islandWindow || islandWindow.isDestroyed()) return;
  const m = getNotchMetrics(mode, extraHeight);
  islandWindow.setBounds({ x: m.x, y: m.y, width: m.width, height: m.height });
  if (islandReady) islandWindow.webContents.send('island:layout', m);
}

function hideIsland(delayMs = 0) {
  if (islandHideTimer) clearTimeout(islandHideTimer);
  islandMode = 'hidden';
  quotaPreviewUntil = 0;
  quotaLeaveSince = 0;
  if (islandWindow && !islandWindow.isDestroyed() && islandReady) {
    islandWindow.webContents.send('island:layout', getNotchMetrics('hidden'));
  }
  const doHide = () => {
    if (islandMode === 'hidden' && islandWindow && !islandWindow.isDestroyed()) {
      islandWindow.hide();
    }
  };
  if (delayMs > 0) {
    islandHideTimer = setTimeout(doHide, delayMs);
  } else {
    doHide();
  }
}

async function inboxHistory() {
  const rows = alertHistory;
  const history = await Promise.all(rows.map(async item =>
    ({ ...item, iconUrl: item.iconUrl || await getPlatformIconUrl(item.source) })));
  // An icon may finish loading after a replacement, dismissal or privacy change.
  return rows === alertHistory ? history : inboxHistory();
}

let geminiMonitor;
let geminiInFlight;
let geminiLastAttempt = 0;

function getGeminiMonitor() {
  return geminiMonitor ||= createGeminiMonitor(session.defaultSession,
    session.fromPartition('persist:gemini-auth'), readGeminiCli);
}

async function fetchNativeGeminiQuota(force = false, login = false) {
  if (geminiInFlight) {
    if (!login) return geminiInFlight;
    await geminiInFlight;
  }
  if (!force && Date.now() - geminiLastAttempt < 30000) return;
  geminiLastAttempt = Date.now();
  geminiInFlight = (async () => {
    const monitor = getGeminiMonitor();
    try {
      const data = await monitor.fetch(login);
      nativeGeminiExternal = { ...data, updatedAt: Date.now() };
      return data;
    } catch (err) {
      nativeGeminiExternal = geminiFailure(nativeGeminiExternal, err, Date.now(), login);
      logMainError('nativeGeminiQuota', nativeGeminiExternal.code);
      return null;
    } finally {
      // Never log raw API bodies, cookies or account identifiers.
      const info = { ...nativeGeminiExternal, resolvedRoute: monitor.route.active };
      try {
        fs.writeFileSync(path.join(app.getPath('userData'), 'gemini-quota.json'),
          JSON.stringify(info), { mode: 0o600 });
      } catch { logMainError('geminiQuota', 'cache_write_failed'); }
      await broadcastQuotas();
    }
  })().finally(() => { geminiInFlight = null; });
  return geminiInFlight;
}

async function openGeminiLoginWindow() {
  if (geminiLoginWin && !geminiLoginWin.isDestroyed()) {
    geminiLoginWin.show();
    geminiLoginWin.focus();
    return true;
  }
  await getGeminiMonitor().route.prepare();
  geminiLoginWin = new BrowserWindow({
    width: 500,
    height: 680,
    title: '登录 Gemini 账号（同步独立额度）',
    backgroundColor: '#0f1117',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: {
      partition: 'persist:gemini-auth',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  geminiLoginWin.loadURL('https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fgemini.google.com%2Fusage');
  geminiLoginWin.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (code === -3) return;
    logMainError('geminiLoginLoad', String(code));
    const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0f1117;color:#e2e8f0;font-family:-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;text-align:center;">
      <div style="font-size:15px;font-weight:700;margin-bottom:8px;">Gemini 登录页加载失败</div>
      <div style="font-size:12px;color:#94a3b8;line-height:1.6;margin-bottom:16px;">请检查网络连接后重试（错误码 ${Number(code)}）。</div>
      <a href="https://gemini.google.com/usage" style="padding:8px 18px;border-radius:8px;background:#3b82f6;color:#fff;text-decoration:none;font-size:12.5px;font-weight:600;">重试连接 Gemini</a>
    </body>`;
    if (geminiLoginWin && !geminiLoginWin.isDestroyed()) {
      geminiLoginWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    }
  });
  const trySync = async () => {
    const res = await fetchNativeGeminiQuota(true, true);
    if (res) {
      await broadcastQuotas();
      if (geminiLoginWin && !geminiLoginWin.isDestroyed()) geminiLoginWin.close();
      enqueueNotification({ project: 'Gemini 独立额度', title: `已登录并同步：剩余 ${res.percentLeft}%（${res.subText}）`, status: 'success' }, 'gemini');
    }
  };
  geminiLoginWin.webContents.on('did-finish-load', () => {
    const url = geminiLoginWin && !geminiLoginWin.isDestroyed() ? geminiLoginWin.webContents.getURL() : '';
    if (url.startsWith('https://gemini.google.com/')) void trySync();
  });
  geminiLoginWin.on('closed', () => { geminiLoginWin = null; });
  return true;
}

function getOrderedQuotaCards() {
  const order = store ? store.getState().platformOrder : null;
  return buildUnifiedQuotaCards({
    localUsage: latestLocalUsage,
    externalUsage: { gemini: nativeGeminiExternal, deepseek: deepseekBalance?.card() },
    order: Array.isArray(order) && order.length ? order : null,
    home: os.homedir(),
  });
}

async function broadcastQuotas() {
  const cards = getOrderedQuotaCards();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wb:quotas:updated', cards);
  }
  if (islandWindow && !islandWindow.isDestroyed() && islandReady) {
    const history = await inboxHistory();
    islandWindow.webContents.send('island:quota', { cards, history });
    if (islandMode === 'quota') syncIslandBounds('quota');
  }
}

async function refreshQuotas(force = false, scheduled = false) {
  try {
    await Promise.all([
      refreshDirectQuotasAsync(os.homedir(), { force: Boolean(force), onChange: () => void broadcastQuotas() }),
      fetchNativeGeminiQuota(force),
      (force || scheduled) && deepseekBalance?.card() && deepseekBalance.refresh(force).then(broadcastQuotas),
    ]);
  } catch (err) {
    logMainError('refreshQuotas', err);
  }
  await broadcastQuotas();
}

async function showQuotaIsland(previewMs = 0) {
  if (!islandWindow) {
    hoverIntent.dismiss(screen.getCursorScreenPoint(), screen.getPrimaryDisplay());
    createIslandWindow();
  }
  if (!islandReady || activeAlert) return;
  if (islandHideTimer) clearTimeout(islandHideTimer);
  islandMode = 'quota';
  quotaLeaveSince = 0;
  if (previewMs > 0) quotaPreviewUntil = Date.now() + previewMs;
  const cards = getOrderedQuotaCards();
  const history = await inboxHistory();
  if (activeAlert || islandMode !== 'quota') return;
  syncIslandBounds('quota');
  islandWindow.showInactive();
  if (islandReady) {
    islandWindow.webContents.send('island:quota', { cards, history });
    islandWindow.webContents.send('island:layout', getNotchMetrics('quota'));
  }
  if (servicesStarted && store.getState().settings.autoRefreshQuota) refreshQuotas(false);
}

function startIslandHoverWatcher() {
  if (hoverWatchTimer) clearInterval(hoverWatchTimer);
  hoverWatchTimer = setInterval(() => {
    if (isQuitting) return;
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    if (islandMode === 'hidden' && !activeAlert) {
      if (hoverIntent.poll(pt, screen.getPrimaryDisplay(), Date.now())) showQuotaIsland();
      return;
    }

    if (islandMode === 'quota') {
      if (Date.now() < quotaPreviewUntil) return;
      const winBounds = islandWindow.getBounds();
      const margin = 18;
      const inside =
        pt.x >= winBounds.x - margin
        && pt.x <= winBounds.x + winBounds.width + margin
        && pt.y >= winBounds.y
        && pt.y <= winBounds.y + winBounds.height + margin;
      if (inside) {
        quotaLeaveSince = 0;
      } else {
        if (!quotaLeaveSince) quotaLeaveSince = Date.now();
        else if (Date.now() - quotaLeaveSince >= 260) {
          hideIsland(340);
        }
      }
      return;
    }

    if (islandMode === 'alert' && hoverPaused) {
      const winBounds = islandWindow.getBounds();
      const inside =
        pt.x >= winBounds.x - 10
        && pt.x <= winBounds.x + winBounds.width + 10
        && pt.y >= winBounds.y
        && pt.y <= winBounds.y + winBounds.height + 10;
      if (!inside) hoverPaused = false;
    }
  }, 110);
}

function clearPreviews(source, all = false) {
  if (source === 'grok') grokPending = null;
  alertHistory = alertHistory.filter(h => h.source !== source || (!all && !h.isReply));
  alertQueue = alertQueue.filter(h => h.source !== source || (!all && !h.isReply));
  if (activeAlert?.source === source && (all || activeAlert.isReply)) {
    clearTimeout(alertTimer);
    hoverPaused = false;
    finishActiveAlert();
  }
  void broadcastQuotas();
}

function setCCMode(mode) {
  if (mode === ccMode) return;
  ccMode = mode;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wb:cc:mode', mode);
}

function configureCC() {
  const s = store.getState().settings;
  ccReader = s.ccCloudNotifyEnabled && s.ccCloudReplyPreview === true
    ? createCCReader(undefined, s.ccCloudQuestionPreview === true) : null;
  setCCMode(ccReader ? 'waiting' : 'off');
  void pollCC();
}

async function pollCC() {
  if (!ccReader || ccBusy || isQuitting) return;
  const reader = ccReader;
  ccBusy = true;
  try {
    const result = await reader.poll();
    if (reader !== ccReader || isQuitting) return;
    setCCMode(result.mode);
    if (result.changed) clearPreviews('cc-cloud');
    for (const item of result.items) enqueueNotification(item, 'cc-cloud');
  } finally { ccBusy = false; }
}

function configureOrca() {
  const s = store.getState().settings;
  orcaReader = s.orcaNotifyEnabled && s.orcaGooglePreview === true ? createOrcaReader() : null;
}
async function pollOrca() {
  const reader = orcaReader;
  if (!reader) return;
  const items = await reader.poll();
  if (isQuitting || reader !== orcaReader) return;
  for (const item of items) enqueueNotification(item, 'orca');
}

function startDockBadgeWatcher() {
  if (process.platform !== 'darwin') return;
  let busy = false;
  async function poll() {
    if (busy || isQuitting) return;
    busy = true;
    try {
      void pollCC();
      void pollOrca();
      const enabled = store.getState().settings.grokReplyPreview === true;
      const result = enabled ? await grokReader.poll() : null;
      if (enabled !== (store.getState().settings.grokReplyPreview === true)) return;
      grokMode = !enabled ? 'badge' : result.available ? 'local' : 'fallback';
      if (result?.changed) clearPreviews('grok');
      if (result?.replying) grokPending = null;
      for (const item of result?.items || []) enqueueNotification(item, 'grok', item.isCurrentBot);
      await Promise.all(DOCK_BADGE_WATCH_APPS.map(async target => {
        const stdout = await new Promise(resolve =>
          execFile('/usr/bin/lsappinfo', ['info','-only','StatusLabel',target.bundleId],
            { timeout: 1200 }, (err, out) => resolve(err ? '' : out)));
        const { count, delta } = badgeDelta(lastDockBadgeByBundle.get(target.bundleId), stdout);
        lastDockBadgeByBundle.set(target.bundleId, count);
        const isGrok = target.source === 'grok';
        let added = delta;
        if (isGrok && (!count || result?.replying || result?.changed)) {
          grokPending = null;
          return;
        }
        if (isGrok && result?.available) {
          if (delta) grokPending = { at: Date.now(), delta: (grokPending?.delta || 0) + delta };
          if (!grokPending || Date.now() - grokPending.at < 6000) return;
          added = Math.min(grokPending.delta, count);
          grokPending = null;
        }
        if (added) enqueueNotification({
          type: 'badge', title: target.labelName + ' 有新增未读', detail: '新增 ' + added + ' 条未读',
          badgeCount: added, isMinimal: true,
        }, target.source);
      }));
    } finally { busy = false; }
  }
  void poll();
  dockBadgeTimer = setInterval(poll, 2500);
}

function showNextAlert() {
  if (!islandReady || activeAlert || alertQueue.length === 0) return;
  const settings = store.getState().settings;
  const next = alertQueue.shift();
  if (popupGate.allow(settings, next)) return showAlertItem(next);
  finishActiveAlert();
}

async function showAlertItem(item) {
  clearTimeout(alertTimer);
  activeAlert = item;
  const iconUrl = await getPlatformIconUrl(item.source);
  if (activeAlert !== item) return;
  item.iconUrl = iconUrl;

  if (islandHideTimer) clearTimeout(islandHideTimer);
  islandMode = 'alert';
  if (islandWindow && !islandWindow.isDestroyed()) {
    const initExtra = item.isMinimal ? 40 : (item.project ? 74 : 54);
    syncIslandBounds('alert', initExtra);
    islandWindow.showInactive();
    if (islandReady) {
      islandWindow.webContents.send('task-notification:show', {
        ...activeAlert,
        pendingCount: alertQueue.length,
      });
    }
  }
  const duration = Math.max(1000, Math.min(9000, Number(store.getState().settings.alertDurationMs) || 3500));
  if (alertTimer) clearTimeout(alertTimer);
  alertTimer = setTimeout(finishActiveAlert, duration);
}

function finishActiveAlert() {
  if (hoverPaused) {
    alertTimer = setTimeout(finishActiveAlert, 500);
    return;
  }
  const finishedId = activeAlert ? activeAlert.eventId : null;
  activeAlert = null;
  if (alertQueue.length > 0) {
    showNextAlert();
  } else {
    if (islandWindow && !islandWindow.isDestroyed() && islandReady) {
      islandWindow.webContents.send('task-notification:hide', finishedId);
    }
    hideIsland(380);
  }
}

function enqueueNotification(payload, rawSource, localBot) {
  const item = normalizeNotification(payload, rawSource, store.getState().settings);
  if (!item) return null;
  const settings = store.getState().settings;
  const merged = mergeResult(item, alertHistory, alertQueue, activeAlert,
    pending => popupGate.allow(settings, item, pending));
  if (!merged) return null;
  sessionTargets.bind(item, payload, localBot);
  alertHistory = merged.history;
  alertQueue = merged.queue;
  if (mainWindow && !mainWindow.isDestroyed() && !item.isReply) {
    mainWindow.webContents.send('wb:notify:arrived', item);
  }
  if (islandMode === 'quota') void broadcastQuotas();
  if (merged.replaceActive && popupGate.allow(settings, item)) void showAlertItem(item);
  else if (!activeAlert) showNextAlert();
  else if (islandWindow && !islandWindow.isDestroyed() && islandReady) {
    islandWindow.webContents.send('task-notification:queue', alertQueue.length);
  }
  return item;
}

function startNotifyServer() {
  notifyServer = http.createServer((req, res) => {
    const send = (code, data) => {
      const body = JSON.stringify(data);
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(body);
    };
    const url = new URL(req.url || '/', `http://${HOST}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(200, {
        ok: true,
        app: APP_NAME,
        port: PORT,
        mainReady, islandReady,
        mainVisible: Boolean(mainWindow?.isVisible()),
        mainFocused: Boolean(mainWindow?.isFocused()),
        islandMode,
        islandVisible: Boolean(islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()),
        activeNotification: activeAlert ? activeAlert.source : null,
        activeStatus: activeAlert?.status || null,
        grokMode, ccMode,
        queueLength: alertQueue.length,
        historyCount: alertHistory.length,
      });
    }
    if (req.method === 'POST' && url.pathname === '/preview/quota') {
      showQuotaIsland(4000);
      return send(200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname.startsWith('/notify/')) {
      const source = url.pathname.slice('/notify/'.length);
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        let payload = {};
        try { payload = JSON.parse(raw); } catch { return send(400, { ok: false }); }
        const owner = orcaReader?.owns(payload, source) ? 'orca' : source;
        if (owner !== source) payload.engine ||= source;
        const item = enqueueNotification(payload, owner);
        return send(item ? 200 : 204, item ? { ok: true, eventId: item.eventId, source: item.source } : { ok: true, skipped: true });
      });
      return;
    }
    send(404, { ok: false, error: 'not_found' });
  });
  notifyServer.on('error', () => {});
  notifyServer.listen(PORT, HOST);
}

function configureClipWatch() {
  stopClipWatch?.();
  const {clipWatchEnabled,clipSourceEnabled} = store.getState().settings;
  if (!clipWatchEnabled) return;
  let stopped = false, monitor, fallback, startup;
  let pending, running = false;
  // Coalesce changes while a large PNG is being read.
  async function tick(appName = '', changed = false, metadata = {}) {
    if (stopped) return;
    pending = {appName,changed,metadata};
    if (running) return;
    running = true;
    try {
      while (pending && !stopped) {
        const task = pending;
        pending = null;
        try { await clipService.poll(task.appName, task.changed, task.metadata, () => !stopped && !pending); }
        catch (err) { logMainError('clipboard:sync', new Error(err.code || err.name)); }
      }
    } finally { running = false; }
  }
  function useFallback() {
    if (stopped || fallback) return;
    clearTimeout(startup);
    monitor?.kill();
    void tick();
    fallback = setInterval(() => void tick(), 600);
  }
  stopClipWatch = () => {
    stopped = true;
    clearTimeout(startup);
    clearInterval(fallback);
    monitor?.kill();
  };
  const helper = path.join(process.resourcesPath, '../Helpers/AgentNotchClipboard');
  if (process.platform !== 'darwin' || !fs.existsSync(helper)) return useFallback();
  monitor = require('node:child_process').spawn(helper, clipSourceEnabled ? ['--names'] : [],
    {stdio:['ignore','pipe','ignore']});
  startup = setTimeout(useFallback,5000);
  monitor.on('error',useFallback);
  monitor.on('exit',useFallback);
  require('node:readline').createInterface({input:monitor.stdout}).on('line',line => {
    if (stopped || fallback) return;
    clearTimeout(startup);
    try {
      const event = JSON.parse(line);
      const name = clipSourceEnabled && typeof event.app === 'string' ? event.app.trim().slice(0,80) : '';
      void tick(name, 'app' in event, {observed:event.observed, address:clipSourceEnabled ? event.address : ''});
    } catch { void tick(); }
  });
}

let clipCleanup;
function startClipboardWatcher() {
  const publish = (clips,newLink) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('wb:state:updated', clips ? {clips,newLink} : {clipSkipped:true});
    }
  };
  clipService = createClipboard({ clipboard, ClipboardItem, nativeImage }, store, publish);
  function clean() {
    try { if (store.expireClips()) publish(store.getState().clips); }
    catch (error) { logMainError('clipboard:cleanup', new Error(error.code || error.name)); }
  }
  clean();
  clearInterval(clipCleanup);
  clipCleanup = setInterval(clean,3600000);
  configureClipWatch();
}

function getHookStatus() {
  const {oldCount,newCount} = inspectBindings(HOOK_FILES);
  return {oldCount,newCount};
}

async function switchHooksToAgentNotch() {
  const plan = inspectBindings(HOOK_FILES);
  if (!plan.oldCount) return {changed:0};
  const {response} = await dialog.showMessageBox(mainWindow,{
    type:'question', message:'将这些通知绑定切换到 AgentNotch？',
    detail:plan.paths.join('\n') + '\n仅替换对应的通知脚本路径。原配置将备份在同一目录。',
    buttons:['取消','确认迁移'],defaultId:0,cancelId:0,
  });
  return response===1 ? migrateBindings(plan) : {cancelled:true};
}

// ---------- Recordings Directory ----------
const { recordingLibrary } = require('./recordings');
const {credentials,streamSession} = require('./transcription');
let asrKeys, asrJob;
const {createOrganizer} = require('./organizer');
let organizer, deepseekBalance;
ipcMain.handle('wb:deepseek:balance',async (event,input)=>{
  if (!trustedPanel(event)) return {error:'请在主面板设置。'};
  const result = await deepseekBalance.configure(input);
  if (input) void broadcastQuotas();
  return result;
});
ipcMain.handle('wb:organizer:config',(event,input)=>{
  if (!trustedPanel(event)) return {error:'请在主面板设置。'};
  return organizer.config(input);
});
ipcMain.handle('wb:organizer:run',(event,input)=>{
  if (!trustedPanel(event)) return {error:'请在主面板使用。'};
  return organizer.run(input);
});
function stopTranscription() {
  const previous = asrJob;
  asrJob = null;
  previous?.stream.cancel();
}
function trustedPanel(event) {
  return event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
}
ipcMain.handle('wb:asr:config', (event,input)=>{
  if (!trustedPanel(event)) return {error:'请在主面板设置转写。'};
  try {
    if (!input) return asrKeys.status();
    if (asrJob) return {error:'请先结束转写。'};
    return asrKeys.save(input);
  } catch { return {error:'密钥操作失败，请检查钥匙串权限和磁盘空间。'}; }
});
ipcMain.handle('wb:asr:start',(event,{token,live})=>{
  if (!trustedPanel(event) || asrJob) return {error:'已有转写正在进行。'};
  try {
    const config = asrKeys.resolve();
    if (live && !config.auto) return {error:'未开启实时转写。'};
    const target = event.sender;
    const stream = streamSession(config, data=>{
      if (asrJob?.token === token && !target.isDestroyed()) target.send('wb:asr:event',{token,...data});
    });
    asrJob = {token,stream};
    return {ok:true};
  } catch { return {error:'请检查转写设置并重新保存百炼密钥。'}; }
});
ipcMain.on('wb:asr:audio',(event,token,bytes)=>{
  if (trustedPanel(event) && asrJob && token===asrJob.token) asrJob.stream.append(bytes);
});
ipcMain.handle('wb:asr:end',async (event,token,cancel)=>{
  if (!trustedPanel(event) || !asrJob || token!==asrJob.token) return {error:'转写已结束。'};
  if (cancel) { stopTranscription(); return {}; }
  const job = asrJob;
  try { return await job.stream.finish(); }
  finally { if (asrJob===job) asrJob=null; }
});
ipcMain.handle('wb:asr:save',(event,id,text,incomplete)=>{
  if (!trustedPanel(event)) throw Error('Invalid window');
  return recordings.transcript(id,text,incomplete);
});
let recordings;
let recorderBusy = false;
ipcMain.on('wb:rec:busy', (event, phase) => {
  if (event.sender !== mainWindow?.webContents) return;
  recorderBusy = phase !== 'idle';
  if (tray && !tray.isDestroyed()) {
    const text = { recording:'● 录音中', saving:'保存中', failed:'录音未保存' }[phase] || '';
    tray.setTitle(text);
    tray.setToolTip(text ? 'AgentNotch · ' + text + '，点击打开工作台' : 'AgentNotch · AI 工作台');
  }
});

// IPC — Main Workbench
ipcMain.handle('wb:cc:mode', () => ccMode);
ipcMain.handle('wb:state:get', () => store.getState());
ipcMain.handle('wb:state:update', (_e, patch) => {
  if (patch?.settings && ('clipDays' in patch.settings || 'clipMB' in patch.settings)) {
    throw Error('Use the clip limits action');
  }
  // A note editor may submit an older list while a title request is finishing.
  if (Array.isArray(patch?.notes)) {
    const latest=new Map(store.getState().notes.map(note=>[note.id,note.organization]));
    patch.notes=patch.notes.map(note=>latest.has(note.id) ? {...note,organization:latest.get(note.id)} : note);
  }
  const previous = store.getState();
  const before = previous.settings;
  const next = store.update(patch);
  if (patch.notes || patch.scratchImages) noteImages.committed(previous,next);
  if (patch.settings?.notificationModes) {
    // Stop disallowed popups now. Never replay inbox items after re-enabling.
    for (const source of Object.keys(policy.hosts)) {
      if (policy.mode(before, source) !== policy.mode(next.settings, source)) popupGate.reset(source);
    }
    alertQueue = alertQueue.filter(item => policy.acceptsPopup(next.settings, item));
    if (activeAlert && !policy.acceptsPopup(next.settings, activeAlert)) {
      clearTimeout(alertTimer);
      hoverPaused = false;
      finishActiveAlert();
    } else if (activeAlert && islandReady) {
      islandWindow.webContents.send('task-notification:queue', alertQueue.length);
    }
  }
  if (!before.autoRefreshQuota && next.settings.autoRefreshQuota) {
    void deepseekBalance.refresh(true).then(broadcastQuotas);
  }
  if (before.clipWatchEnabled !== next.settings.clipWatchEnabled ||
      before.clipSourceEnabled !== next.settings.clipSourceEnabled) {
    clipService?.reset();
    configureClipWatch();
  }
  if (before.orcaNotifyEnabled !== next.settings.orcaNotifyEnabled ||
      before.orcaGooglePreview !== next.settings.orcaGooglePreview) {
    configureOrca();
    clearPreviews('orca', !next.settings.orcaNotifyEnabled);
  }
  if (['ccCloudNotifyEnabled','ccCloudReplyPreview','ccCloudQuestionPreview'].some(k => before[k] !== next.settings[k])) {
    clearPreviews('cc-cloud', !next.settings.ccCloudNotifyEnabled);
    configureCC();
  }
  if (patch?.settings && 'grokReplyPreview' in patch.settings) {
    grokReader.reset();
    clearPreviews('grok');
  }
  if (patch && patch.settings && 'contentProtection' in patch.settings) {
    applyContentProtection(next.settings.contentProtection);
  }
  return next;
});
ipcMain.handle('wb:layout:reset', () => store.resetLayout());
ipcMain.handle('wb:quotas:get', async (_e, { force } = {}) => {
  if (force) await refreshQuotas(true);
  return getOrderedQuotaCards();
});
ipcMain.handle('wb:gemini:refresh', async () => {
  await fetchNativeGeminiQuota(true);
  return getOrderedQuotaCards().find(card => card.id === 'gemini');
});
ipcMain.handle('wb:app:open', (_e, platformId) => openPlatformAppById(platformId));
ipcMain.handle('wb:clip:usage', () => store.clipUsage());
ipcMain.handle('wb:clip:limits', (_e, input, confirmation) => store.changeLimits(input, confirmation));
ipcMain.handle('wb:clip:copy', (_e, text) => clipService.copyText(text));
ipcMain.handle('wb:clip:restore', (_e, id) => clipService.copy(id));
ipcMain.handle('wb:clip:remove', (_e, ids) => {
  const removed = new Set(ids);
  return store.update({clips:store.getState().clips.filter(c => !removed.has(c.id))}).clips;
});
ipcMain.handle('wb:rec:save', (_e, payload) => recordings.save(payload));
ipcMain.handle('wb:rec:read', (_e, id) => recordings.read(id));
ipcMain.handle('wb:rec:delete', (_e, id) => recordings.remove(id));
ipcMain.handle('wb:rec:reveal', (_e, id) => recordings.reveal(id));
ipcMain.handle('wb:timer:done', () => enqueueNotification({ title: '本次专注已结束', project: '专注计时' }, 'timer'));
ipcMain.handle('wb:hooks:status', () => getHookStatus());
ipcMain.handle('wb:hooks:switch', () => switchHooksToAgentNotch());
ipcMain.handle('wb:gemini:login', () => openGeminiLoginWindow());
ipcMain.on('wb:panel:height', (_e, height) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const h = Number(height);
  if (!Number.isFinite(h) || h < 120) return;
  const next = getMainPanelBounds(h);
  const cur = mainWindow.getBounds();
  if (Math.abs(cur.height - next.height) >= 2 || cur.width !== next.width) {
    mainWindow.setBounds(next);
  }
});
ipcMain.handle('wb:window:hide', () => {
  if (mainWindow && !mainWindow.isDestroyed()) hideWorkbench();
  return true;
});
ipcMain.handle('wb:island:demo', (_e, source) => {
  const demos = {
    codex: { project: 'AgentNotch 开源工作台', title: '测试提醒 · 示例任务已完成，点击返回 Codex。' },
    'cc-cloud': { type: 'reply', project: '示例项目', sessionTitle: '发布准备', title: '测试提醒 · 已整理发布清单。点击返回 CC Cloud。' },
    orca: { engine: 'codex', project: '多 AI 协同联调', title: '测试提醒 · 点击返回 Orca' },
  };
  const d = demos[source] || demos.codex;
  return enqueueNotification(d, source);
});

// IPC — Dynamic Island
ipcMain.on('island:open-main-panel', () => {
  hideIsland(0);
  createMainWindow(true);
});
ipcMain.on('island:dismiss-quota', () => {
  if (islandMode === 'quota') hideIsland(340);
});
ipcMain.on('island:open-app', async (_e, platformId) => {
  if (await openPlatformAppById(platformId) && islandMode === 'quota') hideIsland(0);
});
ipcMain.on('island:order:set', (_e, order) => {
  if (Array.isArray(order) && order.length > 0) {
    store.update({ platformOrder: order.slice(0, 5) });
    void broadcastQuotas();
  }
});
const activating = new Set();
async function activateNotification(_event, eventId) {
  const item = activeAlert?.eventId === eventId ? activeAlert : alertHistory.find(h => h.eventId === eventId);
  if (!item || activating.has(eventId)) return false;
  activating.add(eventId);
  const wasTargeted = ['thread','bot'].includes(item.destination);
  let opened = false;
  try {
    opened = item.source === 'timer' ? (createMainWindow(true), true) : await sessionTargets.open(item);
  } catch { /* Keep the reminder for retry. */ }
  finally { activating.delete(eventId); }
  if (!opened) {
    item.openFailed = !wasTargeted;
    void broadcastQuotas();
    return false;
  }
  alertHistory = alertHistory.filter(h => h.eventId !== eventId);
  alertQueue = alertQueue.filter(h => h.eventId !== eventId);
  if (activeAlert?.eventId === eventId) {
    clearTimeout(alertTimer);
    hoverPaused = false;
    finishActiveAlert();
  } else if (islandMode === 'quota') hideIsland(0);
  void broadcastQuotas();
  return true;
}
ipcMain.handle('island:activate-history', activateNotification);
ipcMain.on('island:dismiss-history', (_e, eventId) => {
  alertHistory = alertHistory.filter((item) => item.eventId !== eventId);
  void broadcastQuotas();
});
ipcMain.on('island:clear-history', () => {
  alertHistory = [];
  void broadcastQuotas();
});
ipcMain.on('island:alert-height', (_e, extraHeight) => {
  if (islandMode === 'alert') syncIslandBounds('alert', Number(extraHeight) || 64);
});
ipcMain.on('task-notification:hover', (_e, paused) => {
  hoverPaused = Boolean(paused);
});
ipcMain.on('task-notification:dismissed', () => {
  if (!activeAlert && alertQueue.length === 0 && islandMode === 'alert') {
    hideIsland(120);
  }
});
ipcMain.handle('task-notification:activate', activateNotification);

app.whenReady().then(() => {
  store = createStore(path.join(app.getPath('userData'), 'agentnotch-state.json'));
  noteImages = require('./note-images').createNoteImages(app.getPath('userData'),nativeImage,store.getState);
  deepseekBalance = require('./deepseek-balance').createBalance(app.getPath('userData'), require('electron').safeStorage);
  organizer = createOrganizer(app.getPath('userData'),require('electron').safeStorage,store);
  asrKeys = credentials(app.getPath('userData'), require('electron').safeStorage);
  recordings = recordingLibrary(path.join(app.getPath('userData'), 'recordings'), store, shell);
  notchGeometry.refresh();
  createTray();
  startClipboardWatcher();
  const background = process.argv.includes('--hidden') ||
    (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
  createMainWindow(!background);
  createIslandWindow();
  startNotifyServer();
  startIslandHoverWatcher();
  configureCC();
  configureOrca();
  startDockBadgeWatcher();

  try {
    globalShortcut.register('CommandOrControl+Shift+Space', toggleMainWindow);
  } catch {}

  agentUsageMonitor = createAgentUsageMonitor({
    onCompletion: completion => enqueueNotification(completion, completion.source),
    onUsage: (usage) => {
      latestLocalUsage = usage;
      void broadcastQuotas();
    },
  });
  agentUsageMonitor.start();

  // Delay synchronous Keychain access until both local pages are usable.
  startupFallback = setTimeout(() => startServices(true), 40000);
});

function startServices(fallback = false) {
  if (servicesStarted || isQuitting || (!fallback && !(mainReady && islandReady))) return;
  servicesStarted = true;
  clearTimeout(startupFallback);
  // Let the first paint and focus events run before an OS access prompt.
  setTimeout(() => {
    if (isQuitting) return;
    if (mainReady) mainWindow.webContents.send('wb:services-ready');
    refreshQuotas(false, store.getState().settings.autoRefreshQuota);
  }, 500);
  quotaRefreshTimer = setInterval(() => {
    void broadcastQuotas();
    if (store.getState().settings.autoRefreshQuota) refreshQuotas(false, true);
  }, 45000);
  powerMonitor.on('resume', () => {
    void broadcastQuotas();
    if (store.getState().settings.autoRefreshQuota) void refreshQuotas(true);
  });
}

app.on('activate', () => createMainWindow(true));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

let quitConfirmed = false;
let quitDialogOpen = false;

app.on('before-quit', (event) => {
  if (recorderBusy && mainWindow && !mainWindow.isDestroyed()) {
    event.preventDefault();
    createMainWindow(true);
    mainWindow.webContents.send('wb:rec:quit-blocked');
    return;
  }
  if (!quitConfirmed) {
    event.preventDefault();
    if (quitDialogOpen) return;
    quitDialogOpen = true;
    const opts = {
      type: 'question',
      buttons: ['取消', '退出 AgentNotch'],
      defaultId: 0,
      cancelId: 0,
      title: '确认退出 AgentNotch？',
      message: '确定要退出 AgentNotch 吗？',
      detail: '退出后灵动岛通知提醒、剪贴板记录和额度监控将暂停。如果只是想隐藏窗口，点「取消」后按 Esc 即可。',
    };
    const parent = (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) ? mainWindow : null;
    const p = parent ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts);
    p.then(({ response }) => {
      quitDialogOpen = false;
      if (response === 1) {
        quitConfirmed = true;
        isQuitting = true;
        app.quit();
      }
    }).catch(() => { quitDialogOpen = false; });
    return;
  }
  isQuitting = true;
  stopTranscription();
  organizer?.cancelAll();
  noteImages?.discard();
  globalShortcut.unregisterAll();
  if (quotaRefreshTimer) clearInterval(quotaRefreshTimer);
  clearTimeout(startupFallback);
  clearInterval(clipCleanup);
  stopClipWatch?.();
  if (hoverWatchTimer) clearInterval(hoverWatchTimer);
  if (dockBadgeTimer) clearInterval(dockBadgeTimer);
  if (agentUsageMonitor) agentUsageMonitor.stop();
  geminiMonitor?.route.close();
  if (notifyServer) notifyServer.close();
});
