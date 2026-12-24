'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

// Grok Bot desktop stores local JSON slices with base32 filenames.
function sliceName(file) {
  if (!/^[a-z2-7]+\.blob$/.test(file)) return '';
  let bits = 0, buf = 0, result = '';
  for (const char of file.slice(0,-5)) {
    buf = (buf << 5) | 'abcdefghijklmnopqrstuvwxyz234567'.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      result += String.fromCharCode((buf >>> bits) & 255);
    }
  }
  return result;
}

function replies(value) {
  if (!Array.isArray(value?.entries)) return [];
  const userRequests = new Set();
  const found = new Map();
  for (const e of value.entries) {
    if (!e?.requestId || !e.id || !Number.isFinite(e.timestampMs)) continue;
    if (e.kind === 'message' && e.role === 'user') {
      userRequests.add(e.requestId);
      continue;
    }
    if (!userRequests.has(e.requestId) || e.isStreaming) continue;
    let text;
    if (e.kind === 'message' && e.role === 'assistant' && e.isStreaming === false) text = e.content;
    if (e.kind === 'send-message' && e.message?.type === 'text') text = e.message.content;
    if (typeof text !== 'string' || !text.trim()) continue;
    found.set(e.requestId, { id: e.id, timestamp: e.timestampMs, title: text.trim().slice(0, 512) });
  }
  return [...found.values()];
}

async function readSlice(file) {
  const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
  return parsed?.schemaVersion === 1 ? parsed.value : null;
}

function createGrokReader(root = path.join(os.homedir(), 'Library/Application Support/Grok Bot/sand-client-persistence')) {
  let slot, since, lastRead = 0;
  const versions = new Map(), pending = new Map(), seen = new Map();
  function reset() {
    slot = since = undefined;
    versions.clear();
    pending.clear();
    seen.clear();
    lastRead = 0;
  }
  async function poll(now = Date.now()) {
    try {
      const files = (await fs.readdir(root, { withFileTypes: true })).filter(f => f.isFile())
        .map(f => ({ key: sliceName(f.name), file: path.join(root, f.name) }));
      const meta = files.find(f => f.key === 'sand.client.slice.client-meta.account-slot');
      if (!meta) throw new Error('No active slot');
      const current = await readSlice(meta.file);
      if (!current || typeof current !== 'string') throw new Error('Unsupported account slot');
      const changed = current !== slot;
      if (changed) {
        reset();
        slot = current;
        since = now;
      }
      const account = 'sand.client.slice.account.' + encodeURIComponent(current);
      const prefix = account + '.transcript.replicas.';
      const roster = files.find(f => f.key === account + '.roster.last-roster');
      const replicas = files.filter(f => f.key.startsWith(prefix));
      for (const { file } of replicas) {
        try {
          const stat = await fs.stat(file);
          const version = stat.mtimeMs + ':' + stat.size;
          if (stat.size > 8 * 1024 * 1024 || stat.mtimeMs < since || version === versions.get(file)) continue;
          const value = await readSlice(file);
          if (!value) continue;
          for (const reply of replies(value)) {
            if (reply.timestamp < since || now - reply.timestamp > 90000 ||
                reply.timestamp > now + 5000 || seen.has(reply.id)) continue;
            seen.set(reply.id, now);
            const prev = pending.get(file);
            if (!prev || reply.timestamp >= prev.timestamp) pending.set(file, { ...reply, ready: now + 2000 });
          }
          versions.set(file, version);
        } catch { /* A partial write is retried on the next poll. */ }
      }
      if (await readSlice(meta.file) !== slot) throw new Error('Account changed');
      const items = [];
      for (const [file, item] of pending) {
        if (now < item.ready) continue;
        pending.delete(file);
        const replica = replicas.find(r => r.file === file);
        if (now - item.timestamp > 90000 || !replica) continue;
        const reply = { type: 'reply', turnId: item.id, title: item.title, project: 'Grok Bot' };
        const id = replica.key.slice(prefix.length);
        reply.projectKey = 'bot:' + id;
        reply.completedAt = item.timestamp;
        if (roster) {
          const currentBot = async () => {
            if (current !== slot || await readSlice(meta.file) !== current) return null;
            const row = (await readSlice(roster.file))?.rows?.find(r => r.id === id);
            return row && !row.isRemovedFromSidebar && current === slot ? row : null;
          };
          try {
            const bot = await currentBot();
            if (bot) {
              reply.sessionId = id;
              reply.project = bot.name || bot.title || reply.project;
              reply.isCurrentBot = async () => Boolean(await currentBot());
            }
          } catch { /* A missing or changing roster only disables navigation. */ }
        }
        items.push(reply);
      }
      for (const [id, at] of seen) if (now - at > 100000) seen.delete(id);
      if (slot !== current || await readSlice(meta.file) !== current) throw new Error('Account changed');
      if (items.length) lastRead = now;
      return { items, changed, available: replicas.length > 0, replying: pending.size > 0 || (lastRead && now - lastRead < 10000) };
    } catch {
      const changed = Boolean(slot);
      reset();
      return { items: [], changed, available: false, replying: false };
    }
  }
  return { poll, reset };
}
module.exports = { createGrokReader, replies, sliceName };
