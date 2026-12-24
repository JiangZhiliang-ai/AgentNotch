'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const {createOrcaReader,readHeads} = require('../src/main/orca-replies');
const {createNormalizer, resolveHost,mergeResult} = require('../src/main/notifications');
const {createSessionTargets} = require('../src/main/session-targets');
const {buildHook} = require('../src/scripts/hook-event');
const session = '11111111-2222-3333-4444-555555555555';
const native = '22222222-3333-4444-5555-666666666666';
const payload = {originator:'antigravity', sessionId:native, turnId:'turn',title:'回复'};
const place = {kind:'chat',hostId:'local',agent:'antigravity',state:'done',orcaSessionId:session,
  worktreeId:'a',updatedAt:2001,title:'会话名',lastAssistantMessage:'最终回复'};
const head = {session, native, turn:'turn', state:'completed',at:2000,engine:'antigravity',workspace:'a'};
async function test(dir) {
  for (const engine of ['antigravity','gemini','codex','claude']) {
    const originator = engine;
    assert.equal(resolveHost(engine,{originator},{ORCA_AGENT_SESSION_ID:session}),'orca');
    assert.equal(resolveHost(engine,{originator,hostApp:'orca'}),'orca');
    assert.equal(resolveHost(engine,{originator}, {}, ['/Applications/Antigravity.app/Contents/MacOS/app','/Applications/Orca.app/Contents/MacOS/Orca']),'orca');
    assert.equal(resolveHost(engine,{originator,cwd:'/projects/Orca',title:'在 Orca 运行'}),engine);
    assert.equal(createNormalizer()({...payload,engine,originator},'orca').source,'orca');
  }
  const hook = buildHook('agy',{...payload,hook_event_name:'Stop',last_assistant_message:'结果'}, {ORCA_AGENT_SESSION_ID:session},[]);
  assert.equal(hook.hostApp,'orca');
  assert.equal(hook.engine,'antigravity');
  assert.equal(createNormalizer()(hook,'orca',{orcaNotifyEnabled:false}),null);
  const dbFile = path.join(dir,'db');
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE agent_session_tabs(session_id);
    CREATE TABLE agent_session_records(session_id,adopted_native_id,record_json);
    CREATE TABLE journal_chat_state(session_id,epoch,workspace_id);
    CREATE TABLE journal_items(session_id,epoch,hidden,turn_marker,root,subagent_row,kind,ordinal,
      turn_id,turn_completed_at,lifecycle_state,unverified_end,live_work);
    INSERT INTO agent_session_tabs VALUES ('${session}');
    INSERT INTO agent_session_records VALUES ('${session}','${native}','{"provider":"antigravity","location":{"executionHostId":"local"}}');
    INSERT INTO journal_chat_state VALUES ('${session}',1,'a');
    INSERT INTO journal_items VALUES
      ('${session}',1,0,1,1,0,'turn',1,'turn',2000,'completed',0,0),
      ('${session}',1,0,1,0,1,'turn',2,'child',2200,'completed',0,0),
      ('${session}',0,0,1,1,0,'turn',3,'expired',2300,'completed',0,0);`);
  let time = 1000;
  const read = () => readHeads(dbFile);
  const reader = createOrcaReader({read,now:()=>time,show:async id=>id===session?place:null});
  assert(reader.owns(payload,'agy'));
  assert(!reader.owns({...payload,sessionId:'another'},'agy'));
  assert(!reader.owns({...payload,turnId:'another'},'agy'));
  assert(!reader.owns(payload,'gemini'));
  assert(!reader.owns({...payload,type:'badge'},'agy'));
  time = 3000;
  const [reply] = await reader.poll();
  assert.deepEqual(await reader.poll(),[]);
  assert.equal(reply.sessionTitle,'会话名');
  const normalize = createNormalizer(()=>time);
  const item = normalize(reply,'orca');
  assert(!JSON.stringify(item).includes(session) && !JSON.stringify(item).includes(native));
  const other = normalize({...payload,sessionId:'different'},'antigravity');
  assert.equal(mergeResult(item,[other],[],null).history.length,2);
  const opened=[];
  const targets=createSessionTargets({openApp:app=>opened.push(app),openUrl:()=>assert.fail()});
  targets.bind(item,reply);
  await targets.open(item);
  await targets.open(other);
  assert.deepEqual(opened,['orca','antigravity']);
  assert.deepEqual(await createOrcaReader({read,now:()=>time,show:async()=>place}).poll(),[]);
  db.exec("INSERT INTO journal_items VALUES ('"+session+"',1,0,1,1,0,'turn',4,'new',NULL,'working',0,1)");
  assert.equal(read()[0].turn,'new');
  db.close();
  for (const change of [{agent:'gemini'},{state:'working'},{worktreeId:'b'},{hostId:'remote'},
    {orcaSessionId:native},{updatedAt:12900},{kind:'terminal'}]) {
    const r = createOrcaReader({read:()=>[head],now:()=>1200,show:async()=>({...place,...change})});
    assert.deepEqual(await r.poll(),[]);
  }
  let attempt=0;
  const gem = createOrcaReader({now:()=>1200,read:()=>[{...head,engine:'gemini'}],
    show:async()=>{if(!attempt++)throw Error('unavailable');return {...place,agent:'gemini'}}});
  assert.deepEqual(await gem.poll(),[]);
  assert.equal((await gem.poll())[0].hostApp,'orca');
  let row=head;
  const race=createOrcaReader({now:()=>1200,read:()=>[row],show:async()=>{row={...head,turn:'next'};return place}});
  assert.deepEqual(await race.poll(),[]);
  assert.deepEqual(await createOrcaReader({read:()=>readHeads(path.join(dir,'absent'))}).poll(),[]);
  console.log('PASS: Orca ownership, native isolation, local root turns, retries and concurrent sessions.');
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'orca-notices-'));
test(dir).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
