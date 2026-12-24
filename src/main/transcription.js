'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const WebSocket = require('ws');

const model = 'qwen3-asr-flash-realtime';
function endpoint({ region, workspace }) {
  if (!['beijing','singapore'].includes(region) || !/^[A-Za-z0-9_-]{0,63}$/.test(workspace)) throw Error('invalid region');
  const sg = region === 'singapore';
  const host = workspace ? workspace + (sg ? '.ap-southeast-1' : '.cn-beijing') + '.maas.aliyuncs.com'
    : sg ? 'dashscope-intl.aliyuncs.com' : 'dashscope.aliyuncs.com';
  return 'wss://' + host + '/api-ws/v1/realtime?model=' + model;
}

// The renderer only gets the public fields, never the stored secret or ciphertext.
function credentials(dir, safe) {
  const file = path.join(dir,'transcription.json');
  function read() {
    if (!fs.existsSync(file)) return {region:'beijing',workspace:'',auto:false};
    const config = JSON.parse(fs.readFileSync(file,'utf8'));
    endpoint(config);
    if (!config.cipher) throw Error('missing cipher');
    return config;
  }
  function key(config) {
    if (!config.cipher || !safe.isEncryptionAvailable()) throw Error('locked');
    const secret = safe.decryptString(Buffer.from(config.cipher,'base64'));
    if (!/^sk-[a-zA-Z0-9_-]{8,240}$/.test(secret)) throw Error('invalid key');
    return secret;
  }
  function status() {
    let config = {};
    try {
      config = read();
      if (config.cipher) key(config);
      return {configured:!!config.cipher,region:config.region,workspace:config.workspace,auto:config.auto===true};
    } catch { return {configured:false,locked:true,region:config.region,workspace:config.workspace,auto:false}; }
  }
  function save(input) {
    if (input.remove) {
      fs.rmSync(file,{force:true});
      return status();
    }
    const config = {region:input.region,workspace:String(input.workspace || '').trim(),auto:input.auto===true};
    try { endpoint(config); } catch { return {error:'请检查地域和 Workspace ID，只可填写字母、数字、短横线和下划线。'}; }
    if (!safe.isEncryptionAvailable()) return {error:'无法使用系统钥匙串，未保存密钥。'};
    const secret = String(input.key || '').trim();
    if (secret) {
      if (!/^sk-[a-zA-Z0-9_-]{8,240}$/.test(secret)) return {error:'请填写以 sk- 开头的百炼 API Key。'};
      config.cipher = safe.encryptString(secret).toString('base64');
    } else {
      const old = read();
      if (!old.cipher) return {error:'请填写百炼 API Key。'};
      if (old.region !== config.region || old.workspace !== config.workspace) return {error:'切换地域或工作空间时，请重新输入对应的 API Key。'};
      key(old);
      config.cipher = old.cipher;
    }
    const temp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(temp,JSON.stringify(config),{flag:'wx',mode:0o600});
      fs.renameSync(temp,file);
    } finally { fs.rmSync(temp,{force:true}); }
    return status();
  }
  return { status,save,resolve() {
    const config = read();
    return {...config,key:key(config)};
  }};
}

function streamSession(config, notify, connect = (url,options)=>new WebSocket(url,options)) {
  const headers = {Authorization:'Bearer ' + config.key,'OpenAI-Beta':'realtime=v1'};
  if (config.workspace) headers['X-DashScope-WorkSpace'] = config.workspace;
  const socket = connect(endpoint(config),{headers,followRedirects:false,handshakeTimeout:9000,maxPayload:1024*1024});
  const queue = [], segments = [], seen = new Set();
  let bytes = 0, partial = '', ready = false, finishing = false, closed = false, sentFinish = false;
  let resolve;
  const result = new Promise(done=>{resolve=done;});
  const text = () => [...segments,partial].filter(Boolean).join('\n');
  let timeout = setTimeout(()=>close('连接超时，请检查网络及地域。'),12000);
  let alive = true;
  const heartbeat = setInterval(()=>{
    if (!alive) return close('转写连接中断。');
    alive = false;
    try { socket.ping(); } catch { close('转写连接中断。'); }
  },15000);
  socket.on('pong',()=>{alive=true;});
  function close(error='') {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    clearInterval(heartbeat);
    queue.length = 0;
    const data = {text:text(),error};
    resolve(data);
    if (error) notify(data);
    try { if (error) socket.terminate(); else socket.close(); } catch {}
  }
  function send(type,fields={}) {
    if (closed) return;
    try { socket.send(JSON.stringify({event_id:'evt_' + randomUUID(),type,...fields})); }
    catch { close('转写连接中断。'); }
  }
  function drain() {
    if (!ready || closed) return;
    while (queue.length && !closed) {
      const block = queue.shift();
      bytes -= block.length;
      if (socket.bufferedAmount > 1024*1024) return close('网络拥堵，转写已停止。');
      send('input_audio_buffer.append',{audio:block.toString('base64')});
    }
    if (finishing && !sentFinish) {
      sentFinish = true;
      send('session.finish');
    }
  }
  socket.on('open',()=>send('session.update',{session:{
    input_audio_format:'pcm',sample_rate:16000,modalities:['text'],input_audio_transcription:{language:'zh'},
    turn_detection:{type:'server_vad',threshold:0.2,silence_duration_ms:400},
  }}));
  socket.on('message',raw=>{
    if (closed) return;
    let e;
    try { e = JSON.parse(String(raw)); } catch { return close('服务响应异常。'); }
    switch(e?.type) {
      case 'session.updated':
        ready = true;
        if (!finishing) clearTimeout(timeout);
        notify({ready:true}); drain(); break;
      case 'conversation.item.input_audio_transcription.text':
        if (seen.has(e.item_id)) return;
        partial = String(e.text || '') + String(e.stash || '');
        notify({text:text()}); break;
      case 'conversation.item.input_audio_transcription.completed':
        if (e.item_id && seen.has(e.item_id)) return;
        if (e.item_id) seen.add(e.item_id);
        if (e.transcript?.trim?.()) segments.push(e.transcript.trim());
        partial = '';
        notify({text:text()}); break;
      case 'session.finished':
        close(sentFinish && !partial ? '' : '会话提前结束，文字可能不完整。'); break;
      case 'error':
      case 'conversation.item.input_audio_transcription.failed':
        close('百炼未完成转写，请检查密钥、地域、模型权限和余额。'); break;
    }
  });
  socket.on('error',err=>close(/40[13]/.test(err.message) ? '认证失败，请检查 API Key、地域和工作空间。' : '连接失败，请检查网络、服务地域和密钥。'));
  socket.on('close',()=>close('连接中断，转写可能不完整。'));
  return {
    append(data) {
      if (closed || finishing) return;
      if (!(data instanceof Uint8Array) || data.length%2 || data.length>32000) return close('音频格式错误。');
      bytes += data.length;
      if (bytes > 480000) return close('等待连接超时。');
      queue.push(Buffer.from(data)); drain();
    },
    finish() {
      if (!finishing && !closed) {
        finishing = true;
        clearTimeout(timeout);
        timeout = setTimeout(()=>close('等待最终文字超时。'),12000);
        drain();
      }
      return result;
    },
    cancel() { close('转写已取消。'); },
  };
}
module.exports = {credentials,streamSession,endpoint};
