'use strict';

const material = {
  recording:{field:'recordings',source:'transcript',label:'录音',auto:'录音完成转写后',what:'转写文字，最多 8000 字，不发送音频'},
  note:{field:'notes',source:'body',label:'随笔记',auto:'随笔记归档为新篇后',what:'归档笔记正文，最多 8000 字'},
  link:{field:'clips',source:'text',label:'收藏链接',auto:'新复制的网址进入收藏后',what:'网址域名和路径，去除查询参数和片段，不访问网页'},
};
const groupValues={note:'',recording:'',link:''};
const organizing=new Set();
let orgConfig={};
function initOrganizer() {
  byId('org-config').onclick=organizerSettings;
  api?.organizerConfig?.().then(setOrganizerState).catch(()=>toast('无法读取智能整理设置'));
}
function setOrganizerState(config) {
  orgConfig=config;
  const enabled=Object.keys(material).filter(k=>config.auto?.[k]).map(k=>material[k].label);
  byId('org-state').textContent = config.locked ? '密钥不可用，请重新填写' : config.configured ?
    [config.model,enabled.length?'自动整理 '+enabled.join('、'):'仅手动整理'].join(' · ') :
    '未配置 · 可手动命名和分组';
  byId('org-config').textContent = config.configured?'管理 DeepSeek API Key':'设置 DeepSeek API Key';
}
function orgField(form,id,title,initial='',hint='') {
  const label=element('label','',title);
  const input=element('input','inp');
  label.htmlFor=input.id=id;
  input.value=initial;
  input.autocomplete='off';
  input.spellcheck=false;
  input.placeholder=hint;
  form.append(label,input);
  return input;
}
function organizerSettings() {
  if (!api?.organizerConfig) return toast('请在 AgentNotch 中设置');
  const form=element('div','org-form');
  const key=orgField(form,'org-key','DeepSeek API Key','',orgConfig.configured?'已加密保存，留空沿用':'输入 sk-…');
  key.type='password';
  const model=element('select','inp');
  model.id='org-model';
  model.append(new Option('DeepSeek Flash','deepseek-flash'),new Option('DeepSeek V4 Pro','deepseek-v4-pro'));
  model.value=orgConfig.model || 'deepseek-flash';
  const label=element('label','','模型');
  label.htmlFor=model.id;
  form.append(label,model,element('b','org-wide','自动整理'));
  const boxes={};
  for (const [kind,spec] of Object.entries(material)) {
    const row=element('label','org-toggle org-wide');
    const box=boxes[kind]=element('input');
    box.type='checkbox';
    box.id='auto-'+kind;
    box.checked=!!orgConfig.auto?.[kind];
    row.append(box,element('span','',spec.auto),element('small','',spec.what));
    form.append(row);
  }
  const feedback=element('div','org-wide org-feedback',orgConfig.locked?'原密钥无法解密，请重新填写。':'');
  const controls=element('div','org-wide row-gap');
  const test=action('测试连接',async()=>{
    test.disabled=true;
    feedback.textContent='正在验证密钥和模型…';
    try {
      const result=await api.organize({op:'test',key:key.value,model:model.value});
      feedback.textContent=result.ok?'连接成功，当前模型可用。请保存设置。':result.error;
    } catch { feedback.textContent='测试失败，请重试。'; }
    finally { test.disabled=false; }
  },'text-action');
  key.oninput=model.onchange=()=>{feedback.textContent='';};
  controls.append(test);
  if (orgConfig.configured || orgConfig.locked) controls.append(action('移除密钥',()=>{
    key.value='';
    confirmRemoval('移除 DeepSeek 密钥？','自动整理将关闭。已有标题、分组及百炼转写设置不受影响。',async()=>{
      const status=await api.organizerConfig({remove:true});
      if (status.error) { toast(status.error);return false; }
      setOrganizerState(status);
      toast('已移除密钥');
    },'移除密钥');
  },'text-action danger'));
  form.append(element('div','org-wide org-note','勾选后会将对应的新内容发给 DeepSeek，可能计费。仅整理新条目，不批量上传历史。测试连接仅发送固定短句。密钥单独加密保存在本机。'),controls,feedback);
  showDialog('DeepSeek · 智能命名与分组',form,'保存设置',async()=>{
    const auto=Object.fromEntries(Object.entries(boxes).map(([k,b])=>[k,b.checked]));
    const result=await api.organizerConfig({key:key.value,model:model.value,auto});
    if (result.error) { feedback.textContent=result.error;return false; }
    key.value='';
    setOrganizerState(result);
    toast('已保存智能整理设置');
  });
  byId('library-dialog').addEventListener('close',()=>{key.value='';},{once:true});
  key.focus();
}

function groupSelector(kind,rows,render) {
  const bar=byId('org-'+kind);
  const groups=new Map();
  for (const r of rows) {
    const name=r.organization?.group || '';
    groups.set(name,(groups.get(name)||0)+1);
  }
  const select=element('select','inp');
  select.setAttribute('aria-label',material[kind].label+'分组');
  select.add(new Option('全部分组 · '+rows.length,''));
  for (const [name,count] of [...groups].sort(([a],[b])=>a.localeCompare(b,'zh'))) {
    select.add(new Option((name || '未分组')+' · '+count,'g:'+name));
  }
  if (!groups.has(groupValues[kind].slice(2))) groupValues[kind]='';
  select.value=groupValues[kind];
  select.onchange=()=>{groupValues[kind]=select.value;render();};
  bar.replaceChildren(select,action('整理设置',organizerSettings,'btn ghost'));
  if (kind==='link') bar.append(element('span','muted','点击标题旁的分组即可修改，点击正文复制原网址'));
  return row=>!select.value || 'g:'+(row.organization?.group || '')===select.value;
}
function redrawOrganization(kind,id,organization) {
  const {field}=material[kind];
  const row=appState[field].find(r=>r.id===id);
  if (!row) return;
  row.organization=organization;
  if (groupValues[kind] && groupValues[kind]!=='g:'+organization.group) groupValues[kind]='';
  if (kind==='note' && currentPage==='notes') renderNotesPage();
  if (kind==='link' && currentPage==='clip') renderClipsPage();
  if (kind==='recording' && currentPage==='recordings') {
    if (!currentAudio) return renderRecordingsPage();
    // Keep an active player mounted when an asynchronous title arrives.
    groupSelector(kind,appState.recordings,renderRecordingsPage);
    const item=Array.from(byId('rec-list').children).find(el=>el.dataset.recordingId===id);
    if (item) {
      item.querySelector('b').textContent=organization.title || row.name;
      item.querySelector('.org-edit').replaceWith(organizeButton(kind,row));
    }
  }
}
async function autoOrganize(kind,id) {
  if (!orgConfig.configured || !orgConfig.auto?.[kind]) return;
  const job=kind+':'+id;
  if (organizing.has(job)) return;
  organizing.add(job);
  try {
    const result=await api.organize({op:'auto',kind,id});
    if (result.organization) redrawOrganization(kind,id,result.organization);
    else if (result.error) toast('自动整理未完成 · '+result.error);
  } catch { toast('未能自动整理，原内容已保留'); }
  finally { organizing.delete(job); }
}
function organizeButton(kind,row) {
  const label=row.organization?.group || (row.organization?.title?'未分组':'命名与分组');
  const button=action(label,()=>editOrganization(kind,row),'btn org-edit');
  button.title='编辑标题和分组 · DeepSeek 智能整理';
  return button;
}
function editOrganization(kind,row) {
  const {field,source,what}=material[kind];
  const original=row[source] || '';
  const previous=row.organization;
  const form=element('div','org-form');
  const title=orgField(form,'org-title','标题',previous?.title || '',row.name || row.title || '留空显示原网址');
  title.maxLength=60;
  const group=orgField(form,'org-group','分组',previous?.group || '','选择已有分组或输入新名称');
  group.maxLength=16;
  const names=new Set(appState[field].map(i=>i.organization?.group).filter(Boolean));
  const choices=element('div','org-wide org-choices');
  for (const name of names) choices.append(action(name,()=>{group.value=name;},'btn ghost'));
  const info=element('div','org-wide org-note',original.trim() ? '发送给 DeepSeek 的内容为'+what+'。可能计费，保存后才会应用建议。' : kind==='note' ? '这篇笔记只有图片，可手动命名和分组。图片不会发给 DeepSeek。' : '这段录音还没有转写文字，可手动命名或先转写。');
  const feedback=element('div','org-wide org-feedback');
  const ask=action(orgConfig.configured?'DeepSeek 智能整理':'设置 DeepSeek API Key',async()=>{
    if (!orgConfig.configured) {
      byId('library-dialog').close();
      organizerSettings();
      return;
    }
    ask.disabled=true;
    const submit=byId('dialog-actions').querySelector('.primary');
    submit.disabled=true;
    const dialog=byId('library-dialog');
    const cancelHandler=dialog.oncancel;
    dialog.oncancel=null;
    feedback.textContent='正在生成建议…';
    const typed=[title.value,group.value];
    try {
      const result=await api.organize({op:'suggest',kind,id:row.id,original});
      if (!form.isConnected) return;
      if (result.error) { feedback.textContent=result.error;return; }
      if (typed[0]===title.value && typed[1]===group.value) {
        title.value=result.title;group.value=result.group;
        feedback.textContent='已生成建议，可修改后保存。';
      } else feedback.textContent='建议 · '+result.title+' / '+result.group+'。保留了你的输入。';
    } catch { feedback.textContent='整理失败，可手动填写。'; }
    finally {
      ask.disabled=false;
      submit.disabled=false;
      if (form.isConnected) dialog.oncancel=cancelHandler;
    }
  },'btn org-edit');
  if (!original.trim()) ask.disabled=true;
  const controls=element('div','org-wide row-gap');
  controls.append(ask);
  form.append(choices,info,controls,feedback);
  showDialog('命名与分组',form,'保存',async()=>{
    const result=await api.organize({op:'save',kind,id:row.id,original,previous,title:title.value,group:group.value});
    if (result.error) {feedback.textContent=result.error;return false;}
    redrawOrganization(kind,row.id,result.organization);
    toast('已保存标题和分组');
  });
  title.focus();
}

function showBalanceStatus() {
  const card = quotaCards.find(c => c.id === 'deepseek');
  const mode = card?.direct;
  const schedule = appState.settings.autoRefreshQuota ? '约每 45 秒刷新' : '自动刷新已关闭';
  byId('ds-state').textContent = mode
    ? ['官方 API', card.error || (card.valueText + ' · ' + card.resetText), schedule].join(' · ')
    : '本地联动 · 余额由 DeepSeek Harness 更新。启用 API 后无需打开 Harness。';
  byId('ds-refresh').hidden = !mode;
  byId('ds-config').textContent = mode ? '管理余额直连' : '接入余额 API';
}

function initBalance() {
  byId('ds-refresh').onclick = async () => {
    const button = byId('ds-refresh');
    button.disabled = true;
    button.textContent = '查询中…';
    try {
      const result = await api.deepseekBalance({op:'refresh'});
      toast(result.error || 'DeepSeek 余额 ' + result.amount);
    } catch { toast('余额查询失败'); }
    finally { button.disabled = false; button.textContent = '立即刷新'; }
  };
  byId('ds-config').onclick = async () => {
    let config;
    try { config = await api.deepseekBalance(); }
    catch { return toast('无法读取余额设置'); }
    if (config.error) return toast(config.error);
    const form = element('div','org-form');
    const key = orgField(form,'ds-key','DeepSeek API Key','',config.direct ? '输入新密钥以更换账号' : '输入 sk-…');
    key.type = 'password';
    const reuse = element('input');
    reuse.type = 'checkbox';
    if (config.canReuse) {
      const row = element('label','org-wide row-gap');
      row.append(reuse,'从智能整理复制已保存的密钥，两处密钥独立管理');
      form.append(row);
      reuse.onchange = () => { key.disabled = reuse.checked; key.value = ''; };
    }
    form.append(element('div','org-wide org-note','仅向 DeepSeek 官方查询 API 账户余额，不发送笔记、录音或链接。验证成功后密钥加密保存在本机。自动更新跟随「AI 额度静默轮询」。'));
    const feedback = element('div','org-wide org-feedback');
    feedback.setAttribute('role','status');
    form.append(feedback);
    const remove = action('移除余额密钥，恢复本地联动',()=>{
      key.value = '';
      confirmRemoval('恢复本地联动？','将删除本机的余额查询密钥，改为读取 Harness 本地余额。智能整理设置不受影响。',async()=>{
        const result = await api.deepseekBalance({op:'local'});
        if (result.error) { toast(result.error); return false; }
        toast('已切换到本地联动');
      },'恢复本地联动');
    },'text-action danger org-wide');
    if (config.direct) form.append(remove);
    showDialog('DeepSeek · 余额直连', form, '验证并启用', async()=>{
      key.disabled = reuse.disabled = remove.disabled = true;
      feedback.textContent = '正在查询官方余额…';
      try {
        const result = await api.deepseekBalance({op:'enable', key:key.value, reuse:reuse.checked});
        if (result.error) { feedback.textContent = result.error + '。原设置未变。'; return false; }
        key.value = '';
        toast('已启用官方直连，余额 ' + result.amount);
      } finally {
        reuse.disabled = remove.disabled = false;
        key.disabled = reuse.checked;
      }
    });
    const dialog = byId('library-dialog');
    dialog.addEventListener('close',()=>{ key.value = ''; },{once:true});
    key.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) byId('dialog-actions').lastElementChild.click();
    };
    key.focus();
  };
}
