'use strict';

function createReminderSettings() {
  const controls = new Map();
  const preset = byId('only-orca'), undo = byId('undo-modes');
  const reopen = byId('reopen-page'), status = byId('source-status');
  let snapshot = null, saving = false;
  const policy = NotificationPolicy;

  function sync(settings) {
    reopen.value = settings.resumeLastPage ? 'last' : 'home';
    reopen.disabled = saving;
    preset.disabled = saving || policy.mode(settings, 'orca') === 'disabled';
    preset.title = preset.disabled ? '请先在下方开启 Orca 消息接入' : '其他软件改为仅收件箱，已忽略的保持忽略';
    undo.hidden = !snapshot;
    undo.disabled = saving;
    for (const [source, select] of controls) {
      const value = policy.mode(settings, source);
      select.value = value;
      select.disabled = saving || value === 'disabled';
    }
  }
  async function update(patch, message, previous = null) {
    if (saving) return;
    saving = true;
    sync(appState.settings);
    try {
      if (api) {
        await api.saveState({settings:patch});
        Object.assign(appState.settings, patch);
      } else persist({settings:patch});
      if (patch.notificationModes) {
        snapshot = previous;
        status.textContent = message;
      } else toast('再次打开的页面已更新');
    } catch {
      toast('设置未保存，请重试');
    } finally {
      saving = false;
      sync(appState.settings);
    }
  }

  Object.entries(policy.hosts).forEach(([source, name], index) => {
    const row = element('label', 'source-choice');
    const select = element('select');
    select.setAttribute('aria-label', name + ' 通知方式');
    select.dataset.source = source;
    for (const [value, text] of Object.entries(policy.modes)) select.add(new Option(text, value));
    const off = new Option('接入已关闭', 'disabled');
    off.hidden = off.disabled = true;
    select.add(off);
    row.append(element('span', '', name), select);
    byId(index < 6 ? 'primary-sources' : 'extra-sources').append(row);
    controls.set(source, select);
    select.onchange = () => update({notificationModes:{...appState.settings.notificationModes, [source]:select.value}},
      name + ' 已设为「' + policy.modes[select.value] + '」');
  });

  reopen.onchange = () => update({resumeLastPage:reopen.value === 'last'});
  preset.onclick = () => {
    const settings = appState.settings;
    const previous = {...settings.notificationModes}, next = {...previous};
    for (const source of controls.keys()) {
      const current = policy.mode(settings, source);
      if (source === 'orca') {
        if (current === 'disabled') return;
        if (current === 'ignore' || current === 'inbox') next.orca = 'spaced';
      } else if (current !== 'disabled' && current !== 'ignore') next[source] = 'inbox';
    }
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    return update({notificationModes:next}, '其他已接入的软件只进收件箱，已忽略的仍忽略。专注计时不受影响。', snapshot || previous);
  };
  undo.onclick = () => snapshot && update({notificationModes:snapshot}, '已恢复之前的通知方式');
  return {sync};
}
