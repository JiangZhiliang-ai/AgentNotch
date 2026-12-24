'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const v8 = require('node:v8');
const { createCCReader, journal, tracker, checksum } = require('../src/main/cc-cloud');
const { buildHook } = require('../src/scripts/hook-event');
const { createNormalizer } = require('../src/main/notifications');

function field(buf) {
  const prefix = [];
  let n = buf.length;
  while (n >= 128) { prefix.push((n & 127) | 128); n >>>= 7; }
  return Buffer.concat([Buffer.from([...prefix,n]),buf]);
}
function frame(buf, flag = 1) {
  const head = Buffer.alloc(7);
  head.writeUInt16LE(buf.length, 4);
  head[6] = flag;
  const out = Buffer.concat([head,buf]);
  out.writeUInt32LE(checksum(out.subarray(6)));
  return out;
}
function batch(events) {
  const head = Buffer.alloc(12);
  head.writeUInt32LE(events.length,8);
  const entries = events.map(event => {
    const value = Buffer.concat([Buffer.from([3,255,21,254]),Buffer.alloc(12),
      v8.serialize({ sessionId:event.sessionId, sequence:event.sequence, event })]);
    return Buffer.concat([Buffer.from([1]),field(Buffer.from([0,1,3,1,4,2,1])),field(value)]);
  });
  return Buffer.concat([head,...entries]);
}
const start = Date.now();
const user = { type:'message.user', text:'不要意外公开这段提问' };
const idle = { type:'run.status', status:'running', activity:'idle', chat:true };
const done = { type:'run.status', status:'completed' };
const text = { type:'text.delta', messageId:'one', text:'已检查' };
const events = (ps, sessionId='abcdef-123', n=1, time=start) => ps.map((payload,i)=>({
  sessionId, runId:'r1', sequence:i+n, createdAt:new Date(time).toISOString(), payload,
}));
const rows = es => es.map(event=>({ db:1, event }));
const sample = events([user,text,{...text,text:'两项'},idle]);
const noResults = [
  [user,idle], [text,idle], [user,text], [user,text,{type:'tool.result',status:'completed'},done],
  [user,text,idle,user,done], [user,text,idle,{type:'approval.requested'}],
  [user,text,idle,{...done,status:'cancelled'}], [user,text,idle,{type:'run.error'}],
  [user,text,idle,{...idle,activity:'working'}], [user,text,idle,{...done,status:'failed'}]
];
async function test(root) {
  const dir = path.join(root,'IndexedDB','file__0.indexeddb.leveldb');
  const file = path.join(dir,'000003.log');
  fs.mkdirSync(dir,{recursive:true});
  const settings = path.join(root,'settings.json');
  fs.writeFileSync(settings,'{}');
  const read = createCCReader(root);
  assert.equal((await read.poll(start-1)).mode,'unavailable');
  const original = frame(batch(sample));
  fs.writeFileSync(file,original);
  assert.deepEqual((await read.poll(start)).items,[]);
  assert.deepEqual((await read.poll(start+4000)).items,[]);
  const data = frame(batch(events(sample.map(e=>e.payload),'abcdef-123',8,start+5000)));
  fs.appendFileSync(file,data.subarray(0,-1));
  assert.equal((await read.poll(start+5000)).mode,'waiting');
  fs.appendFileSync(file,data.subarray(-1));
  assert.equal((await read.poll(start+5100)).mode,'local');
  const result = await read.poll(start+9000);
  assert.equal(result.items.length,1);
  const item = result.items[0];
  assert.equal(item.project,'会话 #abcdef');
  assert.equal(item.title,'已检查两项');
  assert.ok(!JSON.stringify(result).includes(user.text));
  fs.appendFileSync(file,data);
  assert.deepEqual((await read.poll(start+15000)).items,[]);
  fs.renameSync(settings,settings+'.old');
  fs.writeFileSync(settings,'{}');
  assert.ok((await read.poll(start+16000)).changed);
  const second = path.join(dir,'000004.log');
  fs.writeFileSync(second,frame(batch(events([user,idle,text],'session-two',1,start+17000))));
  assert.equal((await read.poll(start+17000)).mode,'local');
  assert.equal((await read.poll(start+22000)).items.length,1);
  const large = batch(events([user,{...text,text:'x'.repeat(38000)},idle]));
  const first = frame(large.subarray(0,32761),2), last = frame(large.subarray(32761),4);
  assert.equal(journal(first).committed,0);
  assert.equal(journal(Buffer.concat([first,last])).events.length,3);
  last[42] ^= 1;
  assert.throws(()=>journal(Buffer.concat([first,last])));
  for (const ps of noResults) {
    const track = tracker(start);
    track(rows(events(ps)),start);
    assert.deepEqual(track([],start+5000).items,[]);
  }
  const track = tracker(start,true);
  track(rows([...sample,...events([user,idle,text],'second-session')]),start);
  assert.equal(track([],start+500).items.length,0);
  const both = track([],start+5000).items;
  assert.equal(both.length,2);
  assert.ok(both.every(i=>i.project==='提问 · '+user.text));
  assert.equal(track(rows(events([done],'abcdef-123',5,start+600000)),start+600000).items.length,0);
  assert.equal(track([],start+605000).items.length,0);
  const sw = tracker(start);
  sw(rows(sample),start);
  assert.ok(sw([{db:2,event:sample[0]}],start+4500).changed);
  assert.equal(sw([],start+8000).items.length,0);
  const hook = buildHook('claude',{hook_event_name:'Stop',session_id:'abcdef-123',
    cwd:'/tmp/CC Cloud/122015', projectPath:'/test/项目',session_title:'回归',last_assistant_message:item.title}, {}, []);
  assert.equal(hook.project,'项目 · 回归');
  const normalize = createNormalizer(()=>start);
  assert.equal(normalize(item,'cc-cloud',{ccCloudNotifyEnabled:false}),null);
  assert.equal(normalize(hook,'cc-cloud').project,'项目 · 回归');
  assert.equal(normalize(item,'cc-cloud'),null);
  console.log('CC Cloud previews passed');
}
const root = fs.mkdtempSync(path.join(os.tmpdir(),'cc-test-'));
test(root).finally(()=>fs.rmSync(root,{recursive:true,force:true})).catch(e=>{ console.error(e); process.exitCode=1; });
