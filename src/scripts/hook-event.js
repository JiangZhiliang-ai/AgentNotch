'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { ccHeading, background, eventKind, ids, resolveHost, canonical, projectKey } = require('../main/notifications');

function parents() {
  const list = [];
  let pid = process.ppid;
  for (let i = 0; i < 8 && pid > 1; i++) {
    try {
      const row = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'ppid=,comm='],
        { encoding: 'utf8', timeout: 200, stdio: ['ignore','pipe','ignore'] }).trim().match(/^(\d+)\s+(.+)$/);
      if (!row) break;
      list.push(row[2]);
      pid = Number(row[1]);
    } catch { break; }
  }
  return list;
}

// Resolve only the indicated thread, never the most recently active workspace.
function codexContext(sessionId, env) {
  if (!/^[a-zA-Z0-9-]{8,96}$/.test(sessionId)) return null;
  const root = path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  for (let offset = 0; offset < 7; offset++) {
    const date = new Date(Date.now() - offset * 86400000);
    const dir = path.join(root, String(date.getFullYear()), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0'));
    let fd;
    try {
      const name = fs.readdirSync(dir).find(f => f.startsWith('rollout-') && f.endsWith('-' + sessionId + '.jsonl'));
      if (!name) continue;
      fd = fs.openSync(path.join(dir, name), 'r');
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, 512 * 1024));
      const head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0)).split('\n')[0];
      const meta = JSON.parse(head).payload;
      if (meta.id !== sessionId) return null;
      const tail = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, size - buf.length));
      for (const line of tail.split('\n').reverse()) {
        if (!line.includes('"event_msg"')) continue;
        try {
          const r = JSON.parse(line);
          if (r.type === 'event_msg' && ['task_started','task_complete','turn_aborted'].includes(r.payload.type)) {
            return { meta, event: r.payload, timestamp: Date.parse(r.timestamp) };
          }
        } catch {}
      }
      return { meta };
    } catch {} finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  return null;
}

function buildHook(engine, p, env = process.env, ancestry, mode = 'hook') {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const status = eventKind(p);
  const event = p.hook_event_name || p.hookEventName || p.type;
  if (!status || !event || (mode === 'bridge' && !/^(agent-turn-complete|turn-ended|task_complete)$/i.test(event))) return null;
  const { sessionId, turnId } = ids(p);
  const ctx = engine === 'codex' ? codexContext(sessionId, env) : null;
  if (ctx && background(ctx.meta)) return null;
  const title = p['last-assistant-message'] || p.last_assistant_message ||
    (status === 'success' ? p.response : p.message || p.title);
  if (status === 'success') {
    if (typeof title !== 'string' || !title.trim()) return null;
    if ([title, p['input-messages'], p.input_messages].some(x => /<heartbeat>|<automation_id>/i.test(String(x)))) return null;
    if (ctx?.event) {
      // Stop can run before task_complete. The file watcher will deliver the final answer.
      if (ctx.event.type !== 'task_complete' || (turnId && turnId !== ctx.event.turn_id) ||
          Date.now() - ctx.timestamp > 90000 ||
          String(ctx.event.last_agent_message || '').trim() !== title.trim()) return null;
    }
  }
  const cwd = p.cwd || p.working_directory || ctx?.meta.cwd || process.cwd();
  const hostApp = resolveHost(engine, { ...p, cwd, originator: ctx?.meta.originator || p.originator },
    env, ancestry || parents());
  // Send only what the local UI needs. Never forward prompts or tool inputs.
  return {
    hostApp, engine: canonical(engine) || 'custom', status, title: typeof title === 'string' ? title.slice(0, 512) : '',
    project: hostApp === 'cc-cloud' ? ccHeading(p, sessionId, cwd) : p.project || path.basename(cwd), sessionId, turnId: turnId || ctx?.event?.turn_id || '',
    projectKey: projectKey({ ...p, cwd: p.cwd || p.working_directory || ctx?.meta.cwd }),
    completedAt: status === 'success' ? ctx?.timestamp : undefined,
    tool_use_id: p.tool_use_id,
  };
}

module.exports = { buildHook, codexContext };
