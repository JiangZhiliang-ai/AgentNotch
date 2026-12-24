'use strict';
const assert = require('node:assert/strict');
const {createSessionTargets} = require('../src/main/session-targets');
const {createNormalizer} = require('../src/main/notifications');
const {buildHook} = require('../src/scripts/hook-event');
const one = '019af321-1234-7000-abcd-0123456789ab';
const two = '019af321-1234-7000-abcd-0123456789ac';

async function run() {
  const opened = [];
  let success = true;
  const router = createSessionTargets({
    threadTitle: id => id === one ? '讨论方案' : '验收记录',
    openUrl: async (source,url) => { opened.push([source,url]); return success; },
    openApp: async source => { opened.push([source]); return true; },
  });
  const normalize = createNormalizer();
  function make(payload, host='codex',bot) {
    const item = normalize({title:'已完成', project:'同一项目', ...payload}, host);
    router.bind(item,payload,bot);
    return item;
  }
  const hook = buildHook('codex',{'thread-id':one,'last-assistant-message':'已完成',
    type:'agent-turn-complete','turn-id':'first',cwd:'/tmp/同一项目'}, {}, [], 'bridge');
  const a = make(hook);
  const b = make({sessionId:two, turnId:'first',url:'https://invalid.com'});
  assert.equal(a.sessionTitle,'讨论方案');
  assert.equal(b.sessionTitle,'验收记录');
  assert.equal(a.project,b.project);
  assert.equal(a.destination,'thread');
  assert(!JSON.stringify(a).includes(one));
  await router.open(b);
  await router.open(a);
  assert.deepEqual(opened.splice(0),[['codex','codex://threads/'+two],['codex','codex://threads/'+one]]);
  for (const host of ['orca','cc-cloud','claude','antigravity','cursor','gemini','grok']) {
    const item=make({engine:'codex',hostApp:host,session_id:one,turnId:'inside'},host);
    assert.equal(item.destination,undefined);
    await router.open(item);
    assert.deepEqual(opened.pop(),[host]);
  }
  let i=0;
  for (const sessionId of ['', '../new','new',one+'?prompt=1',one+'#x','codex://threads/'+one,one+'/wake','-a','x'.repeat(36)]) {
    const item=make({sessionId,turnId:String(i++),deepLink:'file:///tmp/ignore'});
    assert.equal(item.destination,undefined);
    await router.open(item);
    assert.deepEqual(opened.pop(),['codex']);
  }
  assert.equal(make({type:'badge',sessionId:one}).destination,undefined);
  assert.equal(make({type:'reply',sessionId:one},'grok').destination,undefined);
  let current = true;
  const bot=make({type:'reply',sessionId:two},'grok',async()=>current);
  await router.open(bot);
  assert.deepEqual(opened.pop(),['grok','grokbot://app/v1/agent?id='+two]);
  current=false;
  assert.equal(await router.open(bot),false);
  assert.equal(opened.length,0);
  success=false;
  assert.equal(await router.open(a),false);
  assert.equal(a.destination,'fallback');
  assert.equal(await router.open(a),true);
  assert.deepEqual(opened.pop(),['codex']);
  console.log('PASS: same project in reverse order, host isolation, safe routes, account switch and failure fallback.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
