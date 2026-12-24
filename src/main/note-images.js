'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const validId = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
function references(state) {
  const ids = new Set();
  function add(images) {
    if (Array.isArray(images)) for (const image of images) if (validId(image?.id)) ids.add(image.id);
  }
  add(state.scratchImages);
  for (const note of state.notes || []) add(note.images);
  return ids;
}

function createNoteImages(root, nativeImage, getState) {
  const dir = path.join(root, 'note-images');
  const staged = new Set();
  const file = (id,small) => path.join(dir,id + (small ? '.thumb.png' : '.png'));
  const tooLarge = '单张图片最多 24 MB、3200 万像素';
  function remove(id) {
    for (const small of [true,false]) {
      try { fs.rmSync(file(id,small),{force:true}); }
      catch { console.warn('AgentNotch: failed to remove note image'); }
    }
    staged.delete(id);
  }
  function stage(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 24*1024*1024) return {error:tooLarge};
    const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.length);
    if (png.length < 33 || png.readUInt32BE(0)!==0x89504e47 || png.toString('ascii',12,16)!=='IHDR')
      return {error:'无法读取图片，请重新复制'};
    const w=png.readUInt32BE(16),h=png.readUInt32BE(20);
    if (!w || !h || w*h>32000000 || Math.max(w,h)>32768) return {error:tooLarge};
    const image=nativeImage.createFromBuffer(png);
    if (image.isEmpty()) return {error:'图片无法解码'};
    const id=randomUUID();
    try {
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.writeFileSync(file(id),png,{flag:'wx',mode:0o600});
      if (Math.max(w,h)>960) {
        const thumb=image.resize(w>=h ? {width:960} : {height:960});
        fs.writeFileSync(file(id,true),thumb.toPNG(),{flag:'wx',mode:0o600});
      }
      staged.add(id);
      return {id,w,h};
    } catch {
      remove(id);
      return {error:'图片未保存，请检查磁盘空间和权限'};
    }
  }
  function read(id,full) {
    if (!validId(id) || !(staged.has(id) || references(getState()).has(id))) return null;
    const name = !full && fs.existsSync(file(id,true)) ? file(id,true) : file(id);
    try {
      const stat=fs.lstatSync(name);
      if (!stat.isFile() || stat.size>24*1024*1024) return null;
      return 'data:image/png;base64,'+fs.readFileSync(name).toString('base64');
    } catch { return null; }
  }
  // Only retire files after the state has been written successfully. Archived
  // notes and the live editor can share a file, but have their own layout.
  function committed(previous,next) {
    const keep=references(next);
    for (const id of keep) staged.delete(id);
    for (const id of references(previous)) if (!keep.has(id)) remove(id);
  }
  function discard(ids=[...staged]) {
    for (const id of ids) if (staged.has(id)) remove(id);
  }
  return {stage,read,committed,discard};
}

module.exports={createNoteImages};
