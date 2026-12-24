'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { remaining, fresh, readBalance, normalizeEntry, grokQuota, antigravityQuota } = require('../src/main/quota-values');

const now = Date.now();
const cursor = (...rows) => normalizeEntry('cursor', { updatedAt: now, extraRateWindows: rows });
const row = (id, usedPercent, resetsAt) => ({ id, window: { usedPercent, resetsAt } });
const bot = used => row('cursor-grok-bot', used);
for (const missing of [null, undefined, '', '  ', false, NaN, Infinity, -1, 101, []]) {
  assert.equal(remaining(missing), null);
  assert.equal(grokQuota(cursor(bot(missing)), now), null);
}
assert.equal(grokQuota(cursor(row('primary', 24)), now), null);
assert.equal(grokQuota(cursor(row('grok-code', 10)), now), null);
assert.equal(grokQuota(cursor({...bot(0),usageKnown:false}), now), null);
assert.equal(grokQuota(cursor(row('primary', 0),bot(100)),now).percentLeft,0);
assert.equal(grokQuota(cursor(bot(0)),now).percentLeft,100);
assert.equal(grokQuota(cursor(bot(51.48)),now).percentLeft,49);
assert.equal(grokQuota(cursor(bot(11)),now+135000),null);
assert.equal(grokQuota(cursor(row('cursor-grok-bot',11,now-1)),now),null);
assert.equal(fresh(now-135000,null,now),false);
assert.equal(fresh(now-134999,null,now),true);
assert.equal(fresh(now+9000,null,now),false);
const ag = normalizeEntry('antigravity',{updatedAt:now,extraRateWindows:[
  row('3p-weekly',5),row('gemini-5h',10),row('gemini-weekly',60),
]});
assert.equal(antigravityQuota(ag,now).weeklyLeft,40);
const future = now + 3 * 86400000;
const pair = normalizeEntry('antigravity', {updatedAt:now,extraRateWindows:[
  row('3p-weekly',1,future+2000),row('gemini-5h',0,now+1000),row('gemini-weekly',58,future),
]});
assert.equal(antigravityQuota(pair,now).weeklyLeft,42);
assert.equal(antigravityQuota(pair,now).weeklyResetsAt,future);
assert.equal(antigravityQuota(pair,now+1000).fiveHour,null);
assert.equal(antigravityQuota(pair,now+1000).weeklyLeft,42);
pair.usageRows.pop();
assert.equal(antigravityQuota(pair,now).weeklyLeft,null);
assert.equal(antigravityQuota(ag,now+135000),null);
assert.equal(grokQuota(ag,now),null);

const home = fs.mkdtempSync(path.join(os.tmpdir(),'agentnotch-quotas-'));
const file = path.join(home,'.dsh','.dshw-usage.json');
const renderer = fs.readFileSync(path.join(__dirname,'../src/renderer/app.js'),'utf8');
const render = renderer.match(/function buildQuotaHtml\(\) \{[\s\S]*?\n\}/)[0];
function html(card) {
  return vm.runInNewContext('('+render+')()', {quotaCards:[card],latestByApp:new Map()});
}

async function checkGeminiClicks() {
  const calls = [];
  let finish;
  const api = {
    openPlatformApp: id => {calls.push('open:'+id); return true;},
    loginGemini: () => calls.push('login'),
    refreshGemini: () => {calls.push('retry'); return new Promise(r => { finish=r; });},
  };
  const bind = vm.runInNewContext('('+renderer.match(/function bindQuotaCards\(root\) \{[\s\S]*?\n\}/)[0]+')',
    {api, geminiBusy:false, quotaCards:[], toast:()=>{}, updateAiBarInPlace:()=>{}});
  const button = {dataset:{action:'retry'}};
  const card = {dataset:{open:'gemini'}, querySelector:()=>button};
  const click = action => card.onclick({target:{closest:()=>action ? button : null}});
  bind({querySelectorAll:()=>[card]});
  await click(false);
  const waiting=click(true);
  await click(true);
  await click(false);
  finish({id:'gemini',percentLeft:0});
  await waiting;
  button.dataset.action='login';
  await click(true);
  await click(false);
  assert.deepEqual(calls,['open:gemini','retry','open:gemini','login','open:gemini']);
}

async function test() {
  await checkGeminiClicks();
  fs.mkdirSync(path.dirname(file));
  assert.equal(readBalance(home),null);
  for(const lastBalance of [null, false, '', 'not-a-number']) {
    fs.writeFileSync(file,JSON.stringify({lastBalance}));
    assert.equal(readBalance(home),null);
  }
  for(const [lastBalance,pct] of [[-3,0],[0,0],[0.01,0.01],['44.68',44.68],[99,99],[100,100],[128,100]]) {
    fs.writeFileSync(file,JSON.stringify({lastBalance}));
    const card=readBalance(home);
    assert.equal(card.percentLeft,pct);
    assert.equal(card.valueText,'¥'+Number(lastBalance).toFixed(2));
    assert(html(card).includes('width:'+pct+'%'));
    assert(html(card).includes('>'+pct+'% · ¥100 满格</span>'));
    assert(html(card).includes('visibility:visible'));
  }
  const old=new Date(now-86400000);
  fs.utimesSync(file,old,old);
  const previous = readBalance(home);
  assert.equal(previous.stale,true);
  assert.equal(previous.valueText,'¥128.00');
  assert.match(previous.resetText,/^截至 \d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.match(previous.sourceStatus,/待更新/);
  assert(!html(previous).includes('旧'));
  fs.unlinkSync(file);

  // Run the actual polling and rendering path without user credentials or real CLI calls.
  const main=path.resolve(__dirname,'../src/main');
  const mod={exports:{}};
  let response=null, available=true, codexOK=true;
  const calls=[];
  const child={execFileSync:()=>'',execFile:(cli,args,opts,cb)=>{
    const provider=args.at(-1);
    calls.push([provider,cli]);
    const usage=provider==='cursor'?response:{extraRateWindows:[row('gemini-5h',12)]};
    const err=usage?null:Error('session missing');
    cb(err,JSON.stringify([{provider,usage,error:err && {message:'No Cursor session'}}]),'');
  }};
  const fakeFs={...fs,accessSync:()=>{if(!available) throw Error('missing')}};
  const context={module:mod,__dirname:main,process:{platform:'darwin',env:{},resourcesPath:'/app/Contents/Resources'},
    AbortSignal,require:id=>id==='node:fs'?fakeFs:id==='node:child_process'?child:
      id.startsWith('.')?require(path.join(main,id)):require(id),
    fetch:async()=>({ok:codexOK,json:async()=>({rate_limit:{primary_window:{used_percent:41}}})})};
  vm.runInNewContext(fs.readFileSync(path.join(main,'agent-usage.js'),'utf8'),context);
  const {buildUnifiedQuotaCards,refreshDirectQuotasAsync}=mod.exports;
  const get=(id,gemini)=>buildUnifiedQuotaCards({home,externalUsage:{gemini}}).find(c=>c.id===id);
  const poll=()=>refreshDirectQuotasAsync(home,{force:true});
  const legacy=path.join(home,'Library/Application Support/AgentNotch/quota-snapshot.json');
  fs.mkdirSync(path.dirname(legacy),{recursive:true});
  fs.writeFileSync(legacy,JSON.stringify({updatedAt:now,entries:[cursor(bot(20))]}));
  fs.mkdirSync(path.join(home,'.codex'));
  fs.writeFileSync(path.join(home,'.codex/auth.json'),JSON.stringify({tokens:{access_token:'test-only'}}));
  assert(html(get('deepseek')).includes('visibility:hidden'));
  assert.equal(get('gemini',{percentLeft:88,updatedAt:now-136000}).valueText,'--');
  const geminiPair = {updatedAt:now,fiveHour:{percentLeft:0,resetsAt:now+7200000},weekly:{percentLeft:42,resetsAt:future}};
  const dual = get('gemini',geminiPair);
  assert.deepEqual(Array.from(dual.windows,w=>w.percent),[0,42]);
  assert.equal(dual.windows[0].reset,'2时');
  assert.equal(dual.windows[1].reset,'3天');
  assert(html(dual).includes('距重置') && html(dual).includes('7天') && html(dual).includes('42%'));
  assert(html(dual).includes('打开 Gemini') && !html(dual).includes('data-action='));
  for (const code of ['NETWORK','REDIRECT','AUTH','VERIFY','TIMEOUT']) {
    const card = get('gemini',{code,percentLeft:null});
    assert(html(card).includes('打开 Gemini'));
    const action = ['AUTH','VERIFY'].includes(code) ? 'login' : 'retry';
    assert(html(card).includes('data-action="'+action+'"'));
  }
  const oldGemini = get('gemini',{...geminiPair,stale:true,code:'NETWORK'});
  assert(html(oldGemini).includes('data-action="retry"'));
  assert(html(oldGemini).includes('上次'));
  const missing = get('gemini',{...geminiPair,weekly:{percentLeft:40}});
  assert.equal(missing.windows[1].reset,'未提供');
  const expired = get('gemini',{...geminiPair,weekly:{percentLeft:40,resetsAt:now-1}});
  assert.equal(expired.windows[1].percent,null);
  assert.equal(expired.windows[0].percent,0);
  await poll();
  assert.equal(get('grok').valueText,'--');
  assert.equal(get('grok').resetText,'未取得会话');
  assert.equal(get('codex').valueText,'59%');
  assert.match(calls.find(([id])=>id==='cursor')[1],/CodexBar\.app/);
  assert.match(calls.find(([id])=>id==='antigravity')[1],/app\/Contents\/Helpers/);
  response={extraRateWindows:[bot(51)]}; await poll();
  assert.equal(get('grok').valueText,'49%');
  response=null;codexOK=false;await poll();
  assert.equal(get('grok').valueText,'--');
  assert.equal(get('codex').valueText,'--');
  assert.equal(get('antigravity').valueText,'88%');
  response={primary:{usedPercent:30},extraRateWindows:[row('primary',23)]};await poll();
  assert.equal(get('grok').valueText,'--');
  response={updatedAt:now-86400000,extraRateWindows:[bot(0)]};await poll();
  assert.equal(get('grok').valueText,'--');
  response={extraRateWindows:[bot(100)]};await poll();
  assert.equal(get('grok').valueText,'0%');
  available=false;await poll();
  assert.equal(get('grok').resetText,'缺少额度工具');
  assert.equal(get('antigravity').valueText,'--');
  console.log('PASS: quota source, failure, expiry, recovery, zero and DeepSeek reference bar.');
}
test().finally(()=>fs.rmSync(home,{recursive:true,force:true})).catch(e=>{console.error(e);process.exitCode=1});
