'use strict';

// source is the app the user worked in, even if another provider ran the turn.
const NotificationPolicy = (() => {
  const hosts = {
    orca:'Orca', codex:'Codex', claude:'Claude', gemini:'Gemini',
    antigravity:'Antigravity', 'cc-cloud':'CC Cloud', grok:'Grok Bot', gpt:'ChatGPT',
    deepseek:'DeepSeek Harness', cursor:'Cursor', opencode:'OpenCode', windsurf:'Windsurf', custom:'其他来源',
  };
  const modes = { all:'全部弹窗', spaced:'减少弹窗', important:'仅需处理时弹窗', inbox:'仅收件箱', ignore:'忽略新消息' };
  function mode(settings, source) {
    if (source === 'timer') return 'all';
    if ((source === 'orca' && settings.orcaNotifyEnabled === false) ||
        (source === 'cc-cloud' && settings.ccCloudNotifyEnabled === false)) return 'disabled';
    const saved = settings.notificationModes?.[source];
    return Object.hasOwn(modes, saved) ? saved : source === 'orca' ? 'spaced' : 'all';
  }
  function urgent(item) {
    return item.status === 'warning' || item.status === 'error';
  }
  function acceptsPopup(settings, item) {
    const value = mode(settings, item.source);
    return value === 'all' || value === 'spaced' || (value === 'important' && urgent(item));
  }
  function createGate(clock = Date.now) {
    const last = new Map();
    return {
      allow(settings, item, queue) {
        if (!acceptsPopup(settings, item)) return false;
        if (mode(settings, item.source) !== 'spaced' || urgent(item)) return true;
        const now = clock(), delta = now - last.get(item.source);
        if (delta >= 0 && delta < 15000) return false;
        // At most one ordinary result for this host may wait behind a different app.
        if (queue) return !queue.some(old => old.source === item.source && !urgent(old));
        last.set(item.source, now);
        return true;
      },
      reset(source) { last.delete(source); },
    };
  }
  return { hosts, modes, mode, urgent, acceptsPopup, createGate };
})();
if (typeof module !== 'undefined') module.exports = NotificationPolicy;
