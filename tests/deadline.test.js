'use strict';
const {dueInfo} = require('../src/renderer/deadline');
const assert = require('node:assert/strict');
const h = 3600000, due = Date.UTC(2026,11,18,12);
const left = (ms,mode,threshold) => dueInfo(due,due-ms,mode,threshold);
for (const threshold of [5,10]) {
  const auto = ms => left(ms,'auto',threshold);
  assert.equal(auto(24*h+1).tone,'normal');
  assert.equal(auto(24*h).tone,'soon');
  assert.equal(auto(threshold*h+1).face,'hours');
  assert.equal(auto(threshold*h).text,threshold===5?'05:00:00':'10:00:00');
  assert.equal(auto(threshold*h-1000).text,threshold===5?'04:59:59':'09:59:59');
  assert.equal(auto(1).text,'00:00:01');
  assert.equal(auto(1).tone,'soon');
  assert.deepEqual(auto(0),{text:'已到期',tone:'late',face:'late'});
  assert.equal(auto(-2*h).text,'逾期 2 小时');
}
assert.equal(left(7*h).text,'07:00:00');
assert.equal(left(7*h,'auto',5).text,'约 7 小时');
assert.equal(left(96*h,'hours').text,'约 96 小时');
assert.equal(left(7*h,'hours').text,'约 7 小时');
assert.equal(left(59000,'hours').text,'剩 1 分钟');
assert.equal(left(48*h,'clock').text,'48:00:00');
for (const mode of ['hours','clock','auto']) assert.equal(left(-1,mode).tone,'late');
console.log('PASS: 24h color, 5h/10h auto, fixed formats, deadline and overdue boundaries.');
