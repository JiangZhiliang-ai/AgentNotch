'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createOrganizer,linkInput}=require('../src/main/organizer');
const {createStore}=require('../src/main/store');
const {createClipboard}=require('../src/main/clipboard');
const {recordingLibrary}=require('../src/main/recordings');

async function exercise(dir) {
  const file=path.join(dir,'state.json');
  const store=createStore(file);
  const secret='sk-'+'y'.repeat(26);
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).reverse(),decryptString:b=>b.reverse().toString()};
  const calls=[];
  const mock=async (url,opts)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer '+secret);
    const body=JSON.parse(opts.body);
    assert.equal(body.response_format.type,'json_object');
    calls.push(body.messages[1].content);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({title:'整理用户反馈',category:'产品迭代'})}}]})};
  };
  const service=createOrganizer(dir,safe,store,mock);
  const config={key:secret,model:'deepseek-flash'};
  const auto={recording:true,note:true,link:true};
  const run=(kind,id,op='auto',opts={})=>service.run({op,kind,id,...opts});
  const note={id:'n',title:'本周',body:'本周改进点'};
  store.update({notes:[note],scratchNote:'不应上传草稿'});
  const rec=recordingLibrary(path.join(dir,'audio'),store,{});
  const recording=rec.save({base64:Buffer.from('local audio').toString('base64')}).entry;
  assert.ok(!service.config().configured);
  assert.ok(service.config({key:' '}).error);
  assert.ok((await run('note','n')).error);
  assert.deepEqual(service.config(config).auto,{recording:false,note:false,link:false});
  assert.ok((await run('note','n')).skipped);
  assert.equal(calls.length,0);
  assert.ok((await service.run({op:'test'})).ok);
  assert.deepEqual(calls,['测试连接']);
  const status=service.config({auto});
  assert.ok(status.configured);
  assert.ok(!JSON.stringify(status).includes(secret));
  const keyFile=path.join(dir,'deepseek-organizer.json');
  assert.equal(fs.statSync(keyFile).mode & 0o777,0o600);
  for(const f of [keyFile,file])assert.ok(!fs.readFileSync(f,'utf8').includes(secret));
  const locked=createOrganizer(dir,{isEncryptionAvailable:()=>false},store,mock);
  assert.ok(locked.config().locked && !locked.config().configured);
  assert.ok(locked.config(config).error);
  assert.ok((await run('recording',recording.id)).error);
  rec.transcript(recording.id,'不完整',true);
  assert.ok((await run('recording',recording.id)).skipped);
  rec.transcript(recording.id,'会议反馈');
  assert.equal((await run('recording',recording.id)).organization.group,'产品迭代');
  assert.equal(calls.at(-1),'会议反馈');
  assert.ok(rec.read(recording.id).endsWith(Buffer.from('local audio').toString('base64')));
  assert.equal(store.getState().recordings[0].filePath,recording.filePath);
  const suggestion=await run('note','n','suggest',{original:note.body});
  assert.equal(suggestion.title,'整理用户反馈');
  assert.ok(!store.getState().notes[0].organization);
  const generated=(await run('note','n')).organization;
  assert.equal(generated.group,'产品迭代');
  assert.ok(!calls.includes(store.getState().scratchNote));
  const manual={original:note.body,previous:generated,title:'自定名字',group:'个人'};
  assert.ok((await run('note','n','save',manual)).organization.manual);
  assert.ok((await run('note','n','save',manual)).error);
  assert.ok((await run('note','n')).skipped);
  assert.equal(createStore(file).getState().notes[0].organization.title,'自定名字');
  assert.equal(store.getState().notes[0].body,note.body);

  let copied='https://test.example.org/design?q=example#section';
  const published=[];
  const clip=createClipboard({ClipboardItem:class {},clipboard:{read:async()=>[],readText:async()=>copied}},store,
    (clips,id)=>published.push(id));
  await clip.poll('',false);
  assert.equal(published[0],undefined);
  copied='https://example.org/work?x=private#fragment';
  await clip.poll('browser',true);
  const id=published.at(-1);
  assert.equal(id,store.getState().clips[0].id);
  await run('link',id);
  assert.equal(calls.at(-1),'https://example.org/work');
  await clip.poll('browser',true);
  assert.equal(published.at(-1),undefined);
  assert.equal(store.getState().clips[0].organization.group,'产品迭代');
  assert.equal(store.getState().clips[0].text,copied);
  for (const url of ['file:///secret','https://user:pw@example.org/a','http://localhost:12','https://127.0.0.1/path','https://a.internal/path','https://a.test/ notes']) assert.equal(linkInput(url),'');
  const delayed=()=> {
    let reply;
    const slow=createOrganizer(dir,safe,store,(url,opts)=>new Promise(done=>{reply=()=>done(mock(url,opts));}));
    return {slow,release:()=>reply()};
  };
  for(const action of ['delete','edit','removeKey']) {
    store.update({notes:[note]});
    const {slow,release}=delayed();
    const pending=slow.run({op:'auto',kind:'note',id:'n'});
    if(action==='removeKey')slow.config({remove:true});
    else store.update({notes:action==='delete'?[]:[{...note,body:'更新'}]});
    release();
    assert.ok((await pending).error);
    assert.ok(!store.getState().notes[0]?.organization);
  }
  assert.ok(!fs.existsSync(keyFile));
  assert.ok((await run('note','n','save',{original:note.body,title:'手动整理',group:'未联网'})).organization);
  service.config(config);
  for(const reply of [{ok:false,status:401},{ok:false,status:402},{ok:false,status:429},{ok:true,json:async()=>({})}]) {
    const err=await createOrganizer(dir,safe,store,async()=>reply).run({op:'test'});
    assert.ok(err.error && !err.error.includes(secret));
  }
  console.log('PASS: DeepSeek isolated key, consent, original content, groups, delayed results, dedupe, network errors and manual edits.');
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-organizer-'));
exercise(dir).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
