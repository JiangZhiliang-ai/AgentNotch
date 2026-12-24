'use strict';
let speechConfig = {};
let speechJob = null;
function showSpeechState(config) {
  speechConfig = config;
  const label = config.locked ? '密钥不可用 · 请重新设置' : !config.configured ? '未配置 · 仅本地录音' :
    (config.auto ? '已开启实时转写' : '已配置 · 手动转写') + ' · ' + (config.region==='singapore'?'新加坡':'北京');
  byId('asr-state').textContent = label;
  byId('asr-description').textContent = label + '。转写时音频将发送至百炼，可能产生费用。';
  byId('asr-settings-global').textContent = config.configured ? '管理 API Key' : '设置 API Key';
  if (recPhase==='idle') syncRecording();
}
function settingsSpeech() {
  if (!api?.asrConfig) return toast('请在 AgentNotch 应用内配置');
  if (speechJob || recPhase!=='idle') return toast('请先结束录音或转写');
  const body = element('div','asr-fields');
  const key = element('input','inp');
  key.id = 'asr-key';
  key.type = 'password';
  key.autocomplete = 'off';
  key.spellcheck = false;
  key.placeholder = speechConfig.configured ? '已加密保存，留空沿用' : '输入对应地域的 sk-…';
  const workspace = element('input','inp');
  workspace.id='asr-workspace';
  workspace.placeholder = '使用公共端点可留空';
  workspace.value = speechConfig.workspace || '';
  const region = element('select','inp');
  region.id='asr-region';
  region.append(new Option('华北 2（北京）','beijing'),new Option('新加坡','singapore'));
  region.value = speechConfig.region || 'beijing';
  const auto = element('input');
  auto.id='asr-auto';
  auto.type = 'checkbox';
  auto.checked = !!speechConfig.auto;
  function field(title,control) {
    const label = element('label','',title);
    label.htmlFor = control.id;
    body.append(label,control);
  }
  field('百炼 API Key',key);
  field('服务地域',region);
  field('Workspace ID（可选）',workspace);
  const option = element('label','asr-option');
  option.append(auto,' 录音时实时转写（首页和录音库）');
  const warning = element('div','asr-note','开启后，每次录音都会将语音实时发送至所选地域的阿里云百炼，可能计费。关闭时仅手动转写选中的录音。密钥加密保存在本机，音频和转写文本保存在本机录音库。');
  const error = element('div','save-error',speechConfig.locked ? '无法解密原密钥，请重新输入。' : '');
  body.append(option,warning,error);
  const apply = async input => {
    const result = await api.asrConfig(input);
    if (result.error) { error.textContent=result.error; if (input.remove) toast(result.error); return false; }
    key.value='';
    showSpeechState(result);
    toast(result.configured ? '转写设置已保存，首次转写时验证密钥' : '已移除本机密钥');
    return true;
  };
  if (speechConfig.configured || speechConfig.locked) body.append(action('移除密钥',()=>{
    key.value='';
    confirmRemoval('移除本机转写密钥？','停止后续实时转写。已保存的录音和文字会保留。',()=>apply({remove:true}),'移除密钥');
  },'text-action danger'));
  showDialog('转写设置 · 通义百炼',body,'保存设置',()=>apply({key:key.value,region:region.value,workspace:workspace.value,auto:auto.checked}));
  byId('library-dialog').addEventListener('close',()=>{key.value='';},{once:true});
  key.focus();
}
function editTranscript(rec) {
  const body = element('div');
  const editor = element('textarea','inp');
  editor.setAttribute('aria-label','转写文本');
  editor.value = rec.transcript || '';
  const copy = action('复制全文',()=>copyText(editor.value),'text-action');
  body.append(copy,editor);
  const save = async () => {
    if (!editor.value.trim()) { toast('请保留转写内容'); return false; }
    appState.recordings = await api.saveTranscript(rec.id,editor.value,rec.incomplete);
    renderRecordingsPage();
    toast('已保存转写文本');
  };
  showDialog('转写文本 · ' + rec.dur,body,'保存修改',save);
}

function displaySpeech(job) {
  if (job!==speechJob) return;
  byId('asr-live').hidden = false;
  byId('asr-progress').textContent = job.status;
  const preview = byId('asr-preview');
  const follow = preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 20;
  preview.textContent = job.text || (job.live ? '开始说话后，文字会显示在这里。' : '按原时长转写，可切换到其他页面。');
  if (follow) preview.scrollTop=preview.scrollHeight;
  byId('asr-cancel').disabled = !!job.ending;
  if (recPhase==='recording') byId('home-rec-label').textContent = job.status;
}
function releaseAudio(job) {
  if (job.source) { job.source.onended = null; job.source.disconnect(); }
  job.node?.disconnect();
  if (job.ctx && job.ctx.state!=='closed') void job.ctx.close().catch(()=>{});
}
async function cancelSpeech(job) {
  if (!job || job!==speechJob) return;
  speechJob = null;
  releaseAudio(job);
  byId('asr-live').hidden = true;
  if (job.started) await api.asrEnd(job.token,true).catch(()=>{});
  if (job.live && recPhase==='recording') { speechAttempted=false; recError='停止并保存 · 仅本地'; }
  syncRecording();
  toast(job.live ? '已停止转写，本地录音继续' : '已取消，原录音及文字保留');
}
async function finishSpeech(job) {
  if (speechJob!==job || job.ending) return;
  job.ending=true;
  job.status='正在接收最后一句…';
  displaySpeech(job);
  let response;
  try {
    if (job.node && !job.error) await new Promise(done=>{
      job.flushed=done;
      job.node.port.postMessage('flush');
      setTimeout(done,400);
    });
    releaseAudio(job);
    if (job.started) response = await api.asrEnd(job.token,false);
  } catch { job.error='连接中断。'; }
  if (job!==speechJob) return;
  const text = (response?.text || job.text).trim();
  const error = job.error || response?.error || (!text ? '未识别到语音。' : '');
  speechJob=null;
  byId('asr-live').hidden=true;
  syncRecording();
  if (!text || (error && !job.live)) {
    toast((error || '未生成文字。') + (job.live ? ' 可在录音库补转。' : ' 原记录未改动。'));
    return null;
  }
  return {text,error};
}
async function storeSpeech(id,result) {
  if (!result) return;
  try {
    appState.recordings = await api.saveTranscript(id,result.text,!!result.error);
    if (!result.error) void autoOrganize('recording',id);
    if (currentPage==='recordings') renderRecordingsPage();
    toast(result.error ? '已保留部分转写，可重新转写' : '转写已保存到录音库');
  } catch {
    showDialog('文字未保存，请先复制',element('div','',result.text),'复制全文',()=>copyText(result.text));
  }
}
async function finishExisting(job) {
  await storeSpeech(job.id,await finishSpeech(job));
}
async function startSpeech({stream,rec}) {
  if (speechJob) return;
  const job = {live:!!stream,id:rec?.id,token:crypto.randomUUID(),text:'',status:'连接百炼…'};
  speechJob=job;
  displaySpeech(job);
  syncRecording();
  const valid = () => job===speechJob && !job.ending;
  try {
    const ctx = job.ctx = new AudioContext({sampleRate:16000});
    await ctx.audioWorklet.addModule('./asr-pcm.js');
    if (!valid()) return;
    if (stream) job.source=ctx.createMediaStreamSource(stream);
    else {
      const data = await api.readRecording(rec.id);
      if (!data) throw Error('missing');
      const binary = atob(data.split(',')[1]);
      const bytes = new Uint8Array(binary.length);
      for (let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
      const audio = await ctx.decodeAudioData(bytes.buffer);
      if (!valid()) return;
      job.source=ctx.createBufferSource();
      job.source.buffer=audio;
      job.source.onended=()=>void finishExisting(job);
    }
    const node = job.node = new AudioWorkletNode(ctx,'asr-pcm',{channelCount:1,channelCountMode:'explicit'});
    node.port.onmessage = ({data})=>{
      if (data===null) { job.flushed?.(); return; }
      if (job===speechJob && !job.error) api.asrAudio(job.token,data);
    };
    job.started=true;
    const started = await api.asrStart({token:job.token,live:job.live});
    if (!valid()) return;
    if (started?.error) { job.error=started.error; throw Error('start'); }
    job.source.connect(node).connect(ctx.destination);
    if (!stream) job.source.start();
    await ctx.resume();
  } catch (e) {
    if (!valid()) return;
    job.error ||= e.message==='missing' ? '找不到本地音频。' : '无法处理音频，请检查格式和设备。';
    failSpeech(job);
  }
}
function failSpeech(job) {
  if (job.ending) return;
  if (!job.live) { void finishExisting(job); return; }
  releaseAudio(job);
  job.status = job.error + ' 本地录音继续';
  displaySpeech(job);
  toast(job.status);
}
function requestSpeech(rec) {
  if (speechJob || recPhase!=='idle') return toast('请先结束当前录音或转写');
  if (!speechConfig.configured) return settingsSpeech();
  const region = speechConfig.region==='singapore' ? '新加坡' : '北京';
  const note = '将这段 ' + rec.dur + ' 的录音发送至阿里云百炼（' + region + '），按原时长转写，可能产生费用。' +
    (rec.transcript ? '成功后会替换现有文字，取消或失败会保留原文。' : '原音频保留在本机。');
  showDialog('转写这段录音？',element('div','',note),'开始转写',()=>{
    stopPlayback();
    void startSpeech({rec});
  });
}
function initSpeech() {
  byId('asr-settings').onclick=byId('asr-settings-global').onclick=settingsSpeech;
  byId('asr-cancel').onclick=()=>void cancelSpeech(speechJob);
  if (!api?.asrConfig) return;
  api.onAsr(event=>{
    const job=speechJob;
    if (!job || event.token!==job.token) return;
    if (event.text!==undefined) job.text=event.text;
    if (event.error) { job.error=event.error; failSpeech(job); return; }
    if (event.ready && !job.ending) job.status=job.live?'实时转写中':'正在转写 · '+appState.recordings.find(r=>r.id===job.id)?.dur;
    displaySpeech(job);
  });
  api.asrConfig().then(showSpeechState).catch(()=>toast('无法读取转写设置'));
}
