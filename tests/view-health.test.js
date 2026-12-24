'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { watchView } = require('../src/main/view-health');

function fixture(reject = false) {
  const win = new EventEmitter();
  const page = win.webContents = new EventEmitter();
  page.mainFrame = {};
  win.loadFile = () => reject ? Promise.reject(Error('test')) : Promise.resolve();
  win.isDestroyed = () => false;
  const events = [];
  const ack = watchView(win, 'index.html', {
    ready: () => events.push('ready'), failed: reason => events.push(reason), timeout: 15,
  });
  const ready = () => ack({ sender: page, senderFrame: page.mainFrame });
  return {win, page, ack, ready, events};
}

(async () => {
  const stalled = fixture(), closed = fixture(), normal = fixture(), missing = fixture(true), failed = fixture();
  stalled.page.emit('did-finish-load');
  stalled.ack({sender: stalled.page, senderFrame: {}});
  stalled.ack({sender: normal.page, senderFrame: stalled.page.mainFrame});
  closed.win.emit('closed');
  closed.ready();
  normal.page.emit('did-fail-load', {}, -3, '', '', true);
  normal.page.emit('did-fail-load', {}, -6, '', '', false);
  normal.ready();
  normal.ready();
  failed.page.emit('did-fail-load', {}, -6, '', '', true);
  failed.ready();
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(stalled.events, ['startup-timeout']);
  assert.deepEqual(closed.events, []);
  assert.deepEqual(missing.events, ['load-rejected']);
  assert.deepEqual(failed.events, ['load-error-6']);
  assert.deepEqual(normal.events, ['ready']);
  normal.page.emit('render-process-gone');
  normal.page.emit('render-process-gone');
  assert.deepEqual(normal.events, ['ready','renderer-gone']);
  console.log('view health tests passed');
})().catch(err => { console.error(err); process.exitCode = 1; });
