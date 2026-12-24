'use strict';

const { clean, ids } = require('./notifications');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keep URLs and account checks in the main process. The UI can select an event,
// never a scheme, destination, executable, file path or command-line argument.
function createSessionTargets({ threadTitle, openUrl, openApp }) {
  const routes = new WeakMap();
  function bind(item, payload, localBot) {
    if (item.isBadge || item.isMinimal) return;
    const {sessionId} = ids(payload);
    if (!uuid.test(sessionId)) return;
    if (item.engine === 'codex') {
      const title = clean(threadTitle(sessionId) || item.sessionTitle, 56);
      if (title) item.sessionTitle = title;
      if (item.source !== 'codex') return;
      routes.set(item, {url:'codex://threads/' + sessionId});
      item.destination = 'thread';
    } else if (item.source === 'grok' && item.isReply && typeof localBot === 'function') {
      // A replica identifies the bot, not an individual nested task.
      routes.set(item, {url:'grokbot://app/v1/agent?id=' + sessionId, current:localBot});
      item.destination = 'bot';
    }
  }
  async function open(item) {
    const route = routes.get(item);
    if (!route) return openApp(item.source);
    try {
      if ((!route.current || await route.current()) && await openUrl(item.source,route.url)) return true;
    } catch { /* Keep this reminder and offer a deliberate app-only retry. */ }
    routes.delete(item);
    item.destination = 'fallback';
    return false;
  }
  return {bind,open};
}

module.exports = {createSessionTargets};
