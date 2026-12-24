'use strict';

// Keep plain text suitable for search, copy and text-only organization. Each
// picture sits at a newline between two editable runs; no HTML is persisted.
function noteParts(note) {
  const text=note.body || '';
  const parts=[];
  let start=0;
  for (const pic of note.images || []) {
    if (!Number.isInteger(pic.at) || pic.at<start || text[pic.at]!=='\n') continue;
    parts.push(text.slice(start,pic.at),{...pic});
    start=pic.at+1;
  }
  parts.push(text.slice(start));
  return parts;
}
function packNote(parts) {
  let body='';
  const images=[];
  for (const part of parts) {
    if (typeof part==='string') body+=part;
    else {
      images.push({...part, at:body.length});
      body+='\n';
    }
  }
  return {body,images};
}
function liveNote() {
  return {id:'live',title:'首页随笔记',body:appState.scratchNote || '',images:appState.scratchImages || []};
}

async function showNoteImage(pic) {
  const viewer=element('dialog','note-viewer');
  viewer.setAttribute('aria-label','图片详情');
  const bar=element('div','note-view-bar');
  const viewport=element('div','note-viewport');
  const img=element('img');
  img.alt='笔记原图';
  img.draggable=false;
  const percent=element('span','');
  let scale=1;
  function zoom(value) {
    if (!img.naturalWidth) return;
    const x=img.width<=viewport.clientWidth?0.5:(viewport.scrollLeft+viewport.clientWidth/2)/img.width;
    const y=img.height<=viewport.clientHeight?0.5:(viewport.scrollTop+viewport.clientHeight/2)/img.height;
    scale=Math.max(0.01,Math.min(5,value));
    img.style.width=Math.max(1,Math.round(img.naturalWidth*scale))+'px';
    percent.textContent=Math.round(scale*100)+'%';
    viewport.scrollLeft=x*img.width-viewport.clientWidth/2;
    viewport.scrollTop=y*img.height-viewport.clientHeight/2;
  }
  const fit=()=>zoom(Math.min(1,viewport.clientWidth/img.naturalWidth,viewport.clientHeight/img.naturalHeight));
  const step=delta=>zoom(scale*delta);
  bar.append(element('span','note-size',pic.w+' × '+pic.h),action('−',()=>step(0.8)),percent,
    action('＋',()=>step(1.25)),action('适应窗口',fit),action('原大',()=>zoom(1)),action('关闭',()=>viewer.close()));
  viewport.append(img);
  viewer.append(bar,viewport);
  document.body.append(viewer);
  viewer.onclose=()=>viewer.remove();
  // A drag that starts on the photo can also end with a click on its parent.
  // Only a click that starts and ends in empty space should dismiss the viewer.
  const empty = target => target===viewer || target===viewport || target===bar;
  let start;
  viewer.onpointerdown=e=>{
    start=e.button===0 && empty(e.target) ? {x:e.clientX,y:e.clientY} : null;
  };
  viewer.onpointercancel=()=>{start=null;};
  viewer.onclick=e=>{
    const origin=start;
    start=null;
    if(!empty(e.target) || (e.detail && (!origin ||
        Math.hypot(e.clientX-origin.x,e.clientY-origin.y)>5))) return;
    viewer.close();
  };
  viewer.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==='Escape'){e.preventDefault();viewer.close();}
    if(['+','=','-'].includes(e.key)){e.preventDefault();step(e.key==='-'?0.8:1.25);}
  };
  viewport.onwheel=e=>{
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    step(Math.exp(-e.deltaY*0.01));
  };
  img.ondblclick=()=>scale===1?fit():zoom(1);
  viewer.showModal();
  try {
    const original=await api.noteImage('full',pic.id);
    if(!original) throw Error();
    img.src=original;
    await img.decode();
    if(viewer.open) fit();
  } catch {
    viewport.replaceChildren(element('span','muted','找不到原图，其他笔记内容仍可用。'));
  }
}

function pictureBlock(pic,edit) {
  const figure=element('figure','note-picture');
  const img=element('img');
  img.alt='正在加载图片…';
  img.style.aspectRatio=pic.w+' / '+pic.h;
  const open=action('',()=>showNoteImage(pic),'note-open');
  open.setAttribute('aria-label','放大查看图片');
  open.title='点击查看原图';
  function resize() {
    open.style.width=pic.width+'%';
    open.style.maxWidth=(edit?260:420)*pic.w/pic.h*pic.width/100+'px';
  }
  resize();
  open.append(img);
  figure.append(open);
  api?.noteImage('thumb',pic.id).then(src=>{
    if (!src) throw Error();
    img.src=src;
    img.alt='笔记图片';
  }).catch(()=>{img.alt='图片不可用';});
  if (edit) {
    const controls=element('figcaption','note-controls');
    const slider=element('input');
    slider.type='range';
    slider.min='20'; slider.max='100'; slider.step='5'; slider.value=pic.width;
    slider.setAttribute('aria-label','图片宽度');
    const label=element('span','',pic.width+'%');
    slider.oninput=()=>{
      pic.width=Number(slider.value);
      label.textContent=pic.width+'%';
      resize();
    };
    slider.onchange=edit.change;
    const remove=iconAction('移除这张图片','trash',()=>{
      controls.hidden=true;
      const confirm=element('div','note-controls');
      confirm.append(element('span','','移除图片？'),action('取消',()=>{confirm.remove();controls.hidden=false;},'btn ghost'),
        action('移除',edit.remove,'btn danger'));
      figure.append(confirm);
    });
    controls.append(slider,label,remove);
    figure.append(controls);
  }
  return figure;
}
function noteDetail(note) {
  const body=element('div','library-body note-reading');
  for (const part of noteParts(note)) body.append(typeof part==='string' ? part : pictureBlock(part));
  if (!note.body && !note.images?.length) body.textContent='还没有内容';
  return body;
}

async function stagePicture(file) {
  if(!api?.noteImage) throw Error('请在 AgentNotch 中粘贴图片');
  if(file.size>24*1024*1024) throw Error('单张图片最多 24 MB');
  let blob=file;
  if (file.type!=='image/png') {
    const bitmap=await createImageBitmap(file);
    try {
      if (bitmap.width*bitmap.height>32000000) throw Error('图片超过 3200 万像素');
      const canvas=element('canvas');
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      canvas.getContext('2d').drawImage(bitmap,0,0);
      blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    } finally { bitmap.close(); }
  }
  const data=await api.noteImage('stage',new Uint8Array(await blob.arrayBuffer()));
  if (!data?.id) throw Error(data?.error || '图片保存失败');
  return {...data,width:100};
}

function noteEditor(root,note,home=false) {
  const parts=noteParts(note);
  const staged=[];
  let busy=false, focused;
  const changed=()=>{
    if (!home) return;
    const {body,images}=packNote(parts);
    persist({scratchNote:body,scratchImages:images});
  };
  function focusRun(i,pos) {
    const box=root.querySelector('[data-run="'+i+'"]');
    box.focus();
    box.setSelectionRange(pos,pos);
    box.scrollIntoView({block:'nearest'});
  }
  async function insert(files) {
    if (!files.length || busy) return;
    const box=focused || root.querySelector('textarea');
    const index=Number(box.dataset.run);
    const start=box.selectionStart,end=box.selectionEnd;
    const old=box.value;
    const added=[];
    busy=true;
    root.setAttribute('aria-busy','true');
    try {
      for (const file of files) added.push(await stagePicture(file));
      if (!box.isConnected || !root.closest('dialog[open],.page.active') || box.value!==old)
        throw Error('编辑位置已改变，请重新粘贴');
      let left=old.slice(0,start), right=old.slice(end);
      // Reuse an existing line break instead of adding an empty line at a paragraph edge.
      if (left.endsWith('\n')) left=left.slice(0,-1);
      else if (right.startsWith('\n')) right=right.slice(1);
      const chunks=[left];
      for(const pic of added) chunks.push(pic,'');
      chunks[chunks.length-1]=right;
      parts.splice(index,1,...chunks);
      staged.push(...added.map(p=>p.id));
      draw();
      changed();
      focusRun(index+added.length*2,0);
    } catch (err) {
      if(added.length) void api.noteImage('discard',added.map(p=>p.id));
      const message=err.message.startsWith('图片') || err.message.startsWith('单张') || err.message.startsWith('编辑') ? err.message : '无法插入图片，请检查格式或磁盘空间';
      root.querySelector('.note-error')?.remove();
      root.prepend(element('div','note-error',message));
      root.scrollTop=0;
    } finally {busy=false;root.removeAttribute('aria-busy');}
  }
  function choose() {
    const input=element('input');
    input.type='file';input.accept='image/png,image/jpeg,image/webp,image/gif';input.multiple=true;
    input.onchange=()=>insert([...input.files]);
    input.click();
  }
  root.onpaste=e=>{
    const pictures=[...(e.clipboardData?.files || [])].filter(f=>f.type.startsWith('image/'));
    if (!pictures.length) return;
    e.preventDefault();
    void insert(pictures);
  };
  function draw() {
    root.replaceChildren();
    focused=null;
    parts.forEach((part,i)=>{
      if (typeof part!=='string') {
        root.append(pictureBlock(part,{change:changed,remove:()=>{
          if (busy) return;
          const left=parts[i-1],right=parts[i+1];
          parts.splice(i-1,3,left+(left && right ? '\n' : '')+right);
          draw();
          changed();
          focusRun(i-1,left.length);
        }}));
        return;
      }
      const ta=element('textarea','note-run');
      ta.rows=1;
      ta.dataset.run=i;
      if (home && i===0) ta.id='home-note-ta';
      ta.value=part;
      ta.placeholder=parts.length===1?'随手记点什么，⌘V 粘贴图片…':'';
      ta.setAttribute('aria-label',i?'图片后文字':'笔记文字');
      ta.onfocus=()=>{focused=ta;};
      ta.oninput=()=>{parts[i]=ta.value;changed();};
      ta.onkeydown=e=>{
        if(e.isComposing || ta.selectionStart!==ta.selectionEnd) return;
        if(e.key==='ArrowUp' && !ta.selectionStart && i>0) {e.preventDefault();focusRun(i-2,parts[i-2].length);}
        if(e.key==='ArrowDown' && ta.selectionEnd===ta.value.length && i+2<parts.length) {e.preventDefault();focusRun(i+2,0);}
      };
      root.append(ta);
    });
  }
  draw();
  return {choose,read:()=>packNote(parts),pending:()=>busy,discard:()=>{if(staged.length)void api.noteImage('discard',staged);}};
}

function editNote(note) {
  const live=note.id==='live';
  const form=element('div','note-form');
  const root=element('div','note-ta');
  const editor=noteEditor(root,note);
  const tip=element('span','muted','⌘V 粘贴图片 · ⌘↵ 保存');
  const bar=element('div','row-gap');
  bar.append(action('＋ 图片',editor.choose),tip);
  form.append(bar,root);
  showDialog(live?'编辑首页随笔记':'编辑归档笔记', form,'保存',async()=>{
    if(editor.pending()){tip.textContent='图片正在插入，请稍后保存';return false;}
    const {body,images}=editor.read();
    if(!live && !body.trim() && !images.length){tip.textContent='请保留文字或图片';return false;}
    if(live) await saveItems({scratchNote:body,scratchImages:images});
    else await saveItems({notes:appState.notes.map(item=>item.id===note.id?
      {...item,body,images,title:short(body.trim().split('\n')[0]) || '图片笔记'}:item)});
    renderNotesPage();
    toast('已保存笔记');
  });
  byId('library-dialog').addEventListener('close',()=>{editor.discard();form.remove();},{once:true});
  root.onkeydown=e=>{
    if(e.key==='Enter' && !e.isComposing && (e.metaKey || e.ctrlKey)) byId('dialog-actions').querySelector('.primary').click();
  };
  root.querySelector('textarea').focus();
}
