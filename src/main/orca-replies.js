'use strict';

// Orca owns the chat. A provider's activity, quota or Dock badge does not
// establish that a user-facing turn finished. Never scan message text for IDs.
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { clean, names, ids, canonical } = require('./notifications');
const run = promisify(execFile);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const file = path.join(os.homedir(), 'Library/Application Support/orca/agent-session-domain.db');

// Only the most recent visible root turn of an open, local Google chat.
// Never select prompts, credentials, tool calls or the journal payload.
function readHeads(filename = file) {
  const db = new (require('node:sqlite').DatabaseSync)(filename, { readOnly:true, timeout:0 });
  try {
    return db.prepare(`
      SELECT r.session_id AS session, r.adopted_native_id AS native,
             json_extract(r.record_json,'$.provider') AS engine, c.workspace_id AS workspace,
             j.turn_id AS turn, j.turn_completed_at AS at, j.lifecycle_state AS state,
             j.unverified_end AS unverified, j.live_work AS live
      FROM (SELECT DISTINCT session_id FROM agent_session_tabs) t
      JOIN agent_session_records r USING(session_id)
      JOIN journal_chat_state c USING(session_id)
      JOIN journal_items j ON j.rowid=(
        SELECT i.rowid FROM journal_items i
        WHERE i.session_id=t.session_id AND i.epoch=c.epoch AND i.hidden=0
          AND i.turn_marker=1 AND i.root=1 AND i.subagent_row=0 AND i.kind='turn'
        ORDER BY i.ordinal DESC LIMIT 1)
      WHERE json_extract(r.record_json,'$.location.executionHostId')='local'
        AND json_extract(r.record_json,'$.provider') IN ('antigravity','gemini')
    `).all();
  } finally { db.close(); }
}

async function showChat(id) {
  if (!uuid.test(id)) return null;
  const {stdout} = await run('/Applications/Orca.app/Contents/Resources/bin/orca',
    ['agent','show','orca_session_id:'+id,'--environment','local','--json'],
    { timeout:3500, maxBuffer:512*1024 });
  const places = JSON.parse(stdout)?.result?.places;
  return places?.length === 1 ? places[0] : null;
}

function createOrcaReader({ read = readHeads, show = showChat, now = Date.now } = {}) {
  const since = now();
  const seen = new Map();
  let busy = false;
  function eligible(h) {
    return uuid.test(h.session) && h.turn && h.workspace && h.state === 'completed' &&
      !h.unverified && !h.live && h.at > since && h.at <= now() + 1000 && now()-h.at <= 90000;
  }
  async function poll() {
    if (busy) return [];
    busy = true;
    try {
      const heads = read();
      for (const id of seen.keys()) if (!heads.some(h => h.session === id)) seen.delete(id);
      const items = [];
      for (const h of heads.sort((a,b) => a.at-b.at)) {
        if (!eligible(h) || seen.get(h.session) === h.turn) continue;
        try {
          const place = await show(h.session);
          if (!place || place.kind !== 'chat' || place.hostId !== 'local' || place.state !== 'done' ||
              place.orcaSessionId !== h.session || place.worktreeId !== h.workspace ||
              place.agent !== h.engine || !Number.isFinite(place.updatedAt) ||
              Math.abs(place.updatedAt-h.at) > 5000) continue;
          const latest = read().find(row => row.session === h.session);
          if (!latest || latest.turn !== h.turn || latest.engine !== h.engine ||
              latest.workspace !== h.workspace || !eligible(latest)) continue;
          seen.set(h.session, h.turn);
          items.push({hostApp:'orca', engine:h.engine, type:'reply',
            sessionId:h.native || h.session, turnId:h.turn, completedAt:h.at,
            projectId:h.workspace, sessionTitle:clean(place.title,56),
            title:clean(place.lastAssistantMessage,84) || names[h.engine]+' 已完成'});
        } catch { /* A sleeping, closed or updating Orca must not launch the provider. */ }
      }
      return items;
    } catch { return []; }
    finally { busy = false; }
  }
  // Also handle a provider hook received for this exact Orca turn. A project
  // name, concurrent activity or even a resumed native session alone is insufficient.
  function owns(payload, declared) {
    const engine = canonical(payload?.engine) || canonical(declared);
    if (!['antigravity','gemini'].includes(engine) || !payload || payload.type==='badge') return false;
    const {sessionId,turnId} = ids(payload);
    if (!sessionId || !turnId) return false;
    try {
      return read().some(h => h.engine === engine && h.turn === turnId &&
        (h.session === sessionId || h.native === sessionId));
    } catch { return false; }
  }
  return {poll, owns};
}
module.exports = {createOrcaReader, readHeads, showChat};
