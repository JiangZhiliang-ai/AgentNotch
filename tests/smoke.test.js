'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createStore } = require('../src/main/store');

const tmpFile = path.join(os.tmpdir(), `agentnotch-smoke-${Date.now()}.json`);
const store = createStore(tmpFile);

// 1. Default layout has 7 approved modules (including home Todo card; no music/mirror/links/vault)
const init = store.getState();
assert.equal(init.layout.length, 7);
const ids = new Set(init.layout.map((x) => x.id));
assert.deepEqual(ids, new Set(['ai', 'todo', 'clip', 'timer', 'notes', 'recorder', 'commands']));

// 2. Folder todo persistence
store.update({
  folders: [...init.folders, { id: 'f-test', name: '开源发布', icon: '🚀', system: false }],
  scratchNote: '测试实时草稿同步',
});
const reloaded = createStore(tmpFile).getState();
assert.ok(reloaded.folders.some((f) => f.id === 'f-test'));
assert.equal(reloaded.scratchNote, '测试实时草稿同步');

// 3. Clipboard dedupe & URL fav detection
store.addClip({ text: 'https://github.com/example/repo', fav: true });
store.addClip({ text: 'https://github.com/example/repo', fav: true });
assert.equal(store.getState().clips.length, 1);

// 4. Required renderer files exist and removed modules stay absent
const html = fs.readFileSync(path.join(__dirname, '../src/renderer/index.html'), 'utf8');
assert.ok(html.includes('id="page-home"'));
assert.ok(html.includes('id="page-todo"'));
assert.ok(html.includes('id="page-clip"'));
assert.ok(html.includes('id="page-notes"'));
assert.ok(html.includes('id="page-recordings"'));
assert.ok(html.includes('id="page-settings"'));
assert.ok(!html.includes('id="page-vault"'));
assert.ok(!html.includes('id="page-links"'));

// 5. Strict quota isolation: Gemini section must NEVER reference Antigravity's entry/reset
const agentUsageSrc = fs.readFileSync(path.join(__dirname, '../src/main/agent-usage.js'), 'utf8');
const geminiStart = agentUsageSrc.indexOf('// 3. Gemini');
const grokStart = agentUsageSrc.indexOf('// 4. Grok Bot');
assert.ok(geminiStart > 0 && grokStart > geminiStart, 'Could not locate Gemini quota block');
const geminiBlock = agentUsageSrc.slice(geminiStart, grokStart);
assert.ok(!geminiBlock.includes('agEntry') && !geminiBlock.includes('agReset'), 'Gemini must not fall back to Antigravity quota');
const { buildUnifiedQuotaCards } = require('../src/main/agent-usage');
const isolatedCards = buildUnifiedQuotaCards({ externalUsage: {}, home: '/tmp/nonexistent-agentnotch-home' });
const gCard = isolatedCards.find((c) => c.id === 'gemini');
const agCard = isolatedCards.find((c) => c.id === 'antigravity');
assert.ok(gCard && gCard.valueText === '--' && gCard.percentLeft === null, 'Unlinked Gemini must show -- instead of borrowing another provider');
if (agCard && agCard.percentLeft !== null) {
  assert.notEqual(gCard.percentLeft, agCard.percentLeft, 'Gemini must not mirror Antigravity percentLeft');
}

// 6. The card must distinguish an unavailable quota from a genuine zero.
const geminiCard = gemini => buildUnifiedQuotaCards({
  externalUsage: { gemini, antigravity: { percentLeft: 83 } }, home: '/tmp/nonexistent-agentnotch-home',
}).find(c => c.id === 'gemini');
const zero = geminiCard({ percentLeft: 0, subText: '5小时剩余' });
assert.equal(zero.valueText, '0%');
assert.equal(zero.subText, '5小时剩余');
const failure = geminiCard({ percentLeft: null, status: '连接失败', code: 'NETWORK' });
assert.equal(failure.valueText, '--');
assert.equal(failure.retry, true);
assert.equal(geminiCard({ percentLeft: null, code: 'AUTH' }).retry, false);
const recent = { ...failure, percentLeft: 61, updatedAt: Date.now() - 45000, stale: true, code: 'NETWORK' };
const previousCard = geminiCard(recent);
assert.equal(previousCard.valueText, '旧 61%');
assert.match(previousCard.subText, /^上次 /);
assert.equal(previousCard.retry, true);
assert.equal(geminiCard({ ...recent, updatedAt: Date.now() - 136000 }).valueText, '--');
assert.equal(geminiCard({ ...recent, resetsAt: new Date(Date.now() - 1000).toISOString() }).valueText, '--');

fs.rmSync(tmpFile, { force: true });
console.log('PASS: store persistence, 7-module Bento layout, clipboard dedupe, 4-entry UI structure, and strict quota isolation.');
process.exit(0);
