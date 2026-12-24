'use strict';
const fs = require('node:fs'), os=require('node:os'), path=require('node:path');
const assert=require('node:assert/strict'), vm=require('node:vm');
const {inspectBindings,migrateBindings}=require('../src/main/bindings');
const base=fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-bindings-'));
try {
  const file=path.join(base,'hooks.json');
  const from='/Applications/Example Tool.app/Contents/Resources/app/scripts/';
  const raw=JSON.stringify([from+'island-notify.js',from+'other.js',from+'codex-notify-bridge.js',from+'island-notify.js.old']);
  fs.writeFileSync(file,raw);
  let plan=inspectBindings([file]);
  assert.equal(plan.oldCount,2);
  fs.appendFileSync(file,' ');
  assert.equal(migrateBindings(plan).failed,1);
  plan=inspectBindings([file]);
  assert.equal(migrateBindings(plan).changed,1);
  assert.equal(fs.readFileSync(file+'.bak-agentnotch','utf8'),raw+' ');
  assert.equal(inspectBindings([file]).newCount,2);
  assert.equal(JSON.parse(fs.readFileSync(file))[1],from+'other.js');
  fs.writeFileSync(file,raw);
  assert.equal(migrateBindings(inspectBindings([file])).failed,1);
  assert.equal(fs.readFileSync(file,'utf8'),raw);
} finally { fs.rmSync(base,{recursive:true,force:true}); }
const Board=require('../src/renderer/board');
const text=fs.readFileSync(path.join(__dirname,'../src/renderer/app.js'),'utf8');
const solve=vm.runInNewContext(text.slice(text.indexOf('const WIDGET_AREA'),text.indexOf('function ensureBentoState'))+';resolveBentoPlacements');
for(let count=1;count<=6;count++) {
  const ids=Board.ids.slice(0,count), layout=solve(ids,{});
  assert.ok(Board.valid(ids.map(id=>{
    const {column,row,width,height}=layout[id];
    return {id,x:column*2,y:row*3,w:width*2,h:height*3};
  })));
}
const sizes=['large','medium','medium','medium','small','small'];
const big=solve(Board.ids,Object.fromEntries(Board.ids.map((id,i)=>[id,sizes[i]])));
assert.equal(big[Board.ids[0]].height,4);
console.log('PASS saved grid sizes, migration preview, stale configs and backup protection');
