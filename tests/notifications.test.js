'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildHook } = require('../src/scripts/hook-event');
const { createNormalizer, badgeDelta, resolveHost } = require('../src/main/notifications');
const { createAgentUsageMonitor } = require('../src/main/agent-usage');
const { createGrokReader, replies } = require('../src/main/grok-replies');

function sliceFile(key) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let str = '', bits = 0, buf = 0;
  for (const v of Buffer.from(key)) {
    bits += 8;
    buf = buf << 8 | v;
    while (bits >= 5) { bits -= 5; str += alphabet[buf >>> bits & 31]; }
  }
  if (bits) str += alphabet[(buf << (5 - bits)) & 31];
  return str + '.blob';
}
async function exercise(tmp) {
  const d = new Date();
  let now = d.getTime() - 15000;
  const normalize = createNormalizer(() => now);
  const result = { title: '完成测试', sessionId: 'thread-1', turnId: 't1' };
  for (const type of ['SessionStart','UserPromptSubmit','task_started','pre_tool_use','SubagentStop','Notification','PostToolUse','unknown','error']) {
    assert.equal(normalize({ ...result, type }, 'codex'), null, type);
  }
  for (const p of [{}, {message:'运行有活动'}, { status:'running', title:'test' }, {hook_event_name:'Stop'},
    {title:'<heartbeat>'}, {agent_id:'worker',title:'test'}, {title:'条件',phase:'commentary'}]) {
    assert.equal(normalize(p, 'codex'), null);
  }
  assert.equal(normalize({...result, hook_event_name:'PermissionRequest'},'codex').status,'warning');
  assert.equal(normalize({...result, hook_event_name:'Interrupt'},'codex').status,'error');
  assert.equal(normalize({...result, hook_event_name:'Stop'},'codex').source,'codex');
  assert.equal(normalize({...result, type:'agent-turn-complete'},'codex'),null);
  assert.equal(normalize({...result, turnId:'t2'},'codex').status,'success');
  assert.equal(normalize({...result, sessionId:'other'},'codex').source,'codex');
  assert.equal(normalize({...result, originator:'orca_desktop'},'codex',{orcaNotifyEnabled:false}),null);
  assert.equal(normalize({...result, cwd:'/x/CC Cloud/122015'},'claude').project,'临时对话 · 12:20');
  for (const host of ['Orca','Antigravity','Cursor','Grok Bot','Claude','CC Cloud','Gemini','DeepSeek Harness']) {
    const actual = resolveHost('codex',{}, {}, ['/Applications/'+host+'.app/Contents/MacOS/App']);
    assert.equal(actual, ({'Grok Bot':'grok','CC Cloud':'cc-cloud','DeepSeek Harness':'deepseek'})[host] || host.toLowerCase());
  }
  assert.equal(resolveHost('codex',{originator:'Codex Desktop'}),'codex');
  assert.equal(resolveHost('claude',{}, {ORCA_AGENT_SESSION_ID:'a'}),'orca');
  assert.equal(resolveHost('codex',{cwd:'/x/orca'}),'codex');
  assert.equal(buildHook('codex',{type:'agent-turn-complete',message:'活动'}, {}, [], 'bridge'),null);
  assert.equal(buildHook('codex',{type:'task_started',last_assistant_message:'old'}, {}, []),null);
  assert.equal(buildHook('claude',{hook_event_name:'Stop'}, {}, []),null);
  const env = { CODEX_HOME:path.join(tmp,'.codex') };
  const dir = path.join(env.CODEX_HOME,'sessions',String(d.getFullYear()), String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
  fs.mkdirSync(dir,{recursive:true});
  const sid = 'test-session-id';
  const file = path.join(dir,'rollout-demo-'+sid+'.jsonl');
  function write(payload,type='event_msg',f=file) {
    fs.appendFileSync(f,JSON.stringify({timestamp:new Date(now).toISOString(),type,payload})+'\n');
  }
  write({originator:'orca_desktop',id:sid,cwd:'/test/project'},'session_meta');
  write({type:'task_complete',turn_id:'past',last_agent_message:'old'});
  const events = [];
  const monitor = createAgentUsageMonitor({ home:tmp,now:()=>now,onCompletion:e=>events.push(e) });
  now += 10;
  await monitor.tick();
  write({type:'task_started',turn_id:'a'});
  write({type:'error',message:'retrying'});
  await monitor.tick();
  const data = { session_id:sid,turn_id:'a',last_assistant_message:'new',hook_event_name:'Stop' };
  assert.equal(buildHook('codex',data,env,[]), null);
  assert.equal(events.length,0);
  now += 20;
  write({type:'task_complete',turn_id:'a',last_agent_message:'new'});
  await monitor.tick();
  assert.equal(events.length,1);
  assert.equal(events[0].source,'orca');
  const stop = buildHook('codex',data,env,[]);
  assert.equal(stop.hostApp, 'orca');
  assert.equal(normalize(stop,stop.hostApp).engine,'codex');
  now += 4000;
  const bridge = buildHook('codex',{type:'agent-turn-complete','thread-id':sid,'turn-id':'a','last-assistant-message':'new'},env,[],'bridge');
  assert.equal(bridge.hostApp,'orca');
  assert.equal(normalize(bridge,bridge.hostApp),null);
  assert.equal(normalize(events[0],events[0].source),null);
  write({type:'task_started',turn_id:'b'});
  write({type:'task_complete',turn_id:'a',last_agent_message:'old'});
  await monitor.tick();
  assert.equal(events.length,1);
  write({type:'task_complete',turn_id:'b',last_agent_message:''});
  await monitor.tick();
  assert.equal(events.length,1);
  const newFile=path.join(dir,'rollout-new.jsonl');
  write({originator:'Codex Desktop',id:'test-new'},'session_meta',newFile);
  write({type:'task_complete',turn_id:'z',last_agent_message:'quick'},'event_msg',newFile);
  now += 10000;
  await monitor.tick();
  assert.equal(events.length,2);
  assert.equal(events[1].source,'codex');
  monitor.stop();

  const label = n => '"StatusLabel"={ "label"="'+n+'" }';
  assert.equal(badgeDelta(undefined,label(5)).delta,0);
  assert.equal(badgeDelta(5,label(6)).delta,1);
  assert.equal(badgeDelta(6,label(4)).delta,0);
  assert.equal(badgeDelta(4,label('•')).delta,0);
  assert.equal(badgeDelta(null,label(6)).delta,0);
  assert.equal(badgeDelta(4,'"StatusLabel"=[ NULL ]').count,0);

  const reader = createGrokReader(tmp);
  const slot = 'test|user';
  const save = (key,value) => fs.writeFileSync(path.join(tmp,sliceFile(key)),JSON.stringify({schemaVersion:1,value}));
  const active = 'sand.client.slice.client-meta.account-slot';
  const botId = '019ab987-1aba-7890-9876-876543219876';
  const key = 'sand.client.slice.account.test%7Cuser.transcript.replicas.'+botId;
  save('sand.client.slice.account.test%7Cuser.roster.last-roster',{rows:[{id:botId,name:'测试助手'}]});
  save(active,slot);
  const user = {kind:'message',role:'user',id:'u',requestId:'r',timestampMs:now-500};
  const answer = {kind:'message',role:'assistant',id:'a',requestId:'r',timestampMs:now-300,content:'old',isStreaming:false};
  const entries = [user,answer];
  save(key,{entries});
  assert.equal((await reader.poll(now)).items.length,0);
  assert.equal(replies({entries:[user,{...answer,isStreaming:true}]}).length,0);
  assert.equal(replies({entries:[answer]}).length,0);
  entries.push({...answer,id:'b',timestampMs:now+1,content:'fresh'});
  save(key,{entries});
  assert.equal((await reader.poll(now+1)).items.length,0);
  const output = await reader.poll(now+2500);
  assert.equal(output.items.length,1);
  assert.equal(output.items[0].title,'fresh');
  assert.equal(output.items[0].sessionId,botId);
  assert.equal(output.items[0].project,'测试助手');
  assert.equal(await output.items[0].isCurrentBot(),true);
  assert.equal(normalize(output.items[0],'grok').status,'info');
  assert.equal((await reader.poll(now+5000)).items.length,0);
  entries.push({kind:'send-message',id:'c',requestId:'r',timestampMs:now+20,message:{type:'text',content:'reply'}});
  assert.equal(replies({entries})[0].title,'reply');
  save(active,'other');
  assert.equal(await output.items[0].isCurrentBot(),false);
  assert.equal((await reader.poll(now+7000)).available,false);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-test-'));
exercise(tmp).then(() => console.log('PASS: host routing, lifecycle, dedupe, log replay, badge deltas, Grok previews and account isolation.'))
  .finally(() => fs.rmSync(tmp,{recursive:true,force:true}));

// Per-turn duplicate suppression and replacing older project results are separate.
function projectResults() {
  const { mergeResult, projectKey } = require('../src/main/notifications');
  let clock = 100000;
  const normalize = createNormalizer(() => ++clock);
  const make = (fields={},source='codex') => normalize({title:'消息',turnId:String(clock),...fields},source);
  const project = {cwd:'/one/相同的名字',sessionId:'first'};
  const a = make(project);
  const b = make({...project,sessionId:'second',title:'完成'});
  const c = make({cwd:'/two/相同的名字',sessionId:'third'});
  const d = make(project,'orca');
  const prompt = make({...project,status:'warning'});
  const badge = make({...project,type:'badge'});
  const result = mergeResult(b,[a,c,d,prompt,badge],[c,a],a);
  assert.equal(result.replaceActive,true);
  assert.deepEqual(result.history,[b,c,d,prompt,badge]);
  assert.deepEqual(result.queue,[c]);
  assert.equal(mergeResult(a,[b],[],null),null);
  assert.equal(mergeResult(make({...project,completedAt:90000}),[b],[],null),null);
  const hook = buildHook('claude',{cwd:project.cwd+'/',hook_event_name:'Stop',last_assistant_message:'ok'}, {}, []);
  assert.equal(hook.projectKey,projectKey(project));
  assert(!JSON.stringify(hook).includes('/one/'));
  assert(!JSON.stringify(b).includes(hook.projectKey));
  const next = make({...hook,hostApp:'codex'});
  assert.deepEqual(mergeResult(next,[b],[b],null).queue,[next]);
  const anon = make({sessionId:'x'});
  assert.deepEqual(mergeResult(make({sessionId:'x'}),[anon],[],null).history.length,1);
  assert.equal(mergeResult(make({sessionId:'y'}),[anon],[],null).history.length,2);
  const cc = id=>make({sessionId:id,projectKey:'',project:'同一问题',type:'reply'},'cc-cloud');
  const first = cc('one');
  assert.equal(mergeResult(cc('two'),[first],[],null).history.length,2);
  assert.equal(mergeResult(cc('one'),[first],[],null).history.length,1);
  let history=[],queue=[];
  for(let i=0;i<25;i++){
    ({history,queue}=mergeResult(make({project:'项目'+i}),history,queue,null));
  }
  const latest = make({project:'项目23'});
  const updated = mergeResult(latest,history,queue,null);
  assert.equal(updated.history.length,20);
  assert.equal(updated.queue.length,5);
  assert.equal(updated.history[0],latest);
  assert.equal(updated.history.filter(r=>r.project==='项目23').length,1);
  assert.equal(updated.queue.filter(r=>r.project==='项目23').length,1);
  console.log('PASS: project results, active replacement, queue, delayed results, host and folder isolation.');
}
projectResults();
