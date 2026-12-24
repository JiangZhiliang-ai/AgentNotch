'use strict';

const NAV_LIBRARIES = { todo:'待办', clip:'剪贴', notes:'笔记', commands:'指令', recordings:'录音' };

function navigationLayout(saved, width, notchWidth) {
  const all = Object.keys(NAV_LIBRARIES);
  const selected = all.filter(id => !Array.isArray(saved) || saved.includes(id));
  // Header content width excludes the 14px padding on either side. Keep the
  // left buttons out of the camera cutout, including when “更多” is required.
  const available = (width - notchWidth) / 2 - 6;
  const fitsAll = width >= 907 && 46 + all.length * 50 <= available;
  const limit = fitsAll ? all.length : Math.max(0, Math.min(
    width < 907 ? 2 : all.length, Math.floor((available - 46 - 66) / 50)
  ));
  const visible = selected.slice(0,limit);
  return { selected, visible, overflow:all.filter(id => !visible.includes(id)), deferred:selected.slice(limit) };
}

function createTopbar({ navigate, save, hide }) {
  const bar = byId('notch-topbar'), left = bar.querySelector('.ear-left');
  const more = byId('nav-more'), menu = byId('nav-overflow'), fold = byId('nav-fold');
  const customize = byId('nav-customize'), choices = byId('nav-choices');
  const buttons = new Map();
  let saved, notch = 0, current = 'home', press = null;

  function closeMenu() {
    menu.hidden = true;
    more.setAttribute('aria-expanded','false');
  }
  function activate(page) {
    current = page;
    for (const btn of bar.querySelectorAll('[data-page]')) {
      const active = btn.dataset.page === page;
      btn.classList.toggle('active',active);
      if (active) btn.setAttribute('aria-current','page');
      else btn.removeAttribute('aria-current');
    }
    more.classList.toggle('active',menu.querySelector('[aria-current]') !== null);
  }
  function layout() {
    closeMenu();
    const { selected, visible, overflow, deferred } = navigationLayout(saved,bar.clientWidth,notch);
    for (const input of choices.querySelectorAll('input')) input.checked = selected.includes(input.value);
    for (const id of visible) left.insertBefore(buttons.get(id),more);
    for (const id of overflow) menu.insertBefore(buttons.get(id),customize);
    more.hidden = !overflow.length;
    more.classList.toggle('contains-rec',overflow.includes('recordings'));
    menu.style.left = more.offsetLeft + 'px';
    byId('nav-summary').textContent = deferred.length
      ? '当前宽度下，' + deferred.map(id => NAV_LIBRARIES[id]).join('、') + ' 暂放在「更多」，加宽后自动恢复。'
      : '已选 ' + selected.length + ' 项 · 只改变顶栏，首页卡片保持原样。';
    activate(current);
    positionHint();
  }
  function positionHint(x) {
    // The center of a notched screen is physically hidden. Put the hint on
    // the hovered side, falling back to the wider side for very small gaps.
    if (!notch) return fold.style.removeProperty('--hint-x');
    const rect = fold.getBoundingClientRect();
    const center = bar.getBoundingClientRect().left + bar.clientWidth / 2;
    const l = center - notch / 2 - rect.left, r = rect.right - center - notch / 2;
    const leftSide = l >= 55 && (x < center || r < 55);
    fold.style.setProperty('--hint-x',(leftSide ? l/2 : rect.width - r/2) + 'px');
  }
  for (const [id,name] of Object.entries(NAV_LIBRARIES)) {
    const btn = element('button','nav-btn',name);
    btn.type = 'button';
    btn.dataset.page = id;
    buttons.set(id,btn);
    const label = element('label','',name);
    const input = element('input');
    input.type = 'checkbox';
    input.value = id;
    label.append(input);
    choices.append(label);
  }
  function change(next) {
    saved = next;
    layout();
    save(next);
  }
  choices.onchange = () => change([...choices.querySelectorAll('input:checked')].map(input => input.value));
  byId('nav-reset').onclick = () => change(Object.keys(NAV_LIBRARIES));

  more.onclick = () => {
    menu.hidden = !menu.hidden;
    more.setAttribute('aria-expanded',String(!menu.hidden));
  };
  bar.addEventListener('click',event => {
    const btn = event.target.closest('[data-page], #nav-customize');
    if (!btn) return;
    if (menu.contains(btn)) more.focus({preventScroll:true});
    closeMenu();
    navigate(btn.dataset.page || 'settings',btn === customize);
  });
  document.addEventListener('pointerdown',event => {
    press = null;
    if (!menu.hidden && !left.contains(event.target)) {
      closeMenu();
      return;
    }
    if (event.target === fold && eligible(event)) {
      press = {x:event.clientX,y:event.clientY};
      event.preventDefault();
    }
  },true);
  left.addEventListener('focusout',event => { if (!left.contains(event.relatedTarget)) closeMenu(); });
  window.addEventListener('blur',() => { closeMenu(); press = null; });
  window.addEventListener('keydown',event => {
    if (event.key === 'Escape' && !menu.hidden && !event.isComposing) {
      event.preventDefault();
      closeMenu();
      more.focus();
    }
  });
  function eligible(e) {
    return !e.button && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey &&
      menu.hidden && !bar.closest('.editing') && !document.querySelector('dialog[open]');
  }
  for (const type of ['pointercancel','wheel','scroll','dragstart']) {
    window.addEventListener(type,() => { press = null; },true);
  }
  window.addEventListener('pointermove',e => {
    if (press && Math.hypot(e.clientX-press.x,e.clientY-press.y)>5) press = null;
  });
  fold.onpointermove = e => positionHint(e.clientX);
  fold.onclick = e => {
    const start = press;
    press = null;
    if (eligible(e) && !e.defaultPrevented && (!e.detail || (start &&
        Math.hypot(e.clientX-start.x,e.clientY-start.y)<=5))) hide();
  };
  let width = 0;
  new ResizeObserver(() => {
    if (width !== bar.clientWidth) { width = bar.clientWidth; layout(); }
  }).observe(bar);
  return {
    activate, closeMenu,
    load(value) { saved = value; layout(); },
    metrics(value) { if (notch !== value) { notch = value; layout(); } },
  };
}

if (typeof module !== 'undefined') module.exports = { navigationLayout };
