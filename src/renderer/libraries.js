'use strict';

const byId = id => document.getElementById(id);
function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function action(label, fn, cls = 'btn') {
  const btn = element('button', cls, label);
  btn.type = 'button';
  btn.onclick = e => { e.stopPropagation(); return fn(e); };
  return btn;
}

const actionIcons = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M9 15h6m-3-3v6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1"/>',
  edit: '<path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6m4-6v6"/>',
};
function iconAction(label, icon, fn) {
  const btn = action('', fn, 'icon-action action-' + icon);
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true">' + actionIcons[icon] + '</svg>';
  return btn;
}

async function saveItems(patch) {
  if (api) {
    const saved=await api.saveState(patch);
    if (patch.notes && saved?.notes) patch.notes=saved.notes;
  }
  else localStorage.setItem(FALLBACK_KEY, JSON.stringify({ ...appState, ...patch }));
  Object.assign(appState, patch);
}
function showDialog(title, body, confirmLabel, run, danger = false) {
  const dialog = byId('library-dialog');
  byId('dialog-title').textContent = title;
  const content = byId('dialog-content');
  content.replaceChildren(body);
  const cancel = action('取消', () => dialog.close(), 'btn ghost');
  const submit = action(confirmLabel, async () => {
    if (submit.disabled) return;
    submit.disabled = cancel.disabled = true;
    try {
      if (await run() !== false) dialog.close();
    } catch {
      content.querySelector('.save-error')?.remove();
      content.append(element('div', 'save-error', '操作失败，请检查文件和可用磁盘空间后重试。'));
    } finally { submit.disabled = cancel.disabled = false; }
  }, danger ? 'btn danger' : 'btn primary');
  dialog.oncancel = e => { if (submit.disabled) e.preventDefault(); };
  byId('dialog-actions').replaceChildren(cancel, submit);
  dialog.showModal();
  if (body instanceof HTMLTextAreaElement) {
    body.oninput = () => { submit.disabled = !body.value.trim(); };
    body.oninput();
    body.onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing && (e.metaKey || e.ctrlKey)) submit.click();
    };
    body.focus();
  } else cancel.focus();
}
function editText(title, text, save) {
  const box = element('textarea','inp');
  box.placeholder = '输入内容，按 ⌘ + 回车保存';
  box.setAttribute('aria-label',title);
  box.value = text;
  showDialog(title, box, '保存', () => save(box.value.trim()));
}
function confirmRemoval(label, message, remove, confirmLabel = '删除') {
  showDialog(label, message, confirmLabel, remove, true);
}
const short = text => Array.from(String(text || '').trim()).slice(0,56).join('');
const created = ms => ms ? new Date(ms).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '';
let selectedNote = 'live';
let todoDraft = '';

function renderNoteList(items, selected, choose, getLabel, actions, info, empty) {
  const list = byId('note-list');
  const detail = byId('note-detail');
  list.replaceChildren();
  detail.replaceChildren();
  const current = items.find(i => i.id === selected) || items[0];
  if (!current) {
    detail.append(element('div','library-empty',empty));
    return;
  }
  for (const item of items) {
    const row = action('', () => choose(item.id), 'folder-item' + (item === current ? ' active' : ''));
    row.append(element('span','',getLabel(item)));
    row.title = getLabel(item);
    row.setAttribute('aria-pressed', String(item === current));
    list.append(row);
  }
  const toolbar = element('div','library-toolbar');
  const controls = element('div','row-gap');
  controls.append(...actions(current));
  toolbar.append(element('div','muted',info(current)), controls);
  detail.append(toolbar, noteDetail(current));
  list.querySelector('.active')?.scrollIntoView({block:'nearest'});
}

function renderNotesPage() {
  const matchesGroup = groupSelector('note',appState.notes,renderNotesPage);
  const rows = appState.notes.filter(matchesGroup);
  if (!groupValues.note) rows.unshift(liveNote());
  renderNoteList(rows,selectedNote,id => { selectedNote = id; renderNotesPage(); },
    n => n.organization?.title || n.title, n => {
      const live = n.id === 'live';
      const actions = [action('编辑', () => editNote(n))];
      if (n.body?.trim()) actions.unshift(action('复制文字', () => copyText(n.body)));
      if (!live) actions.push(organizeButton('note',n));
      if (!live) actions.push(action('删除', () => confirmRemoval('删除这篇归档笔记？',
        short(n.organization?.title || n.title) + '\n首页随笔记保持不变。', async () => {
          await saveItems({notes:appState.notes.filter(item => item.id !== n.id)});
          selectedNote = 'live';
          renderNotesPage();
        }), 'btn danger'));
      return actions;
    },n => n.id === 'live' ? '首页随笔记 · 归档后可整理' : (n.organization?.group || '未分组') + ' · ' + created(n.createdAt),'没有匹配的笔记');
}

async function removeClips(ids) {
  if (api) appState.clips = await api.removeClips(ids);
  else await saveItems({clips:appState.clips.filter(c => !ids.includes(c.id))});
}

function showClipDetail(clip) {
  const detail = element('div','clip-detail');
  const info = element('div','clip-facts');
  function field(title,value) {
    info.append(element('span','muted',title),element('div','',value));
  }
  field(clip.observedChange ? '复制时间' : '记录时间',clipStamp(clip.createdAt));
  if (clip.organization?.title) field('收藏标题',clip.organization.title);
  if (clip.organization?.group) field('收藏分组',clip.organization.group);
  field('前台应用',clip.sourceApp || (clip.observedChange === undefined ? '未记录（旧记录）' : '未记录'));
  if (clip.sourceUrl) {
    const address = element('div','source-address');
    const copy = action('复制地址',async () => {
      const ok = await copyText(clip.sourceUrl);
      copy.textContent = ok ? '已复制' : '重试';
      setTimeout(() => {copy.textContent = '复制地址';},1300);
    },'text-action');
    address.append(element('span','',clip.sourceUrl),copy);
    info.append(element('span','muted','来源网页'),address);
  } else field('来源网页','未记录');
  const link = clip.type !== 'image' && /^https?:\/\/\S+$/i.test((clip.text||'').trim());
  const body = clip.type === 'image' && clip.imageUrl ? element('img') : element('div','',clip.text);
  if (body.tagName === 'IMG') body.src = clip.imageUrl;
  detail.append(info,element('div','muted',link ? '复制的链接' : '复制的内容'),body);
  showDialog('剪贴详情',detail,copyLabel(clip),async () => {
    if (await copyClip(clip)) return true;
    const content = byId('dialog-content');
    content.querySelector('.save-error')?.remove();
    content.append(element('div','save-error','未复制成功，请重试。'));
    return false;
  });
}

function clipControls(clip, meta) {
  const actions = element('div','row-gap');
  const copy = action(clip.type === 'image' ? copyLabel(clip) : '复制', () => copyClip(clip,copy), 'text-action copy-action');
  actions.append(copy, action('查看', () => showClipDetail(clip),'text-action'),action('删除', () => confirmRemoval('删除这条剪贴记录？',clip.organization?.title ? clip.organization.title+'\n原网址和分组将一并移除。' : clip.original ? '将同时移除这条记录和本地原图，系统剪贴板保持不变。' : '仅移除应用中的这条记录，系统剪贴板保持不变。',async () => {
    await removeClips([clip.id]);
    renderClipsPage();
    updateHomeClipsInPlace();
  }),'text-action danger'));
  meta.append(actions);
}
function clearVisibleClips(rows, filtering) {
  const selected = new Set(rows.map(c => c.id));
  if (!selected.size) return;
  const fav = rows.filter(c => c.fav).length;
  confirmRemoval(filtering ? '清空当前筛选结果？' : '清空全部剪贴记录？',
    '将删除 ' + selected.size + ' 条记录及对应的本地原图' + (fav ? '，其中包括 ' + fav + ' 条收藏或链接' : '') + '。此操作无法撤销。', async () => {
      await removeClips([...selected]);
      renderClipsPage();
      updateHomeClipsInPlace();
      toast('已移除所选剪贴记录');
    }, '确认清空');
}

let recPhase = 'idle';
let recPending = null;
let pendingSpeech = null;
let currentAudio = null;
let recStartedAt = 0;
let recError = '';
function stopPlayback() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.remove();
    currentAudio = null;
  }
}
function syncRecording() {
  byId('notch-topbar').classList.toggle('recording-live',recPhase === 'recording');
  const label = {idle:'开始录音',request:'等待麦克风授权',recording:'停止并保存',saving:'正在保存',failed:'重试保存'}[recPhase];
  const blocked = ['request','saving'].includes(recPhase);
  const banner = byId('rec-status');
  banner.hidden = recPhase === 'idle';
  banner.replaceChildren();
  if (!banner.hidden) {
    const text = recPhase === 'recording' ? '录音中 ' + formatTimerText(recSeconds) :
      recPhase === 'failed' ? '录音暂未保存，请检查磁盘空间后重试。' : label;
    banner.append(element('span','',text));
    if (!blocked) banner.append(action(label,toggleRecording,'btn danger'));
    if (recPhase === 'failed') banner.append(action('放弃',() => confirmRemoval('放弃这段未保存录音？',
      '放弃后无法恢复。', () => { pendingSpeech = null; recPending = null; recSeconds = 0; recPhase = 'idle'; syncRecording(); },'放弃录音')));
  }
  const btn = byId('home-rec-btn');
  if (btn) {
    btn.classList.toggle('recording',recPhase === 'recording');
    btn.disabled = blocked;
    btn.title = recPhase==='idle' && speechConfig.auto ? '录音并实时转写' : label;
    btn.setAttribute('aria-label',btn.title);
    byId('home-rec-time').textContent = formatTimerText(recSeconds);
    byId('home-rec-label').textContent = recError || (recPhase==='recording' && speechJob?.live ? speechJob.status :
      recPhase==='idle' && speechConfig.auto ? '录音并实时转写' : label);
    const link = byId('rec-latest');
    link.hidden = !appState.recordings.length;
    link.textContent = '最近录音 ' + (appState.recordings[0]?.dur || '') + ' ↗';
    link.onclick = () => goPage('recordings');
  }
  byId('rec-toggle').textContent = recPhase==='idle' && speechConfig.auto ? '录音并实时转写' : label;
  const empty = byId('rec-list').querySelector('.library-empty');
  if (empty) empty.textContent = recPhase==='idle' ? '还没有录音。录音停止后会保存在这里。' : '录音结束后会保存在这里。';
  byId('rec-toggle').disabled = blocked || !!(speechJob && !speechJob.live);
  if (btn && recPhase==='idle' && speechJob) btn.disabled=true;
  for (const button of byId('rec-list').querySelectorAll('button')) {
    button.disabled=!!speechJob || recPhase!=='idle';
  }
  api?.recordingBusy?.(recPhase);
  schedulePanelResize(true);
}

async function saveAudio() {
  recPhase = 'saving';
  syncRecording();
  try {
    const base64 = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(recPending);
    });
    const saved = await api.saveRecording({base64,durationSec:recSeconds,mimeType:recPending.type});
    if (!saved?.ok) throw Error('Recording not saved');
    appState.recordings = saved.recordings;
    groupValues.recording='';
    recPending = null;
    const attempt = pendingSpeech;
    pendingSpeech = null;
    try {
      const result = await attempt;
      if (result) await storeSpeech(saved.entry.id,result);
      else if (!speechAttempted) toast('已保存到录音库 · ' + saved.entry.dur);
    } catch { toast('音频已保存，转写未完成，可在录音库补转'); }
    recSeconds = 0;
    recError = '';
    recPhase = 'idle';
    speechAttempted=false;
  } catch { recPhase = recPending ? 'failed' : 'idle'; }
  if (currentPage === 'recordings') renderRecordingsPage();
  syncRecording();
}

let speechAttempted=false;
async function toggleRecording() {
  if (recPhase === 'failed') return saveAudio();
  if (recPhase === 'recording') {
    recPhase = 'saving';
    syncRecording();
    if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    return;
  }
  if (recPhase !== 'idle') return;
  if (speechJob) return toast('请先结束转写');
  if (!api?.saveRecording) return toast('请在 AgentNotch 应用中录音');
  stopPlayback();
  recError = '';
  recPhase = 'request';
  syncRecording();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio:true});
    const chunks = [];
    const type = 'audio/webm;codecs=opus';
    const recorder = MediaRecorder.isTypeSupported(type) ? new MediaRecorder(stream,{mimeType:type}) : new MediaRecorder(stream);
    mediaRecorder = recorder;
    recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    recorder.onerror = () => { recError = '录音中断，请检查麦克风'; };
    recorder.onstop = () => {
      clearInterval(recTimer);
      recSeconds = Math.max(1,Math.round((Date.now()-recStartedAt)/1000));
      pendingSpeech = speechJob?.live ? finishSpeech(speechJob) : null;
      stream.getTracks().forEach(t => t.stop());
      mediaRecorder = null;
      recPending = new Blob(chunks,{type:recorder.mimeType || 'audio/webm'});
      if (recPending.size) void saveAudio();
      else {
        recPending = null;
        recSeconds = 0;
        recPhase = 'idle';
        recError = '没有录到音频，请重试';
        syncRecording();
        toast(recError);
      }
    };
    recorder.start(1000);
    recStartedAt = Date.now();
    recPhase = 'recording';
    speechAttempted = speechConfig.auto && speechConfig.configured;
    if (speechAttempted) void startSpeech({stream});
    recTimer = setInterval(() => {
      recSeconds = Math.floor((Date.now()-recStartedAt)/1000);
      if (byId('home-rec-time')) byId('home-rec-time').textContent = formatTimerText(recSeconds);
      if (recPhase === 'recording') byId('rec-status').firstChild.textContent = '录音中 ' + formatTimerText(recSeconds);
    }, 500);
    syncRecording();
  } catch (error) {
    stream?.getTracks().forEach(t => t.stop());
    mediaRecorder = null;
    recPhase = 'idle';
    recError = error.name === 'NotAllowedError' ? '请在系统设置中允许麦克风' : '麦克风不可用，请检查设备';
    syncRecording();
    toast(recError);
  }
}
function renderRecordingsPage() {
  stopPlayback();
  const list = byId('rec-list');
  list.replaceChildren();
  byId('rec-stats').textContent = '本机存储 · 共 ' + appState.recordings.length + ' 条';
  if (!appState.recordings.length) list.append(element('div','library-empty','还没有录音。点击「开始录音」，停止后会保存在这里。'));
  const matchesGroup=groupSelector('recording',appState.recordings,renderRecordingsPage);
  for (const rec of appState.recordings.filter(matchesGroup)) {
    const row = element('div','todo-row');
    row.dataset.recordingId=rec.id;
    const info = element('div');
    const controls = element('div','row-gap');
    info.append(element('b','',rec.organization?.title || rec.name),element('div','muted',created(rec.createdAt) + ' · ' + rec.dur));
    controls.append(organizeButton('recording',rec));
    if (rec.transcript) {
      info.append(element('div','rec-excerpt',(rec.incomplete?'部分转写 · ':'') + rec.transcript.slice(0,100)));
      controls.append(action('查看文字',()=>editTranscript(rec),'btn transcript-view'));
    }
    controls.append(action(rec.transcript ? '重新转写' : '转写',()=>requestSpeech(rec),'btn transcript-start'));
    const play = action('播放',async () => {
      if (recPhase !== 'idle') return toast('请先停止录音');
      stopPlayback();
      const player = element('audio');
      player.controls = true;
      currentAudio = player;
      try {
        const data = await api.readRecording(rec.id);
        if (currentAudio !== player) return;
        if (!data) { stopPlayback(); return toast('录音文件已移动或不存在'); }
        row.after(player);
        player.src = data;
        await player.play();
      } catch { if (currentAudio === player) { stopPlayback(); toast('无法播放，请检查录音文件'); } }
    });
    controls.append(play, action('在访达中显示', async () => {
      try { if (await api.revealRecording(rec.id)) return; } catch {}
      toast('找不到这段录音的本地文件');
    }), action('删除', () => confirmRemoval('移除这段录音？',(rec.organization?.title || rec.name) + '\n转写文本会一并移除。本地音频将移到废纸篓。若文件已不存在，只移除记录。',async () => {
      stopPlayback();
      const res = await api.deleteRecording(rec.id);
      appState.recordings = res.recordings;
      renderRecordingsPage();
      toast(res.missing ? '已移除失效记录' : '已将录音移到废纸篓');
    }),'btn danger'));
    row.classList.add('recording-row');
    row.append(info,controls);
    list.append(row);
  }
  syncRecording();
}

const clipBudgets = [100,250,500,1000,2000,5000,10000];
const limitLabel = mb => mb < 1000 ? mb + ' MB' : (mb/1000) + ' GB';
async function refreshUsage() {
  const label = byId('clip-usage');
  const max = appState.settings.clipMB || 1000;
  try {
    const mb = (api ? await api.clipUsage() : new Blob([JSON.stringify(appState.clips)]).size) / 1e6;
    const used = mb >= 1000 ? (mb/1000).toFixed(2) + ' GB' : mb > 0 && mb < 0.01 ? '< 0.01 MB' : mb.toFixed(2) + ' MB';
    label.textContent = '已用 ' + used + ' / ' + limitLabel(max) + ' · ' + appState.clips.length + ' 条';
    byId('usage-fill').style.width = Math.min(100,100*mb/max) + '%';
  } catch { label.textContent = '用量暂时不可用'; }
}

function initLimits() {
  const mb = byId('clip-mb'), days = byId('clip-days'), apply = byId('apply-limits');
  const current = appState.settings;
  mb.value = String(clipBudgets.indexOf(current.clipMB || 1000));
  days.value = String(current.clipDays || 14);
  const read = () => ({clipMB:clipBudgets[Number(mb.value)],clipDays:Number(days.value)});
  function preview() {
    const values = read();
    mb.setAttribute('aria-valuetext',byId('clip-mb-value').value = limitLabel(values.clipMB));
    days.setAttribute('aria-valuetext',byId('clip-days-value').value = values.clipDays + ' 天');
    apply.disabled = !api || (values.clipMB === (current.clipMB || 1000) && values.clipDays === (current.clipDays || 14));
  }
  async function save(confirmation) {
    apply.disabled = days.disabled = mb.disabled = true;
    try {
      const res = await api.clipLimits(read(),confirmation);
      if (res.confirmation) {
        if (confirmation) {
          byId('library-dialog').close();
          toast('剪贴内容已变化，请重新应用');
          return;
        }
        confirmRemoval('更改后将清理 ' + res.removed + ' 条记录',
          '其中包含 ' + res.favorites + ' 条收藏或链接。相关本地原图也会删除，无法撤销。',
          () => save(res.confirmation),'确认清理并应用');
        return;
      }
      Object.assign(appState.settings,res.settings);
      appState.clips = res.clips;
      updateHomeClipsInPlace();
      renderClipsPage();
      initLimits();
      toast('剪贴库设置已更新');
    } catch {
      if (confirmation) throw Error('Save failed');
      toast('保存失败，请检查磁盘空间后重试');
    } finally {
      days.disabled = mb.disabled = false;
      if (apply.onclick === click) preview();
    }
  }
  const click = () => save();
  apply.onclick = click;
  mb.oninput = days.oninput = preview;
  preview();
  void refreshUsage();
}

function refreshDue(btn) {
  const dueAt = Number(btn.dataset.due);
  const {text,tone,face} = dueInfo(dueAt,Date.now(),btn.dataset.mode,Number(btn.dataset.switchHours));
  if (btn.textContent === text && btn.dataset.tone === tone) return;
  if (btn.textContent !== text) btn.textContent = text;
  btn.dataset.tone = tone;
  btn.dataset.face = face;
  if (btn.tagName !== 'BUTTON') return;
  btn.title = '截止 ' + clipDate(dueAt) + ' · 点击修改';
  btn.setAttribute('aria-label',text + '，' + btn.title);
}
function refreshDueTimes() {
  document.querySelectorAll('.page.active .todo-due[data-due], #library-dialog[open] .due-preview .todo-due').forEach(refreshDue);
}
setInterval(() => { if (!document.hidden) refreshDueTimes(); },1000);
window.addEventListener('focus',refreshDueTimes);
document.addEventListener('visibilitychange',refreshDueTimes);

function dueButton(todo) {
  const open = () => editDue(todo);
  if (!todo.dueAt) return iconAction('设置截止时间','calendar',open);
  const btn = action('',open,'todo-due');
  btn.dataset.due = String(todo.dueAt);
  btn.dataset.mode = todo.dueMode || 'auto';
  btn.dataset.switchHours = String(todo.dueSwitchHours === 5 ? 5 : 10);
  refreshDue(btn);
  return btn;
}
function editDue(todo) {
  const body = element('div','due-editor');
  const input = element('input','inp');
  input.id = 'todo-deadline';
  input.type = 'datetime-local';
  input.setAttribute('aria-label','截止日期和时间');
  const format = ms => clipDate(ms).replace(' ','T');
  const choices = element('div','row-gap');
  const hint = element('div','muted');
  let mode = todo.dueMode || 'auto';
  let switchHours = todo.dueSwitchHours === 5 ? 5 : 10;
  const modes = element('div','row-gap due-modes');
  modes.append(element('span','muted','显示方式'));
  for (const [id,name] of [['auto','自动切换'],['hours','剩余小时'],['clock','倒计时']]) {
    const btn = action(name,()=>{ mode = id; preview(); });
    btn.dataset.mode = id;
    modes.append(btn);
  }
  const thresholds = element('div','row-gap due-modes due-switch');
  thresholds.append(element('span','muted','何时开始倒计时'));
  for (const hours of [5,10]) {
    const option = action('最后 ' + hours + ' 小时', () => { switchHours = hours; preview(); });
    option.dataset.hours = String(hours);
    thresholds.append(option);
  }
  const key = element('div','due-key');
  key.append(element('span','normal','超过 24 小时'),element('span','soon','最后 24 小时'),element('span','late','到期及逾期'));
  const preview = () => {
    const ms = Date.parse(input.value);
    thresholds.hidden = mode !== 'auto';
    for (const option of thresholds.querySelectorAll('button')) {
      const selected = Number(option.dataset.hours) === switchHours;
      option.classList.toggle('active',selected);
      option.setAttribute('aria-pressed',String(selected));
    }
    for (const btn of modes.querySelectorAll('button')) {
      btn.classList.toggle('active',btn.dataset.mode === mode);
      btn.setAttribute('aria-pressed',String(btn.dataset.mode === mode));
    }
    hint.replaceChildren();
    if (!Number.isFinite(ms)) {
      hint.textContent = '未设置截止时间';
      return;
    }
    const label = element('span','todo-due');
    label.dataset.due = String(ms);
    label.dataset.mode = mode;
    label.dataset.switchHours = String(switchHours);
    refreshDue(label);
    label.removeAttribute('title');
    hint.append(element('span','',clipDate(ms) + ' · 本地时间'),label);
  };
  function set(ms) {
    input.value = ms ? format(ms) : '';
    preview();
  }
  input.oninput = preview;
  for (const [hours,label] of [[1,'1 小时后'],[24,'明天此时'],[48,'2 天后'],[168,'7 天后']]) {
    choices.append(action(label,()=>set(Date.now()+hours*3600000)));
  }
  if (todo.dueAt) choices.append(action('清除',()=>set(null),'text-action danger'));
  set(todo.dueAt);
  hint.classList.add('due-preview');
  body.append(element('div','due-summary',short(todo.text)),input,choices,modes,thresholds,hint,key);
  showDialog('设置截止时间',body,'保存',async () => {
    const dueAt = input.value ? Date.parse(input.value) : null;
    if (!input.checkValidity() || (input.value && (!Number.isFinite(dueAt) || format(dueAt) !== input.value))) {
      hint.textContent = '请填写有效的本地日期和时间';
      return false;
    }
    await saveItems({todos:appState.todos.map(t=>t.id===todo.id ? {...t,dueAt,dueMode:mode,dueSwitchHours:switchHours} : t)});
    renderTodos();
    if (currentPage === 'home') renderHome();
  });
}
