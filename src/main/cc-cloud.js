'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const v8 = require('node:v8');
const { ccHeading, clean, projectKey } = require('./notifications');

// CC Cloud 0.2.35 writes the events store to a Chromium LevelDB journal.
// Tail complete WriteBatches only. Never open the live database or copy its profile.
const block = 32768;
const maxBytes = 4 * 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0x82f63b78 : 0);
  return n;
});
function checksum(bytes) {
  let c = -1;
  for (const b of bytes) c = (c >>> 8) ^ crcTable[(c ^ b) & 255];
  c = ~c;
  return (((c >>> 15) | (c << 17)) + 0xa282ead8) >>> 0;
}

function readBatch(buf) {
  let i = 12;
  function field() {
    let length = 0;
    for (let shift = 0; shift <= 28 && i < buf.length; shift += 7) {
      const b = buf[i++];
      length += (b & 127) * 2 ** shift;
      if (!(b & 128) && length <= buf.length - i) {
        i += length;
        return buf.subarray(i - length, i);
      }
      if (!(b & 128)) break;
    }
    throw Error('Invalid batch');
  }
  const events = [];
  const count = buf.readUInt32LE(8);
  for (let n = 0; n < count; n++) {
    const tag = buf[i++];
    const key = field();
    if (!tag) continue;
    if (tag !== 1) throw Error('Invalid tag');
    const value = field();
    // One-byte database, object store and index ids. Ignore unsupported layouts.
    if (key[0] !== 0 || !key[1] || key[2] !== 3 || key[3] !== 1 || key[4] !== 4) continue;
    const header = value.indexOf(Buffer.from([255, 21, 254]));
    const start = header + 15;
    if (header < 1 || header > 10 || value[start] !== 255 || value[start+2] !== 111) continue;
    const data = value.subarray(start);
    if (!data.includes('sessionId') || !data.includes('sequence')) continue;
    try {
      const row = v8.deserialize(data);
      const e = row?.event;
      if (e?.sessionId && e.sessionId === row.sessionId && e.sequence === row.sequence && typeof e.payload?.type === 'string') {
        events.push({ db: key[1], event: e });
      }
    } catch { /* Unreadable data cannot establish a reply. */ }
  }
  if (i !== buf.length) throw Error('Unexpected batch size');
  return events;
}

function journal(bytes, offset = 0) {
  const events = [];
  let i = 0, committed = 0, chunks;
  while (i < bytes.length) {
    const left = block - (offset + i) % block;
    if (left < 7) { i += left; continue; }
    if (i + 7 > bytes.length) break;
    const size = bytes.readUInt16LE(i + 4), type = bytes[i + 6];
    const end = i + 7 + size;
    if (end > bytes.length) break;
    if (size + 7 > left || type < 1 || type > 4 ||
        checksum(bytes.subarray(i + 6, end)) !== bytes.readUInt32LE(i)) {
      throw Error('Invalid journal block');
    }
    const part = bytes.subarray(i + 7, end);
    if (type === 1 || type === 2) chunks = [];
    if (!chunks) throw Error('Missing journal fragment');
    chunks.push(part);
    i = end;
    if (type === 1 || type === 4) {
      events.push(...readBatch(chunks.length === 1 ? part : Buffer.concat(chunks)));
      committed = i;
      chunks = null;
    }
  }
  return { events, committed };
}

function tracker(since, includeQuestion = false) {
  const sessions = new Map();
  let db;
  return function processEvents(rows, now) {
    let changed = false;
    for (const row of rows) {
      const e = row.event, p = e.payload, time = Date.parse(e.createdAt);
      if (!Number.isFinite(time) || time < since || now - time > 90000 || time > now + 5000 ||
          !Number.isSafeInteger(e.sequence) || !e.runId || typeof e.sessionId !== 'string') continue;
      if (db !== row.db) {
        if (db !== undefined) changed = true;
        sessions.clear();
        db = row.db;
      }
      const id = e.sessionId;
      let s = sessions.get(id);
      if (s && e.sequence <= s.seq) continue;
      if (p.type === 'native.metrics' || p.type === 'native.capabilities') continue;
      if (!s || s.run !== e.runId || p.type === 'message.user') {
        s = { run: e.runId };
        sessions.set(id, s);
      }
      s.seq = e.sequence;
      s.at = now;
      if (p.type === 'message.user') {
        s.request = true;
        s.heading = ccHeading(e, id);
        s.projectKey = projectKey(e);
        if (includeQuestion && s.heading.startsWith('会话 #')) {
          const topic = clean(p.text, 16);
          if (topic) s.heading = '提问 · ' + topic;
        }
      }
      if (!s.request) continue;
      if (p.type === 'text.delta' && typeof p.text === 'string' && p.messageId) {
        if (s.sent === p.messageId) continue;
        s.text = ((s.message === p.messageId ? s.text : '') + p.text).slice(0, 512);
        s.message = p.messageId;
        s.textAt = time;
        if (time - s.idleAt > 5000) s.idle = false;
        s.ready = now + 3500;
      } else if (p.type === 'run.status' && (p.status === 'completed' ||
          (p.status === 'running' && p.activity === 'idle' && p.chat === true))) {
        // Idle can arrive directly before or after text. A tool or new turn invalidates it.
        s.idle = true;
        s.idleAt = time;
        s.ready = now + 3500;
      } else if (p.type === 'run.status' || p.type.startsWith('tool.') || p.type.startsWith('approval.') ||
          p.type === 'run.error' || (p.type === 'message.delivery' && p.status === 'failed')) {
        s.idle = false;
        s.text = '';
        if (['cancelled','failed'].includes(p.status) || p.type === 'run.error') s.request = false;
      }
    }
    const items = [];
    for (const [sessionId, s] of sessions) {
      if (now - s.at > 30 * 60000 || sessions.size > 128) { sessions.delete(sessionId); continue; }
      if (now - s.textAt > 90000) s.text = '';
      if (!s.idle || !s.text?.trim() || now < s.ready || s.sent === s.message) continue;
      s.sent = s.message;
      items.push({ type: 'reply', sessionId, turnId: s.message, title: s.text,
        project: s.heading, projectKey: s.projectKey, completedAt: s.textAt });
      s.text = '';
    }
    return { changed, items };
  };
}

function createCCReader(root = path.join(os.homedir(), 'Library/Application Support/CC Cloud'), includeQuestion = false) {
  const dir = path.join(root, 'IndexedDB', 'file__0.indexeddb.leveldb');
  let state;
  async function poll(now = Date.now()) {
    const prior = state;
    let file;
    try {
      const name = (await fs.readdir(dir)).filter(n => /^\d+\.log$/.test(n)).sort((a,b) => parseInt(b)-parseInt(a))[0];
      if (!name) throw Error('No journal');
      file = await fs.open(path.join(dir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = await file.stat();
      if (!stat.isFile()) throw Error('Invalid journal');
      const { ino, size } = stat;
      // Only check file metadata. A settings rewrite invalidates the current preview context.
      const account = await fs.stat(path.join(root, 'settings.json'));
      const identity = account.ino + ':' + account.mtimeMs;
      if (!prior || prior.identity !== identity || (size < prior.offset && ino === prior.ino)) {
        state = { ino, offset: size, identity, track: tracker(now, includeQuestion) };
        return { changed: !!prior, items: [], mode: 'waiting' };
      }
      const offset = ino === prior.ino ? prior.offset : 0;
      if (size - offset > maxBytes) throw Error('Oversize journal');
      let events = [], committed = 0;
      if (size > offset) {
        const bytes = Buffer.alloc(size - offset);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
        ({ events, committed } = journal(bytes.subarray(0, bytesRead), offset));
      }
      const current = await fs.stat(path.join(root, 'settings.json'));
      if (current.ino + ':' + current.mtimeMs !== identity) throw Error('Account changed');
      const result = prior.track(events, now);
      state = { ...prior, ino, offset: offset + committed, local: events.length > 0 || prior.local };
      return { ...result, mode: state.local ? 'local' : 'waiting' };
    } catch {
      state = null;
      return { changed: !!prior, items: [], mode: 'unavailable' };
    } finally { await file?.close().catch(() => {}); }
  }
  return { poll };
}

module.exports = { createCCReader, tracker, journal, checksum };
