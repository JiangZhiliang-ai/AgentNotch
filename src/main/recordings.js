'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function recordingLibrary(dir, store, shell) {
  const list = () => store.getState().recordings;
  function fileFor(id) {
    const entry = list().find(r => r.id === id);
    if (!entry?.filePath || path.dirname(entry.filePath) !== dir ||
        !['.webm','.m4a'].some(ext => path.basename(entry.filePath) === id + ext)) return null;
    return entry.filePath;
  }
  function available(id) {
    const file = fileFor(id);
    try { return !!file && fs.lstatSync(file).isFile(); } catch { return false; }
  }
  return {
    save({ base64, durationSec, mimeType } = {}) {
      const audio = Buffer.from(String(base64 || ''), 'base64');
      if (!audio.length) return { ok:false };
      fs.mkdirSync(dir, { recursive:true });
      const id = 'rec-' + randomUUID();
      const ext = String(mimeType).includes('mp4') ? 'm4a' : 'webm';
      const filePath = path.join(dir, id + '.' + ext);
      const sec = Math.max(1, Math.round(Number(durationSec) || 1));
      const stamp = new Date().toLocaleString('sv-SE').replaceAll(':','-');
      const entry = {
        id, filePath, name:'录音 ' + stamp + '.' + ext, mimeType, createdAt:Date.now(),
        dur:[Math.floor(sec/60), sec%60].map(n => String(n).padStart(2,'0')).join(':'),
      };
      const recordings = [entry, ...list()];
      try {
        fs.writeFileSync(filePath, audio, { flag:'wx', mode:0o600 });
        store.update({ recordings });
      } catch (error) {
        if (error.code !== 'EEXIST') fs.rmSync(filePath, { force:true });
        throw error;
      }
      return { ok:true, recordings, entry };
    },
    read(id) {
      if (!available(id)) return '';
      const file = fileFor(id);
      const type = file.endsWith('.m4a') ? 'mp4' : 'webm';
      return 'data:audio/' + type + ';base64,' + fs.readFileSync(file).toString('base64');
    },
    transcript(id, text, incomplete = false) {
      if (typeof text !== 'string' || text.length > 500000 || !list().some(r=>r.id===id)) throw Error('Invalid transcript');
      const recordings = list().map(r=>r.id!==id ? r : {...r, transcript:text.trim(), incomplete:!!incomplete});
      store.update({recordings});
      return recordings;
    },
    reveal(id) {
      if (!available(id)) return false;
      shell.showItemInFolder(fileFor(id));
      return true;
    },
    async remove(id) {
      const file = fileFor(id);
      if (!file) throw Error('Unknown recording');
      let missing = false;
      try {
        if (!fs.lstatSync(file).isFile()) throw Error('Invalid recording file');
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        missing = true;
      }
      if (!missing) await shell.trashItem(file);
      const recordings = list().filter(r => r.id !== id);
      store.update({ recordings });
      return { recordings, missing };
    },
  };
}
module.exports = { recordingLibrary };
