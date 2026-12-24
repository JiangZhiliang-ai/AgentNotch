'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('islandAPI', {
  viewReady: () => ipcRenderer.send('view:ready'),
  platform: process.platform,
  onLayout: (cb) => subscribe('island:layout', (_event, metrics) => cb(metrics)),
  resizeAlertHeight: (height) => ipcRenderer.send('island:alert-height', height),
  onQuota: (cb) => subscribe('island:quota', (_event, data) => cb(data)),
  setPlatformOrder: (order) => ipcRenderer.send('island:order:set', order),
  openPlatformApp: (platformId) => ipcRenderer.send('island:open-app', platformId),
  activateHistoryItem: (eventId) => ipcRenderer.invoke('island:activate-history', eventId),
  dismissHistoryItem: (eventId) => ipcRenderer.send('island:dismiss-history', eventId),
  clearHistory: () => ipcRenderer.send('island:clear-history'),
  openMainPanel: () => ipcRenderer.send('island:open-main-panel'),
  dismissQuota: () => ipcRenderer.send('island:dismiss-quota'),
  onTaskNotification: (cb) =>
    subscribe('task-notification:show', (_event, notification) => cb(notification)),
  onTaskNotificationQueue: (cb) =>
    subscribe('task-notification:queue', (_event, count) => cb(count)),
  onTaskNotificationHide: (cb) =>
    subscribe('task-notification:hide', (_event, eventId) => cb(eventId)),
  taskNotificationDismissed: (eventId) =>
    ipcRenderer.send('task-notification:dismissed', eventId),
  activateTaskNotification: (eventId) =>
    ipcRenderer.invoke('task-notification:activate', eventId),
  taskNotificationHover: (paused) =>
    ipcRenderer.send('task-notification:hover', paused === true),
});
