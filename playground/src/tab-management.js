import { $, option } from './dom.js';
import { groupName } from './fixtures.js';
import { tabMeta } from './metadata.js';
import { tabDisplayName } from './tab-labels.js';
import { groupLocked, hasOpenTabs } from './model.js';

const MAIN_GROUP = 'main-group';
const ADD_SIZE = { width: 120, height: 80 };
const REMOVE_HINT = '从布局中移除上方选中的标签（含已关闭）；不同于关闭，仍可撤销。';

export function createTabManagement({ getState, apply, setStatus, revealTab }) {
  const panel = $('tab-management');
  const form = $('add-tab-form');
  const groupChoice = $('add-tab-group');
  const idInput = $('add-tab-id');
  const addButton = $('add-tab');
  const removeButton = $('remove-tab');
  const choice = $('tab-choice');
  const status = $('tab-management-status');

  function feedback(message = '', kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function targetGroup(state) {
    if (!state.layout) return null;
    if (state.workspace.root === null) return MAIN_GROUP;
    return state.index.groups.has(groupChoice.value) ? groupChoice.value : null;
  }

  function renderAdd(state) {
    const group = targetGroup(state);
    const locked = group !== null && groupLocked(state, group);
    groupChoice.disabled = !state.layout;
    idInput.disabled = group === null;
    addButton.disabled = group === null || locked || !idInput.value.trim();
    $('add-tab-hint').textContent = locked ? '目标组已锁定，请解锁后新增标签。'
      : state.workspace.root === null ? '空工作区将创建 main-group，默认最小尺寸 120 × 80 px。'
        : '需要唯一 ID，默认最小尺寸 120 × 80 px。';
  }

  function removeIssue(state, id) {
    const entry = state.index.tabs.get(id);
    if (!state.layout || !entry) return '没有所选标签。';
    if (groupLocked(state, entry.group.id)) return '所选标签所在组已锁定，请解锁后再移除。';
    const { pinned, closable } = tabMeta(state, id);
    return pinned ? '固定标签不可移除。' : !closable ? '不可关闭的标签也不可移除。' : '';
  }

  function renderSelection(state) {
    const issue = removeIssue(state, choice.value);
    removeButton.disabled = Boolean(issue);
    $('remove-tab-hint').textContent = issue && state.index.tabs.has(choice.value) ? issue : REMOVE_HINT;
  }

  function render(state) {
    const previous = groupChoice.value;
    const ids = [...state.index.groups.keys()];
    const selectedGroup = state.index.tabs.get(state.selected)?.group.id;
    const options = ids.map((id) => {
      const label = groupName(id);
      const suffix = groupLocked(state, id) ? ' · 已锁定' : !hasOpenTabs(state.index.groups.get(id)) ? ' · 无开放标签' : '';
      return option(id, label + suffix);
    });
    if (state.layout && state.workspace.root === null) options.push(option(MAIN_GROUP, 'main-group（自动创建）'));
    groupChoice.replaceChildren(...options);
    if (ids.includes(previous)) groupChoice.value = previous;
    else if (ids.includes(selectedGroup)) groupChoice.value = selectedGroup;
    renderAdd(state);
    renderSelection(state);
    feedback();
  }

  function localError(message) {
    setStatus(message, 'error');
    feedback(message, 'error');
  }

  for (const [node, type] of [[idInput, 'input'], [groupChoice, 'change']]) {
    node.addEventListener(type, () => {
      renderAdd(getState());
      feedback();
    });
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const state = getState();
    const id = idInput.value.trim();
    const group = targetGroup(state);
    if (!id || group === null || groupLocked(state, group)) return;
    const { tabs, groups, splits } = state.index;
    if (tabs.has(id) || groups.has(id) || splits.has(id) || (state.workspace.root === null && id === MAIN_GROUP)) {
      localError(`ID 已存在或已被组占用：${id}`);
      return;
    }
    const { error } = apply({ type: 'add', group, id, ...ADD_SIZE }, '无法新增标签');
    if (error) {
      feedback(`无法新增标签 · ${error}`, 'error');
      return;
    }
    idInput.value = '';
    renderAdd(getState());
    idInput.focus({ preventScroll: true });
    revealTab(id);
    feedback(`已新增「${id}」，可撤销。`, 'ok');
  });
  removeButton.addEventListener('click', () => {
    const state = getState();
    const id = choice.value;
    if (removeIssue(state, id)) return;
    const name = tabDisplayName(state, id);
    const target = name === id ? `ID「${id}」` : `「${name}」（ID: ${id}）`;
    const hint = `无法移除标签 ${target}`;
    const { error } = apply({ type: 'remove', id }, hint);
    if (error) {
      feedback(`${hint} · ${error}`, 'error');
      return;
    }
    feedback(`已移除 ${target}，可撤销。`, 'ok');
    (choice.disabled || $('minimum-fields').disabled ? idInput : choice).focus({ preventScroll: true });
  });

  function open() {
    panel.open = true;
    idInput.focus();
  }

  return { open, render, renderSelection };
}
