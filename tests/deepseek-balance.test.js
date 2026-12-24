'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createBalance} = require('../src/main/deepseek-balance');
const {createKeys} = require('../src/main/organizer');
const {readBalance} = require('../src/main/quota-values');
const {buildUnifiedQuotaCards} = require('../src/main/agent-usage');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnotch-balance-'));
const file = path.join(home,'deepseek-balance.json');
const safe = {
  isEncryptionAvailable:()=>true, encryptString:s=>Buffer.from(s), decryptString:b=>b.toString(),
};
const first = 'sk-test-account-one', second = 'sk-test-account-two';
const ok = (total, currency = 'CNY') => ({ok:true, json:async()=>({
  is_available:Number(total)>0, balance_infos:[{currency,total_balance:total,granted_balance:'3'}],
})});
async function test() {
  let now = Date.now(), response = ok('44.68'), calls = [];
  const fetchTest = async (url,options) => {
    calls.push({url,options});
    if (response instanceof Error) throw response;
    return response;
  };
  const start = () => createBalance(home,safe,fetchTest,()=>now);
  let ds = start();
  const unified = () => buildUnifiedQuotaCards({home,externalUsage:{deepseek:ds.card()}}).find(c=>c.id==='deepseek');
  fs.mkdirSync(path.join(home,'.dsh'));
  fs.writeFileSync(path.join(home,'.dsh','.dshw-usage.json'),JSON.stringify({
    lastBalance:88,accounting:{active:'fixture',books:{fixture:{lastAt:now-3600000}}},
  }));
  assert.equal(readBalance(home,now).updatedAt,now-3600000);
  assert.equal(unified().valueText,'¥88.00');
  const organizer = createKeys(home,safe);
  organizer.save({key:first});
  await ds.refresh(true);
  assert.equal(ds.card(),null);
  assert((await ds.configure({op:'enable',key:'invalid'})).error);
  assert.equal(calls.length,0);
  const enabled = await ds.configure({op:'enable',reuse:true});
  assert.equal(enabled.amount,'¥44.68');
  assert.equal(calls[0].url,'https://api.deepseek.com/user/balance');
  const opts = calls[0].options;
  assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'error');
  assert.equal(opts.headers.Authorization,'Bearer '+first);
  assert.equal(opts.body,undefined);
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  assert(!fs.readFileSync(file,'utf8').includes(first));
  assert(!JSON.stringify([enabled,ds.card(),await ds.configure()]).includes(first));
  assert.equal(unified().percentLeft,44.68);
  organizer.save({remove:true});
  await ds.refresh();
  assert.equal(calls.length,1);
  const at = ds.card().updatedAt;
  now += 135000;
  assert(ds.card().stale);
  assert.equal(ds.card().updatedAt,at);
  response = ok('0.00');
  await Promise.all([ds.refresh(),ds.refresh()]);
  assert.equal(calls.length,2);
  assert.equal(ds.card().percentLeft,0);
  assert.equal(ds.card().stale,false);
  ds = start();
  assert.equal(unified().valueText,'--');
  await ds.refresh();
  assert.equal(unified().valueText,'¥0.00');
  for (response of [{status:401},{status:403},{status:429},{status:500},new Error(first),
    ok(''),ok('NaN'),ok(null),ok('1','EUR'),{ok:true,json:async()=>({balance_infos:[]})}]) {
    await ds.refresh(true);
    assert.equal(unified().valueText,'--');
    assert.equal(unified().percentLeft,null);
    assert(ds.card().error && !ds.card().error.includes(first));
  }
  response = ok('2.13','USD');
  assert.equal((await ds.configure({op:'refresh'})).amount,'$2.13');
  assert.equal(ds.card().percentLeft,null);
  response = {status:401};
  assert((await ds.configure({op:'enable',key:second})).error);
  assert.equal(ds.card().valueText,'$2.13');
  let resolve;
  response = new Promise(r=>{resolve=r;});
  const old = ds.refresh(true);
  response = ok('102.00');
  await ds.configure({op:'enable',key:second});
  resolve(ok('5'));
  await old;
  assert.equal(ds.card().percentLeft,100);
  assert.equal(ds.card().valueText,'¥102.00');
  const locked = createBalance(home,{isEncryptionAvailable:()=>false},fetchTest);
  await locked.refresh();
  assert.equal(locked.card().valueText,'--');
  await ds.configure({op:'local'});
  assert(!fs.existsSync(file));
  assert.equal(unified().valueText,'¥88.00');
  console.log('PASS: DeepSeek official balance, polling, time, currencies, isolation, switching and recovery.');
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(home,{recursive:true,force:true}));
