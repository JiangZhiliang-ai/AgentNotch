'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { imageFiles } = require('./clipboard');

const DAY = 86400000;
const LIMITS = [100, 250, 500, 1000, 2000, 5000, 10000];
function limits(settings) {
  const { clipDays, clipMB } = settings;
  return {
    clipDays: Number.isInteger(clipDays) && clipDays >= 14 && clipDays <= 30 ? clipDays : 14,
    clipMB: LIMITS.includes(clipMB) ? clipMB : 1000,
  };
}

// Entries are newest first. Prefer evicting ordinary records, then the oldest favorites.
function planRetention(clips, settings, sizeOf, incoming = null) {
  const { clipDays, clipMB } = limits(settings);
  const cutoff = Date.now() - clipDays * DAY;
  const max = clipMB * 1000000;
  const expired = new Set();
  const ordinary = [], favorites = [];
  let bytes = 0;
  for (const clip of clips) {
    if (!clip.fav && !(Number(clip.createdAt) >= cutoff)) {
      expired.add(clip);
      continue;
    }
    const size = sizeOf(clip);
    if (size > max) {
      if (clip === incoming) return null;
      expired.add(clip);
      continue;
    }
    bytes += size;
    if (clip !== incoming) (clip.fav ? favorites : ordinary).push([clip,size]);
  }
  while (clips.length - expired.size > 2000 || bytes > max) {
    const [clip,size] = ordinary.pop() || favorites.pop();
    expired.add(clip);
    bytes -= size;
  }
  return { clips:clips.filter(c => !expired.has(c)), bytes, removed:expired.size,
    favorites:[...expired].filter(c=>c.fav).length };
}

const DEFAULT_STATE = {
  bentoOrder: ['todo', 'clip', 'notes', 'timer', 'recorder', 'commands'],
  bentoSizes: {
    todo: 'medium',
    clip: 'medium',
    notes: 'medium',
    timer: 'medium',
    recorder: 'medium',
    commands: 'medium',
  },
  bentoHidden: [],
  rows: [
    { h: 146, items: [{ id: 'ai', w: 100, visible: true }] },
    { h: 158, items: [{ id: 'todo', w: 36, visible: true }, { id: 'clip', w: 32, visible: true }, { id: 'notes', w: 32, visible: true }] },
    { h: 128, items: [{ id: 'timer', w: 32, visible: true }, { id: 'recorder', w: 32, visible: true }, { id: 'commands', w: 36, visible: true }] },
  ],
  layout: [
    { id: 'ai', cols: 6, height: 146, visible: true },
    { id: 'todo', cols: 2, height: 158, visible: true },
    { id: 'clip', cols: 2, height: 158, visible: true },
    { id: 'notes', cols: 2, height: 158, visible: true },
    { id: 'timer', cols: 2, height: 128, visible: true },
    { id: 'recorder', cols: 2, height: 128, visible: true },
    { id: 'commands', cols: 2, height: 128, visible: true },
  ],
  platformOrder: ['codex', 'deepseek', 'antigravity', 'gemini', 'grok'],
  folders: [],
  todos: [],
  scratchNote: '',
  scratchImages: [],
  notes: [],
  clips: [],
  commands: [
    { id: 'cmd-1', text: '帮我检查这段代码的边界条件和潜在 Bug', createdAt: Date.now() },
    { id: 'cmd-2', text: '把以上结论整理成 3 条能直接拍板的方案', createdAt: Date.now() },
  ],
  recordings: [],
  settings: {
    alertDurationMs: 3500,
    notificationModes: {},
    resumeLastPage: false,
    contentProtection: false,
    autoRefreshQuota: true,
    orcaNotifyEnabled: true,
    orcaGooglePreview: false,
    grokReplyPreview: false,
    ccCloudNotifyEnabled: true,
    ccCloudReplyPreview: false,
    ccCloudQuestionPreview: false,
    clipWatchEnabled: true,
    clipSourceEnabled: true,
    ...limits({}),
    timerDefaultMinutes: 10,
    timerColor: '#facc15',
    noteFontSize: 12.5,
    noteColor: '#e2e8f0',
  },
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function createStore(filePath) {
  const originals = imageFiles(path.join(path.dirname(filePath),'clipboard-images'));
  let state = clone(DEFAULT_STATE);

  function load() {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          state = {
            ...clone(DEFAULT_STATE),
            ...parsed,
            settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
          };
          // Retire untouched empty presets only. An occupied preset becomes a normal board.
          const presets = { ai: 'AI 跟进', work: '工作', life: '生活' };
          if (!Array.isArray(state.todos)) state.todos = [];
          if (!Array.isArray(state.folders)) state.folders = [];
          const occupied = new Set(state.todos.map(t => t.folder));
          state.folders = state.folders.filter(f =>
            !(f.system === true && presets[f.id] === f.name && !occupied.has(f.id))
          ).map(f => f.system ? { ...f, system: false } : f);
          // Ensure newly added default modules (e.g. 'todo') appear for upgrading users
          if (Array.isArray(state.layout)) {
            const existing = new Set(state.layout.map((item) => item && item.id));
            for (const def of DEFAULT_STATE.layout) {
              if (!existing.has(def.id)) {
                state.layout.splice(1, 0, clone(def));
              }
            }
          }
        }
      }
    } catch {
      state = clone(DEFAULT_STATE);
    }
    return state;
  }

  function save(next = state) {
    const temp = filePath + '.' + process.pid + '.tmp';
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
      fs.renameSync(temp, filePath);
    } finally { fs.rmSync(temp, { force: true }); }
  }

  function commit(next) {
    const prev = state;
    save(next);
    state = next;
    if (prev.clips !== next.clips) {
      const keep = new Set(next.clips.map(c => c.id));
      for (const c of prev.clips) {
        if (c.type === 'image' && !keep.has(c.id)) {
          try { originals.remove(c.id); }
          catch { console.warn('AgentNotch: clipboard image cleanup failed'); }
        }
      }
    }
  }
  const sizes = new WeakMap();
  function sizeOf(clip) {
    if (!sizes.has(clip)) {
      const pngBytes = clip.type === 'image' ? originals.size(clip.id) : 0;
      sizes.set(clip, Buffer.byteLength(JSON.stringify(clip, null, 2)) + pngBytes);
    }
    return sizes.get(clip);
  }
  function retained(clips, png) {
    const fresh = clips[0];
    sizes.set(fresh, Buffer.byteLength(JSON.stringify(fresh, null, 2)) + (png?.length || 0));
    return planRetention(clips, state.settings, sizeOf, fresh)?.clips;
  }
  function expireClips() {
    sizesForRefresh();
    const { clips, removed } = planRetention(state.clips, state.settings, sizeOf);
    if (!removed) return false;
    commit({...state,clips});
    return true;
  }
  function sizesForRefresh() {
    for (const clip of state.clips) if (clip.type === 'image') sizes.delete(clip);
  }
  function clipUsage() {
    return state.clips.reduce((sum,c) => sum + sizeOf(c), 0);
  }
  function changeLimits(input, confirmation) {
    const next = limits(input);
    if (next.clipDays !== input.clipDays || next.clipMB !== input.clipMB) throw Error('Invalid limits');
    sizesForRefresh();
    const { clips, removed, favorites } = planRetention(state.clips, next, sizeOf);
    if (removed) {
      const signature = require('node:crypto').createHash('sha256')
        .update(JSON.stringify([next, state.clips.map(c=>c.id), clips.map(c=>c.id)])).digest('hex');
      if (signature !== confirmation) return { removed, favorites, confirmation:signature };
    }
    commit({...state, settings:{...state.settings,...next}, clips});
    return { settings:next, clips:state.clips, bytes:clipUsage() };
  }

  load();
  Object.assign(state.settings, limits(state.settings));
  state.clips = Array.isArray(state.clips) ? state.clips.filter(c => c && typeof c === 'object') : [];
  for (const c of state.clips) {
    if (c.type === 'image') c.original = originals.has(c.id);
  }
  return {
    originals, expireClips, clipUsage, changeLimits,
    getState: () => state,
    update: (patch) => {
      if (!patch || typeof patch !== 'object') return state;
      const next = {
        ...state,
        ...patch,
        settings: patch.settings ? { ...state.settings, ...patch.settings } : state.settings,
      };
      commit(next);
      return state;
    },
    resetLayout: () => {
      state.layout = clone(DEFAULT_STATE.layout);
      save();
      return state.layout;
    },
    addClip: (entry, png) => {
      if (!entry) return state.clips;
      const origin = {
        createdAt: entry.createdAt || Date.now(),
        observedChange: Boolean(entry.observedChange),
        sourceApp: entry.sourceApp || '',
        sourceUrl: entry.sourceUrl || '',
      };
      const id = 'clip-' + require('node:crypto').randomUUID();
      if (entry.type === 'image' && (entry.imageUrl || entry.imagePath)) {
        const fp = String(entry.fingerprint || (entry.imageUrl ? entry.imageUrl.slice(-64) : entry.imagePath));
        const clips = retained([
          {
            id,
            type: 'image',
            ...origin,
            fav: Boolean(entry.fav),
            text: entry.text || `[截图] ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
            imageUrl: entry.imageUrl || '',
            original: Boolean(png),
            fingerprint: fp,
          },
          ...state.clips.filter((c) => c.fingerprint !== fp),
        ],png);
        if (!clips) return null;
        if (png) originals.put(id,png);
        try { commit({...state,clips}); }
        catch (err) {
          if (png) originals.remove(id);
          throw err;
        }
        return state.clips;
      }
      if (!entry.text) return state.clips;
      const text = String(entry.text);
      if (!text.trim()) return state.clips;
      const previous = state.clips.find(c=>c.type!=='image' && c.text===text);
      const clips = retained([
        {
          id,
          ...(previous?.organization ? {organization:previous.organization} : {}),
          type: entry.type || 'text',
          ...origin,
          fav: Boolean(entry.fav),
          text,
        },
        ...state.clips.filter((c) => c.type === 'image' || c.text !== text),
      ]);
      if (!clips) return null;
      commit({...state,clips});
      return state.clips;
    },
  };
}

module.exports = { createStore, DEFAULT_STATE, planRetention };
