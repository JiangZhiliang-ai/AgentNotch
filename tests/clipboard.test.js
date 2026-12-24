'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createStore } = require('../src/main/store');
const { createClipboard } = require('../src/main/clipboard');

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-clips-'));
const file = path.join(dir,'state.json');
const png = Buffer.from('89504e470d0a1a0a01','hex');
const small = Buffer.from('89504e470d0a1a0a02','hex');
class Item {
  constructor(data) { this.data = data; this.types = Object.keys(data); }
  async getType(type) { return this.data[type]; }
}
const image = bytes => ({
  toPNG: () => bytes, toBitmap: () => bytes, toJPEG: () => bytes,
  resize: () => image(small), getSize: () => ({width:1200,height:900}), isEmpty: () => false,
});
const nativeImage = {createFromBuffer:image,createFromDataURL:url=>image(Buffer.from(url.split(',')[1],'base64'))};
const sample = '  第一行\n第二行  \n';
let data = [], text = sample, updates = 0;
const clipboard = {
  read:async () => data,
  readText:async () => text,
  write:async items => {data = items; text = '';},
  writeText:async value => {await new Promise(r => setTimeout(r,5)); text = value; data = [];},
};
const setup = store => createClipboard({clipboard,ClipboardItem:Item,nativeImage},store,()=>updates++);
async function run() {
  let store = createStore(file), service = setup(store);
  await service.poll();
  const saved = store.getState().clips[0];
  assert.equal(saved.text,sample);
  data = [new Item({'image/png':new Blob([png])})];
  await service.poll();
  await service.poll();
  assert.equal(updates,2);
  const record = store.getState().clips[0];
  assert.equal(record.imageUrl.split(',')[1],small.toString('base64'));
  assert.deepEqual(store.originals.read(record.id),png);
  assert.throws(()=>store.originals.put('../escape',png));
  assert.throws(()=>store.originals.put('clip-abcd',Buffer.from('bad')));
  assert.equal(store.originals.has('../../escape'),false);
  store = createStore(file);
  service = setup(store);
  assert.equal(store.getState().clips[0].original,true);
  assert.equal(await service.copy(saved.id),'text');
  assert.equal(text,sample);
  await service.poll();
  assert.equal(await service.copy(record.id),'original');
  assert.equal(updates,2);
  assert.deepEqual(Buffer.from(await data[0].data['image/png'].arrayBuffer()),png);
  store.update({settings:{clipWatchEnabled:false}});
  await clipboard.writeText('ignored');
  await service.poll();
  assert.equal(updates,2);
  assert.equal(await service.copy(saved.id),'text');
  const originalWrite = clipboard.writeText;
  clipboard.writeText = async () => { throw Error('denied'); };
  assert.equal(await service.copy(saved.id),'failed');
  clipboard.writeText = async () => { text='other'; };
  assert.equal(await service.copy(saved.id),'failed');
  clipboard.writeText = originalWrite;
  assert.deepEqual(await Promise.all([service.copyText('A'),service.copyText('B')]),[true,true]);
  assert.equal(text,'B');
  const legacy = store.addClip({type:'image',imageUrl:record.imageUrl})[0];
  assert.equal(await service.copy(legacy.id),'preview');
  assert.deepEqual(Buffer.from(await data[0].data['image/png'].arrayBuffer()),small);
  store.update({clips:[record,saved]});
  assert.equal(await service.copy(legacy.id),'missing');
  store.update({clips:[saved]});
  assert.equal(store.originals.has(record.id),false);
  const expired = store.addClip({type:'image',imageUrl:record.imageUrl},png)[0];
  store.update({clips:[{...expired,createdAt:1},saved]});
  assert.equal(store.expireClips(),true);
  assert.equal(store.originals.has(expired.id),false);
  assert.deepEqual(createStore(file).getState().clips,[saved]);
  console.log('PASS: clipboard capture, reload, copy verification, legacy preview, removal and expiry.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
