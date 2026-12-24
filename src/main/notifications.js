'use strict';

// Host owns the icon and click target. Engine identifies the worker within it.
const path = require('node:path');
const policy = require('../shared/notification-policy');
const { createHash } = require('node:crypto');
const os = require('node:os');

const names = {
  timer: '专注计时', orca: 'Orca', codex: 'Codex', gpt: 'ChatGPT', claude: 'Claude', 'cc-cloud': 'CC Cloud',
  antigravity: 'Antigravity', gemini: 'Gemini', grok: 'Grok Bot', deepseek: 'DeepSeek Harness',
  cursor: 'Cursor', opencode: 'OpenCode', windsurf: 'Windsurf',
};
function canonical(value) {
  const key = String(value || '').toLowerCase().trim().replace(/\.app$/, '').replace(/[ _]+/g, '-');
  const alias = new Map([
    ['agy','antigravity'], ['orca-desktop','orca'], ['com.stablyai.orca','orca'], ['codex-desktop','codex'],
    ['com.openai.codex','codex'], ['chatgpt','gpt'], ['cccloud','cc-cloud'],
    ['grok-bot','grok'], ['grokbot','grok'], ['deepseek-harness','deepseek'], ['dsh','deepseek'],
    ['com.anysphere.sand','grok'], ['com.google.antigravity','antigravity'],
    ['io.github.ccbridge.cloud','cc-cloud'], ['com.google.geminimacos','gemini'],
    ['com.deepseek.dsh','deepseek'], ['com.anthropic.claudefordesktop','claude'],
  ]);
  return alias.get(key) || (Object.hasOwn(names, key) ? key : '');
}
function resolveHost(engine, p, env = {}, ancestors = []) {
  const origin = canonical(p.originator);
  const explicit = canonical(p.hostApp || p.target_app || p.targetApp);
  // Runtime originator and the nearest executable may both name a nested provider.
  // Only attribute to Orca from this event or its own process chain.
  const hosts = ancestors.map(cmd => {
    if (/(?:^|[/\\])orca-provider-exec(?:\.exe)?$/i.test(cmd)) return 'orca';
    if (/cc-bridge|\/cclaude\//i.test(cmd)) return 'cc-cloud';
    return canonical(String(cmd).match(/\/([^/]+)\.app\/Contents\//i)?.[1]);
  });
  if (origin === 'orca' || explicit === 'orca' || canonical(engine) === 'orca' ||
      canonical(p.app) === 'orca' || env.ORCA_AGENT_SESSION_ID || env.ORCA_PANE_KEY ||
      env.ORCA_AGENT_PANE || env.ORCA_AGENT_HOOK_PORT || env.ORCA_STRUCTURED_SESSION ||
      hosts.includes('orca')) return 'orca';
  if (explicit) return explicit;
  if (origin && origin !== 'codex') return origin;
  const wrapper = hosts.find(h => h && !['codex','claude','gpt'].includes(h));
  if (wrapper) return wrapper;
  const app = canonical(p.app);
  if (app && !(engine === 'codex' && app === 'gpt')) return app;
  if (engine === 'claude' && ([p.cwd, p.transcript_path, p.transcriptPath, p.working_directory]
      .some(v => /(?:^|\/)(?:cc[ _-]cloud|ccbridge)(?:\/|$)/i.test(String(v || ''))) ||
      Object.keys(env).some(k => /^CC_/i.test(k) && /cloud|bridge|cclaude/i.test(env[k])))) return 'cc-cloud';
  return origin || hosts.find(h => h === 'claude' || h === 'codex') || canonical(engine) || 'custom';
}

function background(p) {
  return Boolean(p.agent_id || p.agentId || p.subagent || p.parent_thread_id || p.parentThreadId ||
    p.source?.subagent || /subagent/i.test(String(p.source)) ||
    /^(?:automation|background|heartbeat|subagent)/i.test(String(p.thread_source || '')));
}
function eventKind(p) {
  const event = String(p.hook_event_name || p.hookEventName || p.type || '').toLowerCase().replace(/[-_ ]/g, '');
  if (background(p) || /^(commentary|analysis|progress)$/i.test(p.phase)) return '';
  if (['permissionrequest','permissionprompt'].includes(event)) return 'warning';
  if (['stopfailure','taskfailed','interrupt','turnaborted','taskerror'].includes(event)) return 'error';
  if (event && !['stop','agentturncomplete','taskcomplete','turnended','turncomplete','afteragent','completed','reply','badge'].includes(event)) return '';
  const status = String(p.status || 'success').toLowerCase();
  if (['error','fail','failed','interrupted'].includes(status)) return 'error';
  if (['permission','warn','warning','waiting'].includes(status)) return 'warning';
  if (event === 'reply' || event === 'badge' || status === 'info') return 'info';
  return ['success','done','complete','completed'].includes(status) ? 'success' : '';
}
function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const line = value.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').split(/\r?\n/).find(s => s.trim()) || '';
  const text = line.replace(/^[#>*_~\-\s]+/, '').replace(/[*_~\x60]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : text;
}
function ccHeading(p, sessionId, fallback = '') {
  const project = clean(p.projectName || p.project_name || p.project ||
    path.basename(String(p.projectPath || p.project_path || fallback)), 44)
    .replace(/^([01]\d|2[0-3])([0-5]\d)[0-5]\d$/, '临时对话 · $1:$2');
  const title = clean(p.sessionTitle || p.session_title, 30);
  const label = [...new Set([project, title].filter(Boolean))].join(' · ');
  return label || (/^[a-z0-9-]{6,96}$/i.test(sessionId || '') ? '会话 #' + sessionId.slice(0, 6) : 'CC Cloud');
}
function ids(p) {
  return {
    sessionId: String(p['thread-id'] || p.thread_id || p.threadId || p.session_id || p.sessionId || ''),
    turnId: String(p['turn-id'] || p.turn_id || p.turnId || ''),
  };
}
// The hook and the file watcher must agree even for two folders with the
// same basename. The hook sends a digest, never the full working directory.
function projectKey(p) {
  const field = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
  const id = field(p.projectId || p.project_id);
  if (id) return 'id:' + id;
  const dir = field(p.projectPath || p.project_path || p.cwd || p.working_directory);
  if (dir && path.isAbsolute(dir)) {
    const full = path.resolve(dir);
    if (full === '/' || full === os.homedir() || full === '/tmp') return '';
    return 'dir:' + createHash('sha256').update(full).digest('hex');
  }
  const label = field(p.projectName || p.project_name || p.project);
  return label ? 'name:' + label : '';
}

// Keep grouping metadata out of renderer messages and history exports.
const resultInfo = new WeakMap();
function sameResultGroup(a,b) {
  const x = resultInfo.get(a), y = resultInfo.get(b);
  if (!x || !y || a.source !== b.source) return false;
  // Orca can run several conversations in the same worktree.
  if (a.source === 'orca' && (x.session || y.session)) {
    return x.session === y.session && (a.status === 'error') === (b.status === 'error');
  }
  if (x.session && x.session === y.session) return true;
  return Boolean(x.project && x.project === y.project);
}
function mergeResult(item, history, queue, active, popup = () => true) {
  const matches = old => sameResultGroup(item,old);

  const newer = old => matches(old) && old.completedAt > item.completedAt;
  if (newer(active) || queue.some(newer) || history.some(newer)) return null;
  const pending = queue.filter(old => !matches(old));
  const display = popup(pending);
  const replaceActive = display && matches(active);
  if (display && !replaceActive) pending.push(item);
  if (pending.length > 5) {
    const expendable = pending.findIndex(old => !policy.urgent(old));
    pending.splice(Math.max(0, expendable), 1);
  }
  return {
    replaceActive,
    history: [item, ...history.filter(old => !matches(old))].slice(0,20),
    queue: pending.slice(-5),
  };
}

function createNormalizer(now = Date.now) {
  const recent = new Map();
  return (p, declared, settings = {}) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    const status = eventKind(p);
    if (!status) return null;
    const engine = canonical(p.engine) || canonical(declared) || 'custom';
    const source = resolveHost(canonical(declared) || engine, p);
    if (['disabled','ignore'].includes(policy.mode(settings, source))) return null;
    // A generic activity message is not a final answer from an agent.
    const text = p.last_assistant_message || p['last-assistant-message'] || p.title ||
      (status !== 'success' || !['codex','claude'].includes(engine) ? p.message : '');
    const title = clean(text, 84) || (status === 'warning' ? '等待操作确认' : status === 'error' ? '任务中断或失败' : '');
    if (!title || /<heartbeat>|<automation_id>/i.test(String(text))) return null;
    const cwd = String(p.cwd || p.working_directory || '');
    let project = clean(p.project || path.basename(cwd), 44);
    const { sessionId, turnId } = ids(p);
    if (source === 'cc-cloud') project = clean(ccHeading(p, sessionId, cwd), 44);
    const at = now();
    const group = typeof p.projectKey === 'string' ? p.projectKey : projectKey(p);
    const prefix = [source, engine, status, sessionId, sessionId ? '' : group];
    const stable = turnId && status !== 'warning';
    const key = JSON.stringify([...prefix, stable ? turnId : [turnId, title, sessionId ? '' : cwd || project, p.tool_use_id]]);
    for (const [k, v] of recent) if (v.until <= at) recent.delete(k);
    if (recent.has(key)) return null;
    // An older hook may omit turn_id. Do not collapse two known distinct turns.
    const fallback = sessionId ? JSON.stringify([...prefix, title]) : '';
    if (sessionId && [...recent.values()].some(v => v.fallback === fallback &&
        at - v.at < 10000 && v.stable !== Boolean(stable))) return null;
    // An embedded Claude hook may also report the reply indexed by CC Cloud.
    const ccReply = source === 'cc-cloud' && sessionId && ['info', 'success'].includes(status)
      ? JSON.stringify([sessionId, title]) : '';
    if (ccReply && [...recent.values()].some(v => v.ccReply === ccReply && v.status !== status && at - v.at < 12000)) return null;
    recent.set(key, { ccReply, status, fallback, at, stable: Boolean(stable), until: at + (stable ? 300000 : ccReply ? 12000 : 3500) });
    if (recent.size > 512) recent.delete(recent.keys().next().value);
    const item = {
      eventId: at.toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      source, engine, status, title, project, sessionTitle: clean(p.sessionTitle || p.session_title, 56),
      detail: clean(p.detail || p.summary, 90),
      badgeCount: Number(p.badgeCount) > 0 ? Number(p.badgeCount) : undefined,
      isMinimal: p.isMinimal === true,
      completedAt: Number.isFinite(p.completedAt) && p.completedAt > 0 && p.completedAt <= at + 5000 ? p.completedAt : at,
      isReply: p.type === 'reply', isBadge: p.type === 'badge',
    };
    // Permission prompts, badge counts and focus timers are not project results.
    if (status !== 'warning' && !item.isBadge && !item.isMinimal && !['timer','custom'].includes(source)) {
      resultInfo.set(item, { project: group, session: sessionId });
    }
    return item;
  };
}

function badgeDelta(previous, stdout) {
  const m = String(stdout).match(/"label"\s*=\s*"(\d*\+?)"/);
  const count = m ? parseInt(m[1], 10) || 0 : /"StatusLabel"\s*=\s*\[\s*NULL\s*\]/.test(stdout) ? 0 : null;
  return { count, delta: previous != null && count > previous ? count - previous : 0 };
}
module.exports = { ccHeading, clean, canonical, names, resolveHost, background, eventKind, ids, createNormalizer, badgeDelta, projectKey, mergeResult };
