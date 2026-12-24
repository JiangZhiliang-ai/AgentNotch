'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('workbenchApi', {
  viewReady: () => ipcRenderer.send('view:ready'),
  onServicesReady: cb => ipcRenderer.once('wb:services-ready', () => cb()),
  noteImage: (op,arg) => ipcRenderer.invoke('wb:note-image',op,arg),
  getState: () => ipcRenderer.invoke('wb:state:get'),
  saveState: (patch) => ipcRenderer.invoke('wb:state:update', patch),
  resetLayout: () => ipcRenderer.invoke('wb:layout:reset'),
  getQuotas: (force) => ipcRenderer.invoke('wb:quotas:get', { force: Boolean(force) }),
  openPlatformApp: (platformId) => ipcRenderer.invoke('wb:app:open', platformId),
  copyText: (text) => ipcRenderer.invoke('wb:clip:copy', String(text || '')),
  clipUsage: () => ipcRenderer.invoke('wb:clip:usage'),
  clipLimits: (input, confirmation) => ipcRenderer.invoke('wb:clip:limits', input, confirmation),
  restoreClip: id => ipcRenderer.invoke('wb:clip:restore', id),
  removeClips: ids => ipcRenderer.invoke('wb:clip:remove', ids),
  deepseekBalance: input => ipcRenderer.invoke('wb:deepseek:balance',input),
  organizerConfig: input => ipcRenderer.invoke('wb:organizer:config',input),
  organize: input => ipcRenderer.invoke('wb:organizer:run',input),
  asrConfig: input => ipcRenderer.invoke('wb:asr:config',input),
  asrStart: options => ipcRenderer.invoke('wb:asr:start',options),
  asrAudio: (token,bytes) => ipcRenderer.send('wb:asr:audio',token,bytes),
  asrEnd: (token,cancel) => ipcRenderer.invoke('wb:asr:end',token,cancel),
  onAsr: cb => ipcRenderer.on('wb:asr:event',(_event,data)=>cb(data)),
  saveTranscript: (id,text,incomplete) => ipcRenderer.invoke('wb:asr:save',id,text,incomplete),
  saveRecording: (payload) => ipcRenderer.invoke('wb:rec:save', payload),
  readRecording: id => ipcRenderer.invoke('wb:rec:read', id),
  revealRecording: id => ipcRenderer.invoke('wb:rec:reveal', id),
  recordingBusy: phase => ipcRenderer.send('wb:rec:busy', phase),
  onRecordingBlocked: cb => ipcRenderer.on('wb:rec:quit-blocked', () => cb()),
  timerDone: () => ipcRenderer.invoke('wb:timer:done'),
  deleteRecording: (id) => ipcRenderer.invoke('wb:rec:delete', String(id || '')),
  getCCMode: () => ipcRenderer.invoke('wb:cc:mode'),
  onCCMode: cb => ipcRenderer.on('wb:cc:mode', (_event, mode) => cb(mode)),
  getHookStatus: () => ipcRenderer.invoke('wb:hooks:status'),
  switchHooks: () => ipcRenderer.invoke('wb:hooks:switch'),
  refreshGemini: () => ipcRenderer.invoke('wb:gemini:refresh'),
  loginGemini: () => ipcRenderer.invoke('wb:gemini:login'),
  onPanelHidden: cb => ipcRenderer.on('wb:panel:hidden', () => cb()),
  hideMainWindow: () => ipcRenderer.invoke('wb:window:hide'),
  resizePanelHeight: (height) => ipcRenderer.send('wb:panel:height', Number(height) || 0),
  triggerDemoAlert: (source) => ipcRenderer.invoke('wb:island:demo', String(source || 'codex')),
  onStateUpdated: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('wb:state:updated', listener);
    return () => ipcRenderer.removeListener('wb:state:updated', listener);
  },
  onQuotasUpdated: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('wb:quotas:updated', listener);
    return () => ipcRenderer.removeListener('wb:quotas:updated', listener);
  },
  onNotificationArrived: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('wb:notify:arrived', listener);
    return () => ipcRenderer.removeListener('wb:notify:arrived', listener);
  },
  onPanelMetrics: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('wb:panel:metrics', listener);
    return () => ipcRenderer.removeListener('wb:panel:metrics', listener);
  },
});
