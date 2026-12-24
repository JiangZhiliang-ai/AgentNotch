'use strict';

const layoutHistory = [];
let dragSrc = null;

function currentLayout() {
  if (Board.valid(appState.boardLayout?.tiles)) return appState.boardLayout;
  ensureBentoState();
  const visible = appState.bentoOrder.filter(id => !appState.bentoHidden.includes(id));
  const placements = resolveBentoPlacements(visible,appState.bentoSizes);
  return {
    tiles:Board.migrate(visible,placements,appState.flowSizes),
    hideAI:appState.bentoHidden.includes('ai'),
  };
}

function changeLayout(next,message,remember = true) {
  if (!Board.valid(next.tiles)) return toast('无法放置，已保留原排版');
  const previous = currentLayout();
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  if (remember) {
    layoutHistory.push(previous);
    if (layoutHistory.length > 30) layoutHistory.shift();
  }
  persist({boardLayout:next},message);
  renderHome();
  schedulePanelResize(true);
}

function undoLayout() {
  if (layoutHistory.length && !dragSrc) changeLayout(layoutHistory.pop(),'已撤销上一步',false);
}

function savedLayouts() {
  return Array.isArray(appState.savedBoards) ? appState.savedBoards.filter(item =>
    typeof item?.name === 'string' && Board.valid(item.layout?.tiles)) : [];
}

function renderSaved(selected = byId('layout-select').value) {
  const list = byId('layout-select');
  const saved = savedLayouts();
  list.replaceChildren(new Option(saved.length ? '选择我的布局' : '暂无已存布局',''));
  for (const item of saved) list.add(new Option(item.name,item.name));
  list.value = saved.some(item => item.name === selected) ? selected : '';
  list.disabled = !saved.length;
  byId('layout-delete').disabled = !list.value;
}

function setupBoardTools() {
  for (const name of Board.names) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = name;
    button.dataset.preset = name;
    button.onclick = () => changeLayout({...currentLayout(),tiles:Board.preset(name)},'已切换到' + name + '布局');
    byId('layout-presets').append(button);
  }
  byId('layout-undo').onclick = undoLayout;
  byId('btn-reset').onclick = () => changeLayout({tiles:Board.balanced(Board.ids),hideAI:false},'已恢复默认');
  byId('btn-shuffle').onclick = () => {
    const tiles = Board.preset(Board.names[Math.floor(Math.random()*Board.names.length)]);
    const ids = [...Board.ids];
    changeLayout({...currentLayout(),tiles:tiles.map(t => ({...t,id:ids.splice(Math.floor(Math.random()*ids.length),1)[0]}))},'已随机搭配');
  };
  byId('layout-save').onclick = () => {
    const box = document.createElement('input');
    box.className = 'inp';
    box.id = 'layout-name';
    box.placeholder = '给当前布局起个名字';
    box.maxLength = 30;
    box.oninput = () => box.setCustomValidity('');
    box.onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing) byId('dialog-actions').lastElementChild.click();
    };
    showDialog('另存为我的布局',box,'保存',async () => {
      const name = box.value.trim();
      const saved = savedLayouts();
      if (!name || saved.some(item => item.name === name)) {
        box.setCustomValidity(name ? '已有同名布局，请换个名称' : '请输入名称');
        box.reportValidity();
        return false;
      }
      await saveItems({savedBoards:[...saved,{name,layout:currentLayout()}]});
      renderSaved(name);
      setStatus('布局已保存');
    });
    box.focus();
  };
  byId('layout-select').onchange = e => {
    const saved = savedLayouts().find(item => item.name === e.target.value);
    byId('layout-delete').disabled = !saved;
    if (saved) changeLayout(saved.layout,'已应用「'+saved.name+'」');
  };
  byId('layout-delete').onclick = () => {
    const name = byId('layout-select').value;
    if (name) confirmRemoval('删除布局「'+name+'」？','当前排版和卡片内容会保留。',async () => {
      await saveItems({savedBoards:savedLayouts().filter(item => item.name !== name)});
      renderSaved('');
      setStatus('已删除保存的布局');
    });
  };
  window.addEventListener('keydown',e => {
    if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
    if (currentPage === 'home' && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z'
        && !e.target.closest('input,textarea,select,[contenteditable]') && layoutHistory.length) {
      e.preventDefault();
      undoLayout();
    }
  });
}

function drawBoardTools(layout) {
  const row = byId('toggle-row');
  row.replaceChildren();
  for (const id of ALL_MODULE_IDS) {
    const visible = id === 'ai' ? !layout.hideAI : layout.tiles.some(t => t.id === id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mod-toggle' + (visible ? '' : ' off');
    b.setAttribute('aria-pressed',String(visible));
    b.textContent = (visible ? '✓ ' : '＋ ') + MODULES[id].name;
    b.onclick = () => {
      if (id !== 'ai' && visible && layout.tiles.length === 1) return toast('至少保留 1 个组件');
      const next = id === 'ai' ? {...layout,hideAI:visible} : {...layout,tiles:Board.toggle(layout.tiles,id)};
      changeLayout(next,(visible ? '已隐藏' : '已显示') + MODULES[id].name);
    };
    row.append(b);
  }
  byId('layout-undo').disabled = !layoutHistory.length;
  const active = savedLayouts().find(item => JSON.stringify(item.layout) === JSON.stringify(layout));
  renderSaved(active?.name || '');
  for (const b of byId('layout-presets').querySelectorAll('button[data-preset]')) {
    b.setAttribute('aria-pressed',String(JSON.stringify(layout.tiles) === JSON.stringify(Board.preset(b.dataset.preset))));
  }
}

function positionTile(card,t) {
  card.style.gridColumn = (t.x+1)+' / span '+t.w;
  card.style.gridRow = (t.y+1)+' / span '+t.h;
  card.dataset.widgetSize = t.h <= 3 ? 'mini' : t.w <= 5 || t.h <= 4 ? 'small' : t.w*t.h >= 80 ? 'large' : 'medium';
}

function dropZone(r,x,y) {
  const u = (x-r.left)/r.width, v = (y-r.top)/r.height;
  const distances = [u,1-u,v,1-v];
  const min = Math.min(...distances);
  return min < .24 ? ['left','right','top','bottom'][distances.indexOf(min)] : 'center';
}

function bindBoard(grid,layout) {
  const tiles = layout.tiles;
  if (tiles.length === 1) return;
  const cards = new Map([...grid.children].map(c => [c.dataset.id,c]));
  for (const t of tiles) {
    const card = cards.get(t.id);
    const head = card.querySelector('.c-head');
    head.title = '拖到卡片中央互换，拖到边缘插入';
    head.onpointerdown = e => start(e,t,'move');
    const corner = document.createElement('div');
    corner.className = 'resize-handle';
    corner.title = '拖动调整宽高，邻卡同步让位';
    corner.onpointerdown = e => start(e,t,'both');
    card.append(corner);
    for (const axis of ['x','y']) {
      if (axis === 'x' ? t.x+t.w === Board.cols : t.y+t.h === Board.rows) continue;
      const seam = document.createElement('div');
      seam.className = 'board-seam seam-'+axis;
      seam.title = '拖动分界线';
      positionTile(seam,t);
      seam.onpointerdown = e => start(e,t,axis);
      grid.append(seam);
    }
  }

  function start(e,t,mode) {
    if (dragSrc || !e.isPrimary || e.button || e.ctrlKey || e.target.closest('button,input,select,a')) return;
    const bounds = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    // Hit-test against the original rectangles so previews never move the drop target.
    const rects = [...cards].filter(([id]) => id !== t.id).map(([id,c]) => [id,c.getBoundingClientRect()]);
    const controller = new AbortController();
    const options = {capture:true,signal:controller.signal};
    const labels = {left:'左侧插入',right:'右侧插入',top:'上方插入',bottom:'下方插入',center:'互换位置'};
    let preview = tiles;
    const hint = document.createElement('div');
    hint.className = 'board-hint';
    function move(ev) {
      if (ev.pointerId !== e.pointerId) return;
      const x = ev.clientX, y = ev.clientY;
      const dx = x-e.clientX, dy = y-e.clientY;
      if (!dragSrc) {
        if (Math.hypot(dx,dy) <= 5) return;
        dragSrc = t.id;
        grid.setPointerCapture(e.pointerId);
        grid.classList.add('previewing');
        cards.get(t.id).classList.add('board-active');
        document.body.append(hint);
      }
      if (mode === 'move') {
        const hit = rects.find(([,r]) => x>=r.left-gap/2 && x<=r.right+gap/2 && y>=r.top-gap/2 && y<=r.bottom+gap/2);
        preview = tiles;
        hint.textContent = '移到另一张卡片';
        if (hit) {
          const zone = dropZone(hit[1],x,y);
          preview = Board.drop(tiles,t.id,hit[0],zone);
          hint.textContent = MODULES[hit[0]].name+' · '+labels[zone];
        }
      } else {
        const dw = mode === 'y' ? 0 : Math.round(dx*Board.cols/(bounds.width+gap));
        const dh = mode === 'x' ? 0 : Math.round(dy*Board.rows/(bounds.height+gap));
        preview = Board.resize(tiles,t.id,dw,dh);
        const item = preview.find(v => v.id === t.id);
        hint.textContent = MODULES[t.id].name+'  '+item.w+' × '+item.h;
      }
      for (const v of preview) positionTile(cards.get(v.id),v);
      hint.style.left = Math.min(x+12,innerWidth-hint.offsetWidth-8)+'px';
      hint.style.top = Math.max(5,y-38)+'px';
    }
    function end(commit) {
      controller.abort();
      if (!dragSrc) return;
      dragSrc = null;
      hint.remove();
      grid.classList.remove('previewing');
      cards.get(t.id).classList.remove('board-active');
      if (grid.hasPointerCapture(e.pointerId)) grid.releasePointerCapture(e.pointerId);
      if (commit && JSON.stringify(preview) !== JSON.stringify(tiles) && Board.valid(preview)) {
        changeLayout({...layout,tiles:preview},'已调整'+MODULES[t.id].name+' · ⌘Z 撤销');
      } else {
        for (const v of tiles) positionTile(cards.get(v.id),v);
      }
    }
    window.addEventListener('pointermove',move,options);
    window.addEventListener('pointerup',ev => { if (ev.pointerId === e.pointerId) end(true); },options);
    window.addEventListener('pointercancel',() => end(false),options);
    grid.addEventListener('lostpointercapture',ev => { if (ev.target === grid && ev.pointerId === e.pointerId) end(false); },options);
    window.addEventListener('blur',() => end(false),{signal:controller.signal});
    window.addEventListener('keydown',ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); end(false); }
    },options);
  }
}
