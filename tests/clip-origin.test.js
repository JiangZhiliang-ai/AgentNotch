'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createClipboard, sourceAddress} = require('../src/main/clipboard');
const {createStore} = require('../src/main/store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-origin-'));
const file = path.join(dir,'state.json');
const raw = 'https://demo:user@source.example.org/article?id=1#section';
const cleaned = 'https://source.example.org/article';
async function run() {
  assert.equal(sourceAddress(raw),cleaned);
  for (const bad of ['javascript:alert(1)','file:///tmp/a','about:blank','https://','invalid',null]) {
    assert.equal(sourceAddress(bad),'');
  }
  const store = createStore(file);
  const first = () => store.getState().clips[0];
  let text = 'https://target.example.org/', items = [];
  const clipboard = { read:async()=>items,readText:async()=>text };
  const nativeImage = {createFromBuffer:()=>({isEmpty:()=>false,getSize:()=>({width:2,height:3}),toJPEG:()=>Buffer.from('preview')})};
  const service = createClipboard({clipboard,ClipboardItem:class {},nativeImage},store,()=>{});
  const observed = Date.now()-3000;
  await service.poll('Google Chrome',true,{address:raw,observed});
  assert.equal(first().createdAt,observed);
  assert.equal(first().sourceUrl,cleaned);
  assert.equal(first().sourceApp,'Google Chrome');
  assert.equal(first().text,text);
  assert.ok(!fs.readFileSync(file,'utf8').includes('id=1'));
  await service.poll('Orca',true,{observed:observed+1234});
  assert.equal(first().sourceApp,'Orca');
  assert.equal(first().createdAt,observed+1234);
  assert.equal(first().sourceUrl,'');
  assert.equal(store.getState().clips.length,1);
  text='later';
  await service.poll('stale',true,{address:raw},()=>false);
  assert.equal(first().sourceApp,'Orca');
  await service.poll('ignored',false,{address:raw});
  assert.equal(first().sourceApp,'');
  assert.equal(first().observedChange,false);
  assert.equal(first().sourceUrl,'');
  const png = Buffer.from('89504e470d0a1a0a00','hex');
  items=[{types:['image/png'],getType:async()=>new Blob([png])}];
  await service.poll('Google Chrome',true,{address:raw,observed});
  const reload = createStore(file).getState().clips[0];
  assert.equal(reload.type,'image');
  assert.equal(reload.sourceUrl,cleaned);
  assert.equal(reload.createdAt,observed);
  store.update({settings:{clipSourceEnabled:false}});
  items=[]; text='no tracking';
  await service.poll('ignored',true,{address:raw});
  assert.equal(first().sourceApp,'');
  assert.equal(first().sourceUrl,'');
  console.log('PASS: clip time, duplicate source, distinct link target, URL redaction, images, disabled and superseded events.');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
