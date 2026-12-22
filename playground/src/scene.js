import { $, element, button } from './dom.js';
import { CODE, tabName, groupName, axisName } from './fixtures.js';
import { groupLocked, overlayFor } from './model.js';
import { createTabStrip, disposeTabStrips, revealTabControl, tabPresentation } from './tab-strip.js';

export function setRect(node, rect, state) {
  node.style.left = `${rect.x / state.width * 100}%`;
  node.style.top = `${rect.y / state.height * 100}%`;
  node.style.width = `${rect.width / state.width * 100}%`;
  node.style.height = `${rect.height / state.height * 100}%`;
}

export function panelContent(id, rect, meta) {
  const body = element('div', 'panel-content');
  if (CODE.has(id)) {
    body.append(element('div', 'pathline', `playground  ›  src  ›  ${id}`));
    const code = element('div', 'code');
    for (const [index, line] of CODE.get(id).entries()) {
      const row = element('div', 'code-line');
      const number = element('span', 'line-no', String(index + 1));
      number.setAttribute('aria-hidden', 'true');
      const text = element('span');
      for (const part of line) text.append(Array.isArray(part) ? element('span', part[1], part[0]) : part);
      row.append(number, text);
      code.append(row);
    }
    body.append(code);
  } else if (id === 'files' || id === 'outline') {
    body.append(element('div', 'panel-caption', id === 'files' ? 'MOONDOCK / 项目文件' : 'MAIN.MBT / 符号'));
    const list = element('ul', 'file-list');
    const entries = id === 'files' ? [
      ['▾  src', 'file-dir'], ['◈  main.mbt', 'indent current-file'], ['◈  workspace.mbt', 'indent'],
      ['▸  tests', 'file-dir'], ['◇  moon.mod', ''], ['≡  README.md', ''],
    ] : [['⌘  main()', 'current-file'], ['◇  viewport', 'indent'], ['◇  workspace', 'indent']];
    for (const [text, cls] of entries) list.append(element('li', cls, text));
    body.append(list);
  } else if (id === 'terminal' || id === 'problems') {
    body.append(element('div', 'pathline', id === 'terminal' ? '本地终端 · 示例' : '问题 · 示例'));
    const log = element('div', 'terminal');
    if (id === 'terminal') log.append(element('strong', '', '❯ '), 'moon check\nFinished. 0 errors, 0 warnings.');
    else log.append(element('strong', '', '✓ '), '未发现问题');
    body.append(log);
  } else {
    body.append(element('div', 'panel-caption', id === 'inspector' ? 'PANEL / 属性' : '标签 / 属性'));
    const info = element('dl', 'panel-info');
    for (const [label, value] of [['标签', meta?.title ?? tabName(id)], ['位置', `${rect.x}, ${rect.y}`], ['尺寸', `${rect.width} × ${rect.height}`]]) {
      const row = element('div');
      row.append(element('dt', '', label), element('dd', '', value));
      info.append(row);
    }
    body.append(info);
  }
  return body;
}

export function createScene({ surface, scene, overlaysUI, dispatch, apply, openTabManagement }) {
  function fitSurface(state) {
    if (!state.layout) return;
    const stage = $('stage');
    const css = getComputedStyle(stage);
    const available = stage.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const scale = Math.max(0, Math.min(1, available / state.width, 620 / state.height));
    surface.style.width = `${state.width * scale}px`;
    surface.style.height = `${state.height * scale}px`;
    const caption = `${Math.round(scale * 100)}% 显示`;
    if ($('scale').textContent !== caption) $('scale').textContent = caption;
  }

  function renderScene(state, layout = state.layout, motion = {}) {
    const { maximizedGroup } = state;
    if (maximizedGroup !== null) {
      surface.dataset.maximized = maximizedGroup;
      layout = {
        groups: { [maximizedGroup]: { x: 0, y: 0, width: state.width, height: state.height } },
        dividers: {},
      };
    } else {
      delete surface.dataset.maximized;
    }
    disposeTabStrips(scene);
    const focused = scene.contains(document.activeElement) ? document.activeElement.dataset : null;
    const fragment = document.createDocumentFragment();
    for (const [id, rect] of Object.entries(layout.groups)) {
      const item = state.index.groups.get(id);
      if (!item || rect.width === 0 || rect.height === 0) continue;
      const panel = element('section', 'panel');
      const locked = groupLocked(state, id);
      panel.dataset.groupId = id;
      if (locked) panel.dataset.locked = '';
      panel.setAttribute('aria-label', groupName(id));
      setRect(panel, rect, state);
      panel.append(createTabStrip({ state, group: item, locked, apply, focusTab,
        activate: (tabId) => !apply({ type: 'activate', id: tabId }).error }));
      if (item.active !== null) panel.append(panelContent(item.active, rect, tabPresentation(state, item.active)));
      fragment.append(panel);
    }
    for (const [id, rect] of Object.entries(layout.dividers)) {
      const item = state.index.splits.get(id);
      if (!item || rect.width === 0 || rect.height === 0) continue;
      const divider = element('div', 'divider');
      divider.dataset.control = 'divider';
      divider.dataset.id = id;
      divider.dataset.axis = item.axis;
      const locked = state.lockedSplits.has(id);
      divider.tabIndex = locked ? -1 : 0;
      divider.setAttribute('role', 'separator');
      if (locked) divider.setAttribute('aria-disabled', 'true');
      divider.setAttribute('aria-label', `${axisName(item.axis)} ${id}，${locked ? '分隔条已锁定' : '可用方向键调整'}`);
      if (!locked) divider.title = '双击行为可在分组与布局工具中设置 · 方向键调整';
      divider.setAttribute('aria-orientation', item.axis === 'horizontal' ? 'vertical' : 'horizontal');
      divider.setAttribute('aria-valuenow', String(Math.round(item.ratio / 100)));
      if (motion.draggedDivider === id) divider.classList.add('is-dragging');
      setRect(divider, rect, state);
      fragment.append(divider);
    }
    if (!fragment.childElementCount) {
      const empty = element('div', 'empty-board');
      const emptyTree = state.workspace.root === null;
      empty.append(element('span', '', '◫'), element('strong', '', emptyTree ? '工作区暂无标签' : '没有可见标签组'),
        element('small', '', emptyTree ? '新增标签即可创建第一个标签组。' : '放大视口或重新打开已关闭的标签。'));
      if (emptyTree) {
        const add = button('button-accent', '新增标签');
        add.addEventListener('click', openTabManagement);
        empty.append(add);
      }
      fragment.append(empty);
    }
    scene.replaceChildren(fragment);
    if (focused && !motion.moved) {
      const controls = [...scene.querySelectorAll('[data-control]')];
      const next = controls.find((node) => node.dataset.control === focused.control && node.dataset.id === focused.id &&
        !node.disabled && !node.hidden && node.getAttribute('aria-disabled') !== 'true')
        ?? controls.find((node) => node.dataset.control === 'tab' && node.dataset.id === state.selected)
        ?? controls.find((node) => node.dataset.control === 'tab');
      (next ?? $('compact')).focus({ preventScroll: true });
      if (next?.dataset.control === 'tab') revealTabControl(next);
    }
    if (!motion.moved) overlaysUI.render(state, maximizedGroup);
  }

  function renderTree(state) {
    const focused = $('tree').contains(document.activeElement) ? document.activeElement.dataset.groupId : undefined;
    const hidden = new Set(state.hidden);
    const manual = new Set(state.manual);
    function build(node) {
      const li = element('li');
      const row = element('div', 'tree-row');
      const isGroup = node.type === 'group';
      row.append(element('span', 'tree-glyph', isGroup ? '◇' : node.axis === 'horizontal' ? '↔' : '↕'));
      if (isGroup) {
        const label = button('tree-name', groupName(node.id), `选择 ${groupName(node.id)} 的标签`);
        label.disabled = node.tabs.length === 0;
        label.dataset.groupId = node.id;
        label.title = node.id;
        label.addEventListener('click', () => dispatch({ type: 'select', id: node.active ?? node.tabs[0]?.id }));
        const open = node.tabs.filter((entry) => !entry.closed).length;
        const priority = Object.hasOwn(state.priorities, node.id) ? ` · P${state.priorities[node.id]}` : ' · 受保护';
        row.classList.toggle('is-current', node.tabs.some((entry) => state.selected === entry.id));
        row.classList.toggle('is-hidden', hidden.has(node.id));
        row.classList.toggle('is-manual', manual.has(node.id));
        const mode = overlayFor(state, node.id)?.mode;
        const visibility = manual.has(node.id) ? '隐藏 · ' : hidden.has(node.id) ? '折叠 · '
          : mode === 'float' ? '浮动 · ' : mode === 'rail' ? '侧栏 · ' : '';
        const lock = groupLocked(state, node.id) ? '锁定 · ' : '';
        row.append(label, element('span', 'tree-meta', `${lock}${visibility}${open}/${node.tabs.length}${priority}`));
      } else {
        row.title = node.id;
        row.append(element('span', 'tree-name', axisName(node.axis)), element('span', 'tree-meta', `${node.ratio / 100}%`));
      }
      li.append(row);
      if (!isGroup) {
        const children = element('ul');
        children.append(build(node.first), build(node.second));
        li.append(children);
      }
      return li;
    }
    const root = state.workspace.root;
    const list = element('ul');
    if (root) list.append(build(root));
    $('tree').replaceChildren(root ? list : element('p', 'dim', '空工作区'));
    if (focused !== undefined) {
      [...$('tree').querySelectorAll('button')].find((node) => node.dataset.groupId === focused)?.focus({ preventScroll: true });
    }
  }

  function focusTab(id, options) {
    const control = [...scene.querySelectorAll('[data-control="tab"]')].find((node) => node.dataset.id === id);
    control?.focus({ preventScroll: true, ...options });
    revealTabControl(control);
  }

  function revealTab(id) {
    const activeTabs = surface.querySelectorAll('.tab-select[aria-pressed="true"], .overlay-tab[aria-pressed="true"]');
    revealTabControl([...activeTabs].find((node) => node.dataset.tabId === id));
  }

  return { fitSurface, renderScene, renderTree, focusTab, revealTab };
}
