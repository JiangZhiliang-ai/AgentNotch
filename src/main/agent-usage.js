'use strict';

// 本机 AI 任务完成与额度状态监控。
// Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
// Claude: ~/.claude/projects/<项目>/<会话>.jsonl
// 1. 识别 task_started / task_complete / turn_aborted，触发灵动岛完成提醒；
// 2. 按 windowDurationMins / window_minutes 动态计算额度窗口标签，不再写死“5小时”。

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const { quotaPair, fresh, remaining, normalizeEntry, grokQuota, antigravityQuota, readBalance } = require('./quota-values');

const TAIL_BYTES = 512 * 1024; // Claude 单行可能超过 200KB，尾部读少了会丢失完整记录
const POLL_MS = 3000;
const DISCOVER_MS = 9000;
const RUNNING_STALE_MS = 15 * 60 * 1000;
const SESSION_VISIBLE_MS = 12 * 60 * 60 * 1000;
const { background, resolveHost } = require('./notifications');

function formatWindowLabel(minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return '';
  if (mins >= 295 && mins <= 305) return '5h';
  if (mins >= 10000 && mins <= 10100) return '7d';
  if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
  if (mins >= 60) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins)}m`;
}

function normalizeRateWindow(slot) {
  if (!slot || typeof slot !== 'object') return null;
  const usedPercent = Number(slot.used_percent ?? slot.usedPercent ?? slot.used_percentage);
  if (!Number.isFinite(usedPercent)) return null;
  const windowMinutes = Number(slot.window_minutes ?? slot.windowDurationMins ?? slot.window_duration_mins);
  const resetsAt = slot.resets_at ?? slot.resetsAt ?? null;
  return {
    usedPercent: Math.max(0, Math.min(100, Math.round(usedPercent))),
    windowMinutes: Number.isFinite(windowMinutes) && windowMinutes > 0 ? windowMinutes : null,
    label: formatWindowLabel(windowMinutes) || '窗口',
    resetsAt,
  };
}

function parseJsonLines(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    try {
      const row = JSON.parse(trimmed);
      if (row && typeof row === 'object') rows.push(row);
    } catch (error) {
      // 尾部截断读取时首行可能不完整，跳过即可。
    }
  }
  return rows;
}

function lookupCodexThreadTitle(home, sessionId) {
  if (!sessionId) return '';
  try {
    const indexPath = path.join(home, '.codex', 'session_index.jsonl');
    if (!fs.existsSync(indexPath)) return '';
    const lines = fs.readFileSync(indexPath, 'utf8').trim().split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line || !line.includes(sessionId)) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row && row.id === sessionId && typeof row.thread_name === 'string' && row.thread_name.trim()) {
        return row.thread_name.trim().slice(0, 48);
      }
    }
  } catch (e) {}
  return '';
}

function projectName(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return '';
  return path.basename(path.normalize(cwd.trim())).slice(0, 48);
}

function firstLine(text, maxLength = 120) {
  const line = String(text || '').split('\n').map((part) => part.trim()).find(Boolean) || '';
  return line.replace(/\s+/g, ' ').slice(0, maxLength);
}

function isCodexBackgroundText(text) {
  const s = String(text || '');
  return /<heartbeat>/i.test(s) || /<automation_id>/i.test(s);
}

function parseCodexSession(text, prior = {}) {
  const rows = parseJsonLines(text);
  const session = {
    tool: 'codex',
    state: 'idle',
    isSubagent: false,
    isHeartbeat: prior.isHeartbeat || false,
    project: '',
    cwd: '',
    title: '',
    turnId: '',
    completedTurnId: '',
    errorTurnId: '',
    errorMessage: '',
    turnDurationMs: null,
    model: '',
    quota: null,
    contextTokens: null,
    contextWindow: null,
    contextPercent: null,
  };
  for (const row of rows) {
    const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
    if (row.type === 'session_meta' || row.type === 'turn_context') {
      if (row.type === 'session_meta') {
        const src = payload.source;
        if ((src && typeof src === 'object' && src.subagent)
          || (typeof src === 'string' && src.toLowerCase().includes('subagent'))) {
          session.isSubagent = true;
        }
      }
      if (payload.cwd) {
        session.cwd = String(payload.cwd).trim();
        session.project = projectName(payload.cwd);
      }
      if (payload.model) session.model = String(payload.model);
      continue;
    }
    if (row.type === 'response_item' && payload.role === 'user' &&
        Array.isArray(payload.content) && payload.content.some(c => isCodexBackgroundText(c.text))) session.isHeartbeat = true;
    if (row.type !== 'event_msg') continue;
    if (payload.type === 'task_started') {
      session.state = 'running';
      session.turnId = String(payload.turn_id || '');
      session.isHeartbeat = false;
      session.completedTurnId = session.title = session.errorTurnId = '';
    } else if (payload.type === 'user_message' && isCodexBackgroundText(payload.message)) {
      session.isHeartbeat = true;
    } else if (payload.type === 'task_complete') {
      const msg = String(payload.last_agent_message || '');
      if (session.turnId && payload.turn_id !== session.turnId) continue;
      session.endedAt = Date.parse(row.timestamp);
      if (isCodexBackgroundText(msg)) {
        session.isHeartbeat = true;
        session.state = 'idle';
        continue;
      }
      session.state = 'done';
      session.completedTurnId = String(payload.turn_id || '');
      session.title = firstLine(msg);
      session.turnDurationMs = Number.isFinite(Number(payload.duration_ms)) ? Number(payload.duration_ms) : null;
    } else if (payload.type === 'turn_aborted') {
      if (session.turnId && payload.turn_id && payload.turn_id !== session.turnId) continue;
      session.endedAt = Date.parse(row.timestamp);
      session.state = 'error';
      session.errorTurnId = String(payload.turn_id || session.turnId || '');
      session.errorMessage = firstLine(payload.message || payload.reason || payload.error) || 'Codex 任务已中断或执行异常';
    } else if (payload.type === 'token_count') {
      if (payload.rate_limits && typeof payload.rate_limits === 'object') {
        const primary = normalizeRateWindow(payload.rate_limits.primary);
        const secondary = normalizeRateWindow(payload.rate_limits.secondary);
        if (primary || secondary) {
          session.quota = {
            planType: payload.rate_limits.plan_type ? String(payload.rate_limits.plan_type) : '',
            primary,
            secondary,
          };
        }
      }
      const info = payload.info && typeof payload.info === 'object' ? payload.info : null;
      const total = Number(info && info.last_token_usage && info.last_token_usage.total_tokens);
      const win = Number(info && info.model_context_window);
      if (Number.isFinite(total) && total >= 0) session.contextTokens = total;
      if (Number.isFinite(win) && win > 0) session.contextWindow = win;
      if (Number.isFinite(total) && Number.isFinite(win) && win > 0) {
        session.contextPercent = Math.min(100, Math.round((total / win) * 100));
      }
    }
  }
  return session;
}

function claudeMessageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function isClaudeToolResult(row) {
  const content = row.message && row.message.content;
  return Array.isArray(content) && content.some((block) => block && block.type === 'tool_result');
}

function parseClaudeSession(text) {
  const rows = parseJsonLines(text);
  let turnStartedAt = 0;
  const session = {
    tool: 'claude',
    state: 'idle',
    project: '',
    title: '',
    turnId: '',
    completedTurnId: '',
    turnDurationMs: null,
  };
  for (const row of rows) {
    // 子代理与元记录写在同一份文件里，不代表主线进度。
    if (row.isSidechain === true || row.isMeta === true) continue;
    if (row.cwd) session.project = projectName(row.cwd);
    const message = row.message && typeof row.message === 'object' ? row.message : null;
    if (row.type === 'user' && message) {
      session.state = 'running';
      if (!isClaudeToolResult(row)) {
        session.turnId = String(row.uuid || '');
        turnStartedAt = Date.parse(row.timestamp) || 0;
      }
    } else if (row.type === 'assistant' && message) {
      const stop = message.stop_reason;
      if (stop === 'end_turn' || stop === 'stop_sequence' || stop === 'refusal') {
        session.state = 'done';
        session.completedTurnId = session.turnId || String(row.uuid || '');
        session.title = firstLine(claudeMessageText(message.content)) || session.title;
        const endedAt = Date.parse(row.timestamp) || 0;
        session.turnDurationMs = turnStartedAt && endedAt >= turnStartedAt ? endedAt - turnStartedAt : null;
      } else {
        session.state = 'running';
      }
    }
  }
  return session;
}

function effectiveState(session, mtimeMs, nowMs) {
  if (session.state === 'running' && nowMs - mtimeMs > RUNNING_STALE_MS) return 'idle';
  return session.state;
}

async function readHeadFirstLine(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const chunkSize = 16384;
    const maxBytes = 512 * 1024;
    const chunks = [];
    let offset = 0;
    while (offset < maxBytes) {
      const buffer = Buffer.allocUnsafe(chunkSize);
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, offset);
      if (bytesRead <= 0) break;
      const slice = buffer.slice(0, bytesRead);
      const nl = slice.indexOf(10); // '\n'
      if (nl !== -1) {
        chunks.push(slice.slice(0, nl));
        break;
      }
      chunks.push(slice);
      offset += bytesRead;
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await handle.close();
  }
}

async function readTail(filePath, size) {
  const length = Math.min(size, TAIL_BYTES);
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function listDir(dir) {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    return [];
  }
}

async function recentFiles(files, nowMs) {
  const rows = [];
  for (const filePath of files) {
    try {
      const stat = await fs.promises.stat(filePath);
      if (nowMs - stat.mtimeMs <= SESSION_VISIBLE_MS) rows.push({ filePath, mtimeMs: stat.mtimeMs });
    } catch (error) {
      // 文件在枚举后被删掉，忽略。
    }
  }
  return rows.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 6).map((row) => row.filePath);
}

async function discoverCodexFiles(root, nowMs) {
  // 目录按日期分层；跨午夜的长会话落在开始那天，所以多看两天。
  const files = [];
  for (let offset = 0; offset < 3; offset += 1) {
    const day = new Date(nowMs - offset * 86400000);
    const dir = path.join(
      root,
      String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0')
    );
    for (const entry of await listDir(dir)) {
      if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) files.push(path.join(dir, entry.name));
    }
  }
  return recentFiles(files, nowMs);
}

async function discoverClaudeFiles(root, nowMs) {
  const files = [];
  for (const project of await listDir(root)) {
    if (!project.isDirectory()) continue;
    const dir = path.join(root, project.name);
    for (const entry of await listDir(dir)) {
      if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(path.join(dir, entry.name));
    }
  }
  return recentFiles(files, nowMs);
}

function createAgentUsageMonitor(options = {}) {
  const home = options.home || os.homedir();
  const codexRoot = options.codexRoot || path.join(home, '.codex', 'sessions');
  const claudeRoot = options.claudeRoot || path.join(home, '.claude', 'projects');
  const onCompletion = typeof options.onCompletion === 'function' ? options.onCompletion : () => {};
  const onUsage = typeof options.onUsage === 'function' ? options.onUsage : () => {};
  const now = typeof options.now === 'function' ? options.now : Date.now;

  const tracked = new Map();
  let files = { codex: [], claude: [] };
  let timer = null;
  let lastDiscoverAt = 0;
  let monitorStarted = null;
  let busy = false;

  async function refreshFile(filePath, tool, nowMs) {
    let stat;
    try {
      stat = await fs.promises.stat(filePath);
    } catch (error) {
      tracked.delete(filePath);
      return;
    }
    const previous = tracked.get(filePath);
    if (previous && previous.isSubagent) return;
    if (previous && previous.mtimeMs === stat.mtimeMs && previous.size === stat.size) {
      previous.session.state = effectiveState(previous.raw, stat.mtimeMs, nowMs);
      return;
    }
    let meta = previous?.meta;
    if (tool === 'codex' && !meta) {
      try {
        const first = await readHeadFirstLine(filePath);
        const entry = JSON.parse(first);
        if (entry.type !== 'session_meta' || !entry.payload?.id) return;
        meta = { id: entry.payload.id, originator: entry.payload.originator, cwd: entry.payload.cwd };
        if (background(entry.payload)) {
          tracked.set(filePath, { tool, mtimeMs: stat.mtimeMs, size: stat.size, isSubagent: true, session: { state: 'idle' } });
          return;
        }
      } catch { return; }
    }
    let text;
    try {
      text = await readTail(filePath, stat.size);
    } catch (error) {
      return;
    }
    const raw = tool === 'codex' ? parseCodexSession(text, previous?.raw) : parseClaudeSession(text);
    if (raw.isSubagent) {
      tracked.set(filePath, { tool, mtimeMs: stat.mtimeMs, size: stat.size, isSubagent: true, session: { state: 'idle' } });
      return;
    }
    const session = { ...raw, state: effectiveState(raw, stat.mtimeMs, nowMs), mtimeMs: stat.mtimeMs };
    const eventTurnId = session.state === 'done'
      ? session.completedTurnId
      : (session.state === 'error' ? `err:${session.errorTurnId}` : '');
    if (tool === 'codex' && !raw.isHeartbeat && raw.endedAt >= monitorStarted &&
        nowMs - raw.endedAt <= 90000 && raw.endedAt <= nowMs + 5000 &&
        eventTurnId && eventTurnId !== previous?.reportedTurnId &&
        (session.state === 'error' ? session.errorTurnId : session.title)) {
      const cwd = session.cwd || meta.cwd || '';
      const source = resolveHost('codex', { ...meta, cwd });
      onCompletion({
        source, hostApp: source, engine: 'codex',
        status: session.state === 'error' ? 'error' : 'success',
        sessionId: meta.id,
        completedAt: raw.endedAt,
        turnId: session.state === 'error' ? session.errorTurnId : session.completedTurnId,
        title: session.state === 'error' ? '任务已中断' : session.title,
        project: projectName(cwd),
        cwd,
      });
    }
    tracked.set(filePath, {
      tool, meta,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      raw,
      session,
      reportedTurnId: (session.state === 'done' || session.state === 'error') ? eventTurnId : (previous?.reportedTurnId || ''),
    });
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const nowMs = now();
      monitorStarted ??= nowMs;
      if (nowMs - lastDiscoverAt >= DISCOVER_MS) {
        lastDiscoverAt = nowMs;
        const [codex, claude] = await Promise.all([
          discoverCodexFiles(codexRoot, nowMs),
          discoverClaudeFiles(claudeRoot, nowMs),
        ]);
        files = { codex, claude };
      }
      await Promise.all([
        ...files.codex.map((filePath) => refreshFile(filePath, 'codex', nowMs)),
        ...files.claude.map((filePath) => refreshFile(filePath, 'claude', nowMs)),
      ]);
      for (const [filePath] of tracked) {
        if (!files.codex.includes(filePath) && !files.claude.includes(filePath)) tracked.delete(filePath);
      }
      const latestCodex = files.codex.map((f) => tracked.get(f)?.session).find(Boolean) || null;
      const latestClaude = files.claude.map((f) => tracked.get(f)?.session).find(Boolean) || null;
      onUsage({ codex: latestCodex, claude: latestClaude, updatedAt: nowMs });
    } catch (error) {
      // 监控是旁路功能，任何读盘异常都不能影响面板本身。
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(tick, POLL_MS);
      if (typeof timer.unref === 'function') timer.unref();
      void tick();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      tracked.clear();
      files = { codex: [], claude: [] };
      lastDiscoverAt = 0;
      monitorStarted = null;
    },
    isRunning: () => Boolean(timer),
    tick,
  };
}

let cachedCodexBarSnapshot = null;
let codexBarInFlight = null;
let cachedCodexDirect = null;
let codexDirectInFlight = null;

async function refreshCodexDirectAsync(home = os.homedir()) {
  if (codexDirectInFlight) return codexDirectInFlight;

  codexDirectInFlight = (async () => {
    try {
      const authPath = path.join(home, '.codex', 'auth.json');
      const raw = await fs.promises.readFile(authPath, 'utf8');
      const auth = JSON.parse(raw);
      const token = auth && auth.tokens && auth.tokens.access_token;
      const accountId = auth && auth.tokens && auth.tokens.account_id;
      if (!token) return null;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'Codex/1.0',
      };
      if (accountId) headers['ChatGPT-Account-Id'] = String(accountId);
      const res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
        headers,
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const rate = data && data.rate_limit;
      const win = (rate && rate.primary_window) || (rate && rate.secondary_window);
      const left = remaining(win?.used_percent);
      if (left !== null) {
        const mins = Number(win.limit_window_seconds) ? Math.round(Number(win.limit_window_seconds) / 60) : null;
        const resetsAt = Number(win.reset_at) ? Number(win.reset_at) * 1000 : null;
        return {
          percentLeft: Math.round(left),
          subText: mins === 10080 ? '每周' : (formatWindowLabel(mins) || '当前窗口'),
          resetsAt,
          updatedAt: Date.now(),
        };
      }
    } catch (error) {}
    return null;
  })().then(result => {
    cachedCodexDirect = result;
    return result;
  }).finally(() => { codexDirectInFlight = null; });
  return codexDirectInFlight;
}

async function refreshDirectQuotasAsync(home = os.homedir(), options = {}) {
  await Promise.all([
    refreshCodexDirectAsync(home).then(() => options.onChange?.()),
    refreshCodexBarSnapshotAsync(home, options),
  ]);
  return { codexDirect: cachedCodexDirect, snapshot: cachedCodexBarSnapshot };
}

const providerDiagnostics = new Map();

function isCodexBarOfflineItem(item) {
  if (!item || typeof item !== 'object') return true;
  if (String(item.source || '').toLowerCase() === 'offline') return true;
  const usage = item.usage || {};
  const loginMethod = String((usage.identity && usage.identity.loginMethod) || usage.loginMethod || '').toLowerCase();
  if (loginMethod === 'offline') return true;
  const extra = Array.isArray(usage.extraRateWindows) ? usage.extraRateWindows : [];
  if (extra.length > 0 && extra.every((r) => r && r.usageKnown === false)) return true;
  return false;
}

let cachedProxyEnv = null;
let cachedProxyAt = 0;

function readSystemProxyEnv() {
  if (cachedProxyEnv && Date.now() - cachedProxyAt < 60000) return cachedProxyEnv;
  cachedProxyAt = Date.now();
  const extra = {};
  if (process.platform === 'darwin') {
    try {
      const { execFileSync } = require('node:child_process');
      const out = execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8', timeout: 1500 });
      const httpOn = /HTTPEnable\s*:\s*1/.test(out);
      const httpHost = (out.match(/HTTPProxy\s*:\s*(\S+)/) || [])[1];
      const httpPort = (out.match(/HTTPPort\s*:\s*(\d+)/) || [])[1];
      const httpsOn = /HTTPSEnable\s*:\s*1/.test(out);
      const httpsHost = (out.match(/HTTPSProxy\s*:\s*(\S+)/) || [])[1];
      const httpsPort = (out.match(/HTTPSPort\s*:\s*(\d+)/) || [])[1];
      if (httpOn && httpHost && httpPort) {
        extra.HTTP_PROXY = `http://${httpHost}:${httpPort}`;
        extra.http_proxy = extra.HTTP_PROXY;
      }
      if (httpsOn && httpsHost && httpsPort) {
        extra.HTTPS_PROXY = `http://${httpsHost}:${httpsPort}`;
        extra.https_proxy = extra.HTTPS_PROXY;
      }
      if (extra.HTTP_PROXY || extra.HTTPS_PROXY) {
        extra.NO_PROXY = '127.0.0.1,localhost';
        extra.no_proxy = extra.NO_PROXY;
      }
    } catch {}
  }
  cachedProxyEnv = extra;
  return extra;
}

function runCodexBarCliProviderAsync(cliPath, provider) {
  return new Promise((resolve) => {
    const args = ['usage', '--format', 'json', '--provider', provider];
    if (provider === 'gemini') args.push('--source', 'web', '--web-timeout', '35');
    const env = { ...process.env, ...readSystemProxyEnv() };
    execFile(cliPath, args, { timeout: provider === 'gemini' ? 42000 : 25000, maxBuffer: 2 * 1024 * 1024, env }, (err, stdout, stderr) => {
      const failed = status => {
        providerDiagnostics.set(provider, status);
        resolve(null);
      };
      try {
        const list = JSON.parse(String(stdout || '[]').trim());
        const item = Array.isArray(list) && list.find(x => x && x.provider === provider);
        if (err || !item || item.error || !item.usage || isCodexBarOfflineItem(item)) {
          const diag = [item?.diagnostic, item?.error?.message, stderr].join(' ');
          return failed(/signed out|no cursor session|run agy|log ?in|auth/i.test(diag)
            ? 'signed_out' : 'failed');
        }
        const entry = normalizeEntry(provider, item.usage);
        if (!fresh(entry.updatedAt)) return failed('expired');
        providerDiagnostics.delete(provider);
        resolve(entry);
      } catch { failed('failed'); }
    });
  });
}

let codexBarCliLastRunAt = 0;

function resolveQuotaCliPath(provider) {
  const installed = ['/Applications', path.join(os.homedir(), 'Applications')]
    .map(dir => path.join(dir, 'CodexBar.app', 'Contents', 'Helpers', 'CodexBarCLI'));
  const bundled = process.resourcesPath
    ? path.join(process.resourcesPath, '..', 'Helpers', 'CodexBarCLI')
    : path.join(__dirname, '..', '..', 'assets', 'bin', 'CodexBarCLI');
  // On macOS a copied CLI may lack access to the original app's Cursor session.
  const candidates = provider === 'cursor' ? [...installed, bundled] : [bundled, ...installed];
  return candidates.find(file => {
    try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; }
  });
}

async function readGeminiCli() {
  const cli = resolveQuotaCliPath('gemini');
  return cli ? runCodexBarCliProviderAsync(cli, 'gemini') : null;
}

async function refreshCodexBarSnapshotAsync(home = os.homedir(), options = {}) {
  if (codexBarInFlight) return codexBarInFlight;
  const now = Date.now();
  if (!options.force && now >= codexBarCliLastRunAt && now - codexBarCliLastRunAt < 40000) {
    return cachedCodexBarSnapshot;
  }
  codexBarCliLastRunAt = now;
  // Only keep successful results from this poll. Disk snapshots are not account-bound.
  const entries = [];
  codexBarInFlight = Promise.all(['antigravity','cursor'].map(async provider => {
    const cli = resolveQuotaCliPath(provider);
    if (!cli) providerDiagnostics.set(provider, 'missing');
    const entry = cli ? await runCodexBarCliProviderAsync(cli, provider) : null;
    if (entry) entries.push(entry);
    const others = (cachedCodexBarSnapshot?.entries || []).filter(e => e.provider !== provider);
    cachedCodexBarSnapshot = { entries: entry ? [...others, entry] : others };
    options.onChange?.();
  })).then(() => cachedCodexBarSnapshot = { entries })
    .finally(() => { codexBarInFlight = null; });
  return codexBarInFlight;
}

function readCodexBarSnapshot() {
  return cachedCodexBarSnapshot;
}

function quotaProblem(provider, entry) {
  const status = providerDiagnostics.get(provider);
  if (status === 'missing') return '缺少额度工具';
  if (status === 'signed_out') return provider === 'cursor' ? '未取得会话' : '请重新登录 Antigravity';
  if (status === 'expired' || (entry && !fresh(entry.updatedAt))) return '数据过期';
  if (status === 'failed') return '刷新失败';
  if (entry) return provider === 'cursor' ? '无专属读数' : '无有效数据';
  return '正在同步';
}

function formatResetCountdown(resetsAt, fallback = '') {
  if (resetsAt) {
    const ts = typeof resetsAt === 'number' ? (resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : Date.parse(resetsAt);
    if (Number.isFinite(ts)) {
      const diffMs = ts - Date.now();
      if (diffMs <= 0) return '快照已过期';
      const totalMins = Math.max(1, Math.round(diffMs / 60000));
      if (totalMins < 60) return `${totalMins}m 重置`;
      const hours = Math.floor(totalMins / 60);
      const mins = totalMins % 60;
      if (hours < 24) return mins > 0 ? `${hours}h${mins}m 重置` : `${hours}h 重置`;
      const days = Math.floor(hours / 24);
      const remH = hours % 24;
      return remH > 0 ? `${days}d${remH}h 重置` : `${days}d 重置`;
    }
  }
  return fallback || '已连接';
}

function quotaDetails(pair) {
  if (!pair || (!pair.fiveHour && !pair.weekly)) return {};
  const windows = [['5小时', pair.fiveHour], ['7天', pair.weekly]].map(([label, w]) => {
    const percent = w?.percentLeft ?? null;
    const date = w?.resetsAt;
    const ts = typeof date === 'number' && date < 1e12 ? date * 1000 : date;
    const reset = ts ? formatResetCountdown(ts).replace(' 重置','')
      .replace('d','天').replace('h','时').replace('m','分') : w ? '未提供' : '—';
    const at = ts ? new Date(ts).toLocaleString('zh-CN', {hour12:false}) : '';
    const detail = !w ? label + '额度暂无数据' : label + '剩余 ' + percent + '% · ' +
      (at ? at + ' 重置' : '平台未提供重置时间');
    return { label, percent, reset, detail };
  });
  return { windows, windowHint: windows.map(w => w.detail).join('\n') };
}

const DEFAULT_PLATFORM_ORDER = ['antigravity', 'codex', 'gemini', 'grok', 'deepseek'];

function buildUnifiedQuotaCards({ localUsage = null, externalUsage = {}, order = null, home = os.homedir() } = {}) {
  const snapshot = readCodexBarSnapshot();
  const byProvider = new Map();
  if (snapshot && Array.isArray(snapshot.entries)) {
    for (const entry of snapshot.entries) {
      if (entry && entry.provider) byProvider.set(String(entry.provider).toLowerCase(), entry);
    }
  }

  // 1. Antigravity
  const agEntry = byProvider.get('antigravity');
  const ag = antigravityQuota(agEntry);
  const agPct = ag?.percentLeft ?? null;
  const agSub = ag?.subText || 'Antigravity';
  const agReset = ag ? formatResetCountdown(ag.resetsAt, '已同步') : quotaProblem('antigravity', agEntry);
  const agSourceStatus = ag ? (ag.group || 'Antigravity') + ' · CLI' : agReset;

  // 2. Never replay an old session or another account after a direct request fails.
  const codex = cachedCodexDirect && fresh(cachedCodexDirect.updatedAt, cachedCodexDirect.resetsAt)
    ? cachedCodexDirect : null;
  const codexPct = codex?.percentLeft ?? null;
  const codexSub = codex?.subText || 'Codex 直连';
  const codexReset = codex ? formatResetCountdown(codex.resetsAt, '已同步') :
    cachedCodexDirect ? '数据过期' : codexDirectInFlight ? '正在同步' : '检查登录或网络';
  const codexSourceStatus = codex ? '直连正常' : codexReset;

  // 3. Gemini: read only its own data source; show -- when not connected
  const raw = externalUsage?.gemini;
  const paired = raw?.fiveHour || raw?.weekly;
  const valid = paired && quotaPair(raw.fiveHour, raw.weekly);
  const geminiExt = valid ? {...raw, ...valid} : raw;
  const expired = Boolean(paired && !valid) ||
    (geminiExt?.updatedAt != null && !fresh(geminiExt.updatedAt, geminiExt.resetsAt));
  const geminiPct = !expired && Number.isFinite(geminiExt?.percentLeft) ? geminiExt.percentLeft : null;
  const stale = Boolean(geminiExt?.stale && geminiPct !== null);
  const geminiValue = geminiPct === null ? '--' : (stale ? '旧 ' : '') + geminiPct + '%';
  const geminiSub = stale ? '上次 ' + new Date(geminiExt.updatedAt).toLocaleTimeString('zh-CN', {
    hour: '2-digit', minute: '2-digit', hour12: false,
  }) : (geminiPct === null ? expired ? '数据过期' : geminiExt?.status || '正在同步' : geminiExt.subText);
  const needsLogin = ['AUTH','VERIFY'].includes(geminiExt?.code);
  const geminiReset = stale ? '刷新失败 · 重试' : geminiPct !== null
    ? formatResetCountdown(geminiExt.resetsAt, '已同步')
    : (needsLogin ? '点击登录' : (geminiExt ? '点击重试' : ''));
  const geminiSourceStatus = geminiPct === null || stale ? (expired ? '数据过期' : geminiExt?.status || '未连接')
    : (geminiExt.source === 'cli' ? 'Gemini Web' : '直连正常');

  // 4. Grok Bot
  const cursorEntry = byProvider.get('cursor');
  const grok = grokQuota(cursorEntry);
  const grokPct = grok?.percentLeft ?? null;
  const grokSub = grok ? '专属额度' : 'Grok Bot';
  const grokReset = grok ? formatResetCountdown(grok.resetsAt, '已同步') : quotaProblem('cursor', cursorEntry);

  const balance = externalUsage?.deepseek ?? readBalance(home);

  const cardMap = new Map([
    ['antigravity', {
      id: 'antigravity',
      name: 'Antigravity',
      color: '#4c9aff',
      percentLeft: agPct,
      valueText: agPct !== null ? `${agPct}%` : '--',
      ...quotaDetails(ag),
      subText: agSub,
      resetText: agReset,
      sourceStatus: agSourceStatus,
      sourceDesc: ag ? 'Antigravity ' + ag.group + ' 额度' : '检查 Antigravity 连接',
    }],
    ['codex', {
      id: 'codex',
      name: 'GPT Codex',
      color: '#30d978',
      percentLeft: codexPct,
      valueText: codexPct !== null ? `${codexPct}%` : '--',
      subText: codexSub,
      resetText: codexReset,
      sourceStatus: codexSourceStatus,
      sourceDesc: '直连 OpenAI',
    }],
    ['gemini', {
      id: 'gemini',
      name: 'Gemini', stale, needsLogin,
      retry: Boolean(expired || (geminiExt?.code && !needsLogin)),
      color: '#818cf8',
      percentLeft: geminiPct,
      valueText: geminiValue,
      ...quotaDetails(geminiPct === null ? null : geminiExt),
      subText: geminiSub,
      resetText: geminiReset,
      sourceStatus: geminiSourceStatus,
      sourceDesc: 'Gemini 独立额度，与 Antigravity 分开统计',
    }],
    ['grok', {
      id: 'grok',
      name: 'Grok Bot',
      color: '#22d3ee',
      percentLeft: grokPct,
      valueText: grokPct !== null ? `${grokPct}%` : '--',
      subText: grokSub,
      resetText: grokReset,
      sourceStatus: grok ? 'Grok Bot 专属额度' : grokReset,
      sourceDesc: grok ? 'Grok Bot 专属额度' : '请检查 CodexBar 中的 Cursor 连接和 Grok Bot 专属额度',
    }],
    ['deepseek', {
      id: 'deepseek',
      name: 'DeepSeek',
      color: '#ffb340',
      percentLeft: null, valueText: '--', subText: '本地余额', resetText: '未连接',
      sourceStatus: '未连接', sourceDesc: '未读到 DeepSeek Harness 本地余额',
      ...balance,
    }],
  ]);

  const effectiveOrder = Array.isArray(order) && order.length ? order : DEFAULT_PLATFORM_ORDER;
  const result = [];
  for (const id of effectiveOrder) {
    if (cardMap.has(id)) {
      result.push(cardMap.get(id));
      cardMap.delete(id);
    }
  }
  for (const remaining of cardMap.values()) result.push(remaining);
  return result;
}

module.exports = {
  lookupCodexThreadTitle,
  parseJsonLines,
  parseCodexSession,
  parseClaudeSession,
  effectiveState,
  formatWindowLabel,
  readCodexBarSnapshot,
  readGeminiCli,
  refreshCodexBarSnapshotAsync,
  refreshCodexDirectAsync,
  refreshDirectQuotasAsync,
  buildUnifiedQuotaCards,
  isCodexBarOfflineItem,
  createAgentUsageMonitor,
};
