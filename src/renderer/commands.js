'use strict';

// Old entries remain usable without rewriting the user's saved text.
const Commands = (() => {
  const presets = ['决策', '补需求', '挖需求', '数据', '角色'];
  const category = item => item.category?.trim() || '未分类';
  const title = item => item.title?.trim() || Array.from(item.text.trim().split(/\r?\n/, 1)[0]).slice(0, 32).join('');
  const categories = items => [...new Set([...presets, ...items.map(category), '未分类'])];
  function matches(items, group, query) {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter(item => {
      if (group && category(item) !== group) return false;
      if (!terms.length) return true;
      const haystack = [category(item), item.title || '', item.text].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }
  return { presets, category, title, categories, matches };
})();
if (typeof module !== 'undefined') module.exports = Commands;

const commandViews = {
  home: { group: '', query: '' },
  library: { group: '', query: '' },
};
let selectedCommand = null;

function openCommands(id) {
  selectedCommand = id;
  Object.assign(commandViews.library, commandViews.home);
  goPage('commands');
}

function editCommand(item) {
  const form = element('div', 'command-editor');
  function field(tag, id, label, placeholder) {
    const wrap = element('label', '', label);
    const input = element(tag, 'inp');
    input.id = id;
    if (placeholder) input.placeholder = placeholder;
    wrap.append(input);
    form.append(wrap);
    return input;
  }
  const group = field('select', 'cmd-category', '用途');
  const view = currentPage === 'home' ? commandViews.home : commandViews.library;
  const groups = Commands.categories(appState.commands);
  for (const name of groups) group.add(new Option(name, name));
  group.add(new Option('＋ 自定义分类', ''));
  group.value = item ? Commands.category(item) : view.group || '未分类';
  const name = field('input', 'cmd-custom', '新分类', '例如，写作');
  name.maxLength = 16;
  const warning = element('div', 'cmd-warning');
  name.parentElement.hidden = true;
  group.onchange = () => {
    warning.textContent = '';
    name.parentElement.hidden = !!group.value;
    if (!group.value) name.focus();
  };
  const title = field('input', 'cmd-title', '短标题（选填）', '留空时显示正文首行');
  title.maxLength = 48;
  title.value = item?.title || '';
  const body = field('textarea', 'cmd-body', '提示词正文', '粘贴或输入完整提示词，⌘ + 回车保存');
  body.value = item?.text || '';
  const initialText = body.value;
  form.append(warning);
  showDialog(item ? '编辑指令' : '新建指令', form, '保存', async () => {
    if (!body.value.trim()) { body.focus(); return false; }
    const category = group.value || name.value.trim();
    if (!category || category === '全部') {
      warning.textContent = '请填写分类名称，不能使用「全部」。';
      name.focus();
      return false;
    }
    const cmd = {
      ...(item || { id: crypto.randomUUID(), createdAt: Date.now() }),
      category, title: title.value.trim(),
      // A textarea normalizes CRLF. Keep the original bytes on metadata-only edits.
      text: item && initialText === body.value ? item.text : body.value,
    };
    const commands = item ? appState.commands.map(c => c.id === cmd.id ? cmd : c) : [cmd, ...appState.commands];
    await saveItems({commands});
    selectedCommand = cmd.id;
    for (const state of Object.values(commandViews)) {
      if (!Commands.matches([cmd], state.group, state.query).length) {
        state.group = state.query = '';
      }
    }
    refreshCommands();
    toast('已保存到指令库');
  });
  const save = byId('dialog-actions').lastElementChild;
  body.oninput = () => { save.disabled = !body.value.trim(); };
  body.oninput();
  form.onkeydown = e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      save.click();
    }
  };
  (item ? title : body).focus();
}

function removeCommand(cmd) {
  confirmRemoval('删除这条指令？', Commands.title(cmd) + '\n首页和指令库会同时移除这条指令。', async () => {
    await saveItems({commands: appState.commands.filter(c => c.id !== cmd.id)});
    refreshCommands();
    toast('已删除指令');
  });
}
function refreshCommands() {
  renderHomeCommands();
  if (currentPage === 'commands') renderCommandsPage();
}

function commandRow(cmd, active, choose, filter) {
  const row = element('div', 'mini-clip command-row' + (active ? ' active' : ''));
  const group = Commands.category(cmd);
  const tag = action(group, () => filter(group), 'cmd-tag');
  tag.title = '筛选「' + group + '」';
  tag.dataset.tone = Commands.presets.indexOf(group);
  const view = action(Commands.title(cmd), choose, 'text-action command-text');
  view.title = Commands.title(cmd) + '\n' + short(cmd.text);
  if (active) view.setAttribute('aria-current', 'true');
  const copy = iconAction('复制全文', 'copy', () => copyText(cmd.text));
  copy.append(element('span', '', '复制'));
  row.append(tag, view, copy);
  return row;
}

function renderCommandList(home) {
  const prefix = home ? 'home-cmd' : 'command';
  const list = byId(prefix + '-list');
  if (!list) return;
  const input = byId(prefix + '-search');
  const filters = byId(prefix + '-filters');
  const state = home ? commandViews.home : commandViews.library;
  const render = home ? renderHomeCommands : renderCommandsPage;
  const groups = new Set(appState.commands.map(Commands.category));
  if (!groups.has(state.group)) state.group = '';
  if (input.value !== state.query) input.value = state.query;
  input.oninput = () => { state.query = input.value; render(); };
  const filter = group => { state.group = group; render(); };
  filters.replaceChildren();
  const options = ['', ...Commands.categories(appState.commands).filter(g => groups.has(g))];
  for (const group of options) {
    const btn = action(group || '全部', () => filter(group), 'cmd-filter');
    btn.setAttribute('aria-pressed', String(group === state.group));
    filters.append(btn);
  }
  filters.hidden = !groups.size;
  const rows = Commands.matches(appState.commands, state.group, state.query);
  const current = rows.find(c => c.id === selectedCommand) || rows[0];
  list.replaceChildren();
  const limited = home && !state.group && !state.query.trim() && rows.length > 6;
  for (const cmd of limited ? rows.slice(0, 6) : rows) {
    const choose = () => {
      if (home) return openCommands(cmd.id);
      selectedCommand = cmd.id;
      renderCommandsPage();
    };
    list.append(commandRow(cmd, !home && cmd === current, choose, filter));
  }
  if (limited) list.append(action('查看全部 ' + rows.length + ' 条 ↗', () => openCommands(null), 'text-action cmd-more'));
  if (!current) {
    const empty = element('div','library-empty',appState.commands.length ? '没有匹配的指令' : '还没有常用指令');
    if (appState.commands.length) empty.append(action('清空筛选', () => { state.query = ''; filter(''); }, 'text-action cmd-more'));
    list.append(empty);
  }
  if (home) {
    byId('home-cmd-new').onclick = () => editCommand();
    return;
  }
  byId('command-count').textContent = (state.group || state.query.trim() ? '匹配 ' : '共 ') + rows.length + ' 条';
  const detail = byId('command-detail');
  detail.replaceChildren();
  detail.scrollTop = 0;
  if (!current) return;
  selectedCommand = current.id;
  const toolbar = element('div','library-toolbar');
  const controls = element('div','row-gap');
  controls.append(action('复制全文', () => copyText(current.text),'btn primary'),
    action('编辑', () => editCommand(current)), action('删除', () => removeCommand(current),'btn danger'));
  const info = [Commands.category(current), created(current.createdAt), Array.from(current.text).length + ' 字'];
  toolbar.append(element('div','muted',info.filter(Boolean).join(' · ')), controls);
  detail.append(toolbar, element('h3','cmd-heading',Commands.title(current)), element('pre','library-body',current.text));
  list.querySelector('.active')?.scrollIntoView({block:'nearest'});
}
function renderHomeCommands() { renderCommandList(true); }
function renderCommandsPage() { renderCommandList(false); }
