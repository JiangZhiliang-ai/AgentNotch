'use strict';
const assert = require('node:assert/strict');
const { parseGeminiUsage, parseUsagePage, parseGeminiCli, createGeminiMonitor, geminiFailure } = require('../src/main/gemini-usage');
const { addresses } = require('../src/main/gemini-route');

const hourly = { poolType: 'GXU_FIVE_HOURLY', percentageUsed: 0.24, gxu: { windowRefreshesAt: '2030-05-01T12:50:00Z' } };
const weekly = { poolType: 'GXU_WEEKLY', percentageUsed: 0.63, gxu: { windowRefreshesAt: '2030-05-05T08:12:00Z' } };
function body(...pools) {
  return ")]}'\n" + JSON.stringify([{ data: {} }, { data: { viewer: { rpcs: { getUsageInfo: { pools } } } } }]);
}
const modern = { if_can_see_usage_limits: { rpcs: { getUsageInfo: { pools: [weekly, hourly] } } } };
assert.equal(parseGeminiUsage(JSON.stringify([{data:{viewer:modern}}])).percentLeft, 76);
assert.throws(() => parseGeminiUsage('[{"data":null,"errors":[{"errorType":"VALIDATION_ERROR"}]}]'), /FORMAT/);
const sample = parseGeminiUsage(body(weekly, hourly));
assert.equal(sample.percentLeft, 76);
assert.equal(sample.weeklyLeft, 37);
assert.equal(sample.resetsAt, hourly.gxu.windowRefreshesAt);
assert.equal(sample.weeklyResetsAt, weekly.gxu.windowRefreshesAt);
assert.equal(parseGeminiUsage(body(weekly)).fiveHour, null);
assert.equal(parseGeminiUsage(body(weekly)).subText, '7天剩余');
assert.equal(parseGeminiUsage(body(hourly,{...weekly,gxu:null})).weeklyResetsAt, null);
const cli = parseGeminiCli({provider:'gemini',primary:{windowMinutes:10080,usedPercent:100,resetsAt:weekly.gxu.windowRefreshesAt}});
assert.equal(cli.fiveHour,null);
assert.equal(cli.weeklyLeft,0);
assert.equal(cli.weeklyResetsAt,weekly.gxu.windowRefreshesAt);
assert.equal(parseGeminiUsage(body({ ...hourly, percentageUsed: 0 })).percentLeft, 100);
assert.equal(parseGeminiUsage(body({ ...hourly, percentageUsed: 1 })).percentLeft, 0);
assert.throws(() => parseGeminiUsage(body({ ...hourly, percentageUsed: null })), /NO_WINDOWS/);
assert.throws(() => parseGeminiUsage('[{"data":{"viewer":null}}]'), /AUTH/);
assert.throws(() => parseGeminiUsage('<html>'), /HTML/);
assert.throws(() => parseGeminiUsage('[]'), /FORMAT/);
assert.equal(parseGeminiCli({ provider: 'gemini', primary: { usedPercent: 29 }, secondary: { usedPercent: 90 } }).percentLeft, 71);
assert.throws(() => parseGeminiCli({ provider: 'antigravity', primary: { usedPercent: 42 } }), /AUTH/);
const records = ['127.0.0.1','10.0.0.1','192.168.0.1','198.18.0.4','169.254.169.254','bad','142.251.150.2']
  .map(data => ({ type: 1, name: 'gemini.google.com.', data }));
records.push({ type: 1, name: 'different.example.', data: '1.1.1.1' });
assert.deepEqual(addresses({ Status: 0, Answer: records }).map(r => r.data), ['142.251.150.2']);

const embedded = JSON.stringify(modern);
const pageText = '<html><script>window.initial=' + JSON.stringify(embedded) + '</script>';
assert.equal(parseUsagePage(pageText).percentLeft, 76);
assert.equal(parseUsagePage(embedded).weeklyLeft, 37);
assert.equal(parseUsagePage(embedded).weeklyResetsAt,weekly.gxu.windowRefreshesAt);
assert.throws(() => parseUsagePage('<html>90% GXU_WEEKLY</html>'), /PAGE_FORMAT/);
assert.throws(() => parseUsagePage('{"getUsageInfo":{"pools":[]}}'), /NO_WINDOWS/);
assert.throws(() => parseUsagePage(embedded.slice(0, -8)), /PAGE_FORMAT/);

const now = Date.UTC(2026, 11, 16, 10, 30);
const lastGood = { ...sample, updatedAt: now };
const network = new Error('NETWORK');
const stale = geminiFailure(lastGood, network, now + 45000);
assert.equal(stale.stale, true);
assert.equal(stale.updatedAt, now);
assert.equal(stale.attemptedAt, now + 45000);
assert.equal(geminiFailure(stale, network, now + 135000).percentLeft, null);
assert.equal(geminiFailure(lastGood, network, now + 2000, true).percentLeft, null);
assert.equal(geminiFailure(lastGood, new Error('AUTH'), now + 1000).percentLeft, null);
const reset = {percentLeft: 33, resetsAt: new Date(now + 1000).toISOString()};
assert.equal(geminiFailure({updatedAt:now,...reset},network,now+1500).percentLeft,null);
const partial = geminiFailure({...lastGood, fiveHour:reset},network,now+1500);
assert.equal(partial.fiveHour,null);
assert.equal(partial.weeklyLeft,37);
assert.equal(geminiFailure({...lastGood, weekly:reset},network,now+1500).weeklyLeft,null);
assert.equal(geminiFailure({...lastGood, fiveHour:reset,weekly:reset},network,now+1500).percentLeft,null);

async function testMonitor() {
  let reads = 0;
  const partition = {
    cookies: { get: async () => [{ name: 'SID' }] },
    fetch: async (url, opts) => {
      assert.equal(new URL(url).hostname, 'gemini.google.com');
      assert.equal(opts.credentials, 'include');
      reads++;
      return { ok: true, status: 200, text: async () => body(hourly, weekly) };
    },
  };
  const monitor = createGeminiMonitor({}, partition, () => assert.fail('Unexpected CLI fallback'));
  const [one, two] = await Promise.all([monitor.fetch(), monitor.fetch()]);
  assert.deepEqual(one, two);
  assert.equal(reads, 1);
  const rejected = { ok: false, status: 401 };
  const fullPage = { ok: true, status: 200, url: 'https://gemini.google.com/usage', text: async () => pageText };
  const ok = { ok: true, status: 200, text: async () => body(hourly, weekly) };
  const queue = [rejected, fullPage, ok, rejected, fullPage];
  partition.fetch = async (url, opts) => {
    const response = queue.shift();
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.cache, 'no-store');
    assert.equal(new URL(url).origin, 'https://gemini.google.com');
    assert.equal(new URL(url).pathname === '/usage', response === fullPage);
    return response;
  };
  for (const source of ['usage-page', 'session', 'usage-page']) {
    const result = await monitor.fetch();
    assert.equal(result.source, source);
    assert.equal(result.percentLeft, 76);
    assert.equal(result.weeklyLeft, 37);
    if (source === 'usage-page') assert.equal(result.recoveredFrom, 'HTTP_401');
  }
  assert.equal(queue.length, 0);
  // Electron 44 rejects redirect:manual on a redirect instead of exposing a response.
  const redirect = new Error('Redirect was cancelled');
  const follow = [];
  partition.fetch = async (url, options) => {
    follow.push([new URL(url).pathname, options.redirect]);
    if (options.redirect === 'manual') throw redirect;
    return fullPage;
  };
  const recovered = await monitor.fetch();
  assert.equal(recovered.recoveredFrom, 'REDIRECT');
  assert.equal(recovered.source,'usage-page');
  assert.equal(recovered.percentLeft,76);
  assert.equal(recovered.weeklyLeft,37);
  assert.equal(follow.length,2);
  assert.deepEqual(follow[1],['/usage','follow']);
  partition.fetch = async (_, options) => {
    if (options.redirect === 'manual') throw redirect;
    return { ...fullPage, url:'https://www.google.com/sorry/index' };
  };
  await assert.rejects(monitor.fetch(), /VERIFY/);
  assert.equal(geminiFailure(lastGood,new Error('VERIFY'),now+1000).percentLeft,null);
  const loop = new Error('net::ERR_TOO_MANY_REDIRECTS');
  assert.equal(geminiFailure(null,loop,now).code,'REDIRECT');
  partition.fetch = async (_, options) => {
    if (options.redirect === 'manual') throw redirect;
    throw loop;
  };
  await assert.rejects(monitor.fetch(), /ERR_TOO_MANY_REDIRECTS/);
  assert.equal(geminiFailure(null,{name:'TimeoutError',message:'timeout'},now).code,'TIMEOUT');
  const loginPage = { ...fullPage, url: 'https://accounts.google.com/ServiceLogin' };
  queue.push(rejected, loginPage, ok, rejected, loginPage, rejected);
  partition.fetch = async () => queue.shift();
  assert.equal((await monitor.fetch()).retried, true);
  await assert.rejects(monitor.fetch(), /AUTH/);
  assert.equal(queue.length, 0);
  queue.push(rejected, { ok: false, status: 429 });
  await assert.rejects(monitor.fetch(), /HTTP_429/);
  assert.equal(queue.length, 0);
  partition.fetch = async () => ({ ok: false, status: 429 });
  await assert.rejects(monitor.fetch(), /HTTP_429/);
  partition.cookies.get = async () => [];
  await assert.rejects(monitor.fetch(true), /AUTH/);
  console.log('PASS: Gemini session, response parsing, quota windows, network filters, request coalescing and errors.');
}
testMonitor().catch(err => { console.error(err); process.exitCode = 1; });
