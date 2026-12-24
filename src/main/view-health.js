'use strict';

// A native window can exist indefinitely without ever running its page script.
// Only the expected renderer can acknowledge initialization. Replace a broken
// window (including its stalled navigation) rather than reloading healthy views.
function watchView(win, file, { ready, failed, timeout = 12000 }) {
  const page = win.webContents;
  let state = 'loading';
  const timer = setTimeout(() => fail('startup-timeout'), timeout);
  function fail(reason) {
    if (state === 'closed' || state === 'failed' || win.isDestroyed()) return;
    state = 'failed';
    clearTimeout(timer);
    failed(reason);
  }
  win.once('closed', () => {
    state = 'closed';
    clearTimeout(timer);
  });
  page.on('render-process-gone', () => fail('renderer-gone'));
  page.on('did-fail-load', (_, code, _message, _url, mainFrame) => {
    if (mainFrame && code !== -3) fail('load-error-' + Math.abs(code));
  });
  win.loadFile(file).catch(() => {
    if (state === 'loading') fail('load-rejected');
  });
  return event => {
    if (state !== 'loading' || event.sender !== page || !event.senderFrame ||
        event.senderFrame !== page.mainFrame) return;
    state = 'ready';
    clearTimeout(timer);
    ready();
  };
}
module.exports = { watchView };
