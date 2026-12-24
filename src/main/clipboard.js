'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const digest = buf => crypto.createHash('sha256').update(buf).digest('hex');
const pngHeader = Buffer.from([137,80,78,71,13,10,26,10]);
function imageFiles(dir) {
  // The renderer supplies only a record id, never a filesystem path.
  function location(id) {
    if (!/^clip-[a-z0-9-]{4,90}$/i.test(id)) throw Error('Invalid clip id');
    return path.join(dir, id + '.png');
  }
  function has(id) {
    try { return fs.lstatSync(location(id)).isFile(); } catch { return false; }
  }
  function put(id, bytes) {
    if (!Buffer.isBuffer(bytes) || !bytes.subarray(0,8).equals(pngHeader)) throw Error('Invalid PNG');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = location(id);
    const tmp = file + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp,{force:true}); }
  }
  function read(id) {
    if (!has(id)) return null;
    return fs.readFileSync(location(id));
  }
  function remove(id) {
    if (has(id)) fs.unlinkSync(location(id));
  }
  function size(id) {
    try {
      const info = fs.lstatSync(location(id));
      return info.isFile() ? info.size : 0;
    } catch { return 0; }
  }
  return { has, put, read, remove, size };
}

function sourceAddress(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) return '';
    url.username = url.password = url.search = url.hash = '';
    return url.href.length <= 4096 ? url.href : '';
  } catch { return ''; }
}

// Electron 44 uses asynchronous ClipboardItem objects. Older runtimes provide nativeImage methods.
function createClipboard({ clipboard, ClipboardItem, nativeImage }, store, publish) {
  const modern = typeof ClipboardItem === 'function' && typeof clipboard.read === 'function';
  const enabled = () => store.getState().settings.clipWatchEnabled;
  let busy = false, writing = false, generation = 0;
  let last = '', ownWriteUntil = 0;
  async function snapshot() {
    if (modern) {
      const items = await clipboard.read();
      const item = items.find(x => x.types.includes('image/png'));
      if (item) {
        const blob = await item.getType('image/png');
        return { png:Buffer.from(await blob.arrayBuffer()) };
      }
    } else {
      const img = clipboard.readImage();
      if (!img.isEmpty()) return { png:img.toPNG() };
    }
    return { text:await clipboard.readText() };
  }

  function decode(bytes) {
    const img = nativeImage.createFromBuffer(bytes);
    if (img.isEmpty()) throw Error('Invalid clipboard image');
    return img;
  }
  async function poll(sourceApp = '', changed = false, metadata = {}, current = () => true) {
    if (busy || writing || !enabled()) return;
    const before = generation;
    const now = Date.now();
    const observed = changed && Number.isSafeInteger(metadata.observed) &&
      metadata.observed > 0 && metadata.observed <= now ? metadata.observed : now;
    const allowSource = changed && store.getState().settings.clipSourceEnabled;
    const origin = {
      createdAt:observed,
      observedChange:changed,
      sourceApp:allowSource ? sourceApp : '',
      sourceUrl:allowSource ? sourceAddress(metadata.address) : '',
    };
    busy = true;
    try {
      const { png, text } = await snapshot();
      if (before !== generation || !enabled() || !current()) return;
      const repeat = changed && Date.now() >= ownWriteUntil;
      if (png) {
        const signature = digest(png);
        if (last === signature && !repeat) return;
        if (!last && !changed && store.getState().clips.some(c=>c.fingerprint === signature && store.originals.has(c.id))) {
          last = signature;
          return;
        }
        const img = decode(png);
        const {width,height} = img.getSize();
        const thumb = width > 640 ? img.resize({width:640}) : img;
        const entry = { type:'image', ...origin, text:'[截图] ' + width + '×' + height,
          fingerprint:signature, imageUrl:'data:image/jpeg;base64,' + thumb.toJPEG(78).toString('base64') };
        const newest = store.getState().clips[0];
        if (repeat || newest?.fingerprint !== signature || !store.originals.has(newest.id)) publish(store.addClip(entry,png));
        last = signature;
      } else if (text?.trim() && text.length <= 50000 && !/\bsk-[a-zA-Z0-9_-]{8,}/i.test(text)) {
        const signature = 'text:' + digest(text);
        if (signature === last && !repeat) return;
        if (!last && !changed && store.getState().clips.some(c=>c.type === 'text' && c.text === text)) {
          last = signature;
          return;
        }
        const newest = store.getState().clips[0];
        if (repeat || newest?.type !== 'text' || newest.text !== text) {
          const fav=/^https?:\/\//i.test(text.trim());
          const fresh = changed && fav && !store.getState().clips.some(c=>c.text===text);
          const clips = store.addClip({type:'text',text,...origin,fav});
          publish(clips, fresh ? clips?.[0]?.id : undefined);
        }
        last = signature;
      } else last = '';
    } finally { busy = false; }
  }
  async function write({text,png}) {
    writing = true;
    generation++;
    try {
      if (png) {
        const img = decode(png);
        if (modern) {
          const data = new Blob([png],{type:'image/png'});
          await clipboard.write([new ClipboardItem({'image/png':data})]);
        } else await clipboard.writeImage(img);
        const actual = (await snapshot()).png;
        if (!actual) return false;
        if (!png.equals(actual)) {
          const other = decode(actual);
          const size = img.getSize(), target = other.getSize();
          if (size.width !== target.width || size.height !== target.height ||
              !img.toBitmap().equals(other.toBitmap())) return false;
        }
        last = digest(actual);
      } else {
        if (typeof text !== 'string' || !text.length) return false;
        await clipboard.writeText(text);
        if (await clipboard.readText() !== text) return false;
        last = 'text:' + digest(text);
      }
      ownWriteUntil = Date.now() + 800;
      return true;
    } finally { writing = false; }
  }
  let queue = Promise.resolve();
  function send(data) {
    queue = queue.then(() => write(data)).catch(() => false);
    return queue;
  }
  async function copy(id) {
    const clip = store.getState().clips.find(c => c.id === id);
    if (!clip) return 'missing';
    if (clip.type !== 'image') return await send({text:clip.text}) ? 'text' : 'failed';
    try {
      const original = store.originals.read(id);
      if (original) return await send({png:original}) ? 'original' : 'failed';
      if (!clip.imageUrl) return 'missing';
      const preview = nativeImage.createFromDataURL(clip.imageUrl);
      if (preview.isEmpty()) return 'missing';
      return await send({png:preview.toPNG()}) ? 'preview' : 'failed';
    } catch { return 'failed'; }
  }
  return { poll, copy, copyText:text => send({text}), reset:()=>{ generation++; last=''; } };
}
module.exports = { imageFiles, createClipboard, sourceAddress };
