import { $, element, button, option } from './dom.js';
import { NORMAL, COMPACT, groupName } from './fixtures.js';
import { tabMeta } from './metadata.js';
import { tabDisplayName, tabIdentity } from './tab-labels.js';
import { I32_MAX, VIEWPORT_MAX, SIZING_FIELDS, int, hasOpenTabs, groupLocked, overlayFor,
  selectedVisibleTab, moveTab, swapTargets, visibilityLabel, presetData } from './model.js';

export function setStatus(message, kind = '') {
  const status = $('status');
  if (status.textContent !== message) status.textContent = message;
  status.dataset.kind = kind;
}
export function readyStatus(state, divider) {
  const { maximizedGroup } = state;
  if (!state.layout) return '尚无可用布局';
  const count = Object.keys(state.layout.groups).length;
  if (maximizedGroup !== null) return `已最大化：${groupName(maximizedGroup)} · 停靠已暂停`;
  return `${count} 个可见组 · ${state.hidden.length} 个自动折叠 · ${state.manual.length} 个主动隐藏 · 分隔条 ${divider} px`;
}

export function createControls({ getState, dispatch, apply, focusTab, choice, changeOverlay, presets }) {
  const { listPresets, savePreset, loadPreset, deletePreset } = presets;

  function renderHistory(state) {
    $('history-tools').disabled = !state.layout;
    $('undo').disabled = !state.canUndo;
    $('redo').disabled = !state.canRedo;
  }
  const hasImmovable = (state, id) => state.index.groups.get(id)?.tabs.some((item) => !tabMeta(state, item.id).movable);
  function eligibleSwapTargets(state) {
    if (hasImmovable(state, state.index.tabs.get(state.selected)?.group.id)) return [];
    return swapTargets(state).filter((id) => !hasImmovable(state, id));
  }
  function renderLayoutTools(state) {
    const { maximizedGroup } = state;
    const selected = state.index.tabs.get(state.selected);
    const label = selected ? `已选：${tabDisplayName(state, selected.item.id)}` : '未选择标签';
    $('tool-selection').textContent = label;
    $('tool-selection').title = label;
    $('tab-tools').disabled = !state.layout;
    const movable = selected && tabMeta(state, selected.item.id).movable;
    $('tab-left').disabled = !movable || !moveTab(state, -1);
    $('tab-right').disabled = !movable || !moveTab(state, 1);
    $('toggle-maximize').disabled = maximizedGroup === null && !selectedVisibleTab(state);
    $('toggle-maximize').textContent = maximizedGroup === null ? '最大化组' : '还原布局';
    const target = $('swap-target');
    const previous = target.value;
    const targets = eligibleSwapTargets(state);
    target.replaceChildren(option('', '选择目标组'), ...targets.map((id) => option(id, groupName(id))));
    target.value = targets.includes(previous) ? previous : '';
    $('swap-tools').disabled = !targets.length;
    target.disabled = !targets.length;
    $('swap-groups').disabled = !target.value;
    renderHistory(state);
  }

  function presetStatus(message, kind = '') {
    const status = $('preset-status');
    status.textContent = message;
    status.dataset.kind = kind;
  }
  function renderPresetControls(state = getState()) {
    $('preset-name').disabled = !state.layout;
    $('save-preset').disabled = !state.layout || !$('preset-name').value.trim();
    $('load-preset').disabled = !$('saved-presets').value;
    $('delete-preset').disabled = !$('saved-presets').value;
  }
  function refreshPresets(selected = $('saved-presets').value) {
    const select = $('saved-presets');
    let names;
    try {
      names = listPresets();
    } catch (error) {
      presetStatus(error.message, 'error');
      names = [];
    }
    select.replaceChildren(option('', '本机预设'), ...names.map((name) => option(name, name)));
    select.value = names.includes(selected) ? selected : '';
    select.disabled = !names.length;
    renderPresetControls();
  }

  function renderPolicyFields(state) {
    const id = $('policy-group').value;
    const enabled = hasOpenTabs(state.index.groups.get(id));
    const protectedGroup = enabled && !Object.hasOwn(state.priorities, id);
    $('policy-fields').disabled = !enabled;
    $('policy-protected').checked = protectedGroup;
    $('policy-priority').disabled = !enabled || protectedGroup;
    $('policy-priority').value = enabled && !protectedGroup ? state.priorities[id] : '';
    $('toggle-manual').textContent = state.manual.includes(id) ? '重新显示' : '主动隐藏';
    $('toggle-manual').disabled = !enabled || groupLocked(state, id);
    renderGroupTools(state, id, enabled);
  }
  function showGroupToolError(message = '') {
    const error = $('group-tools-error');
    error.textContent = message;
    error.hidden = !message;
  }
  function renderGroupTools(state, id, enabled) {
    showGroupToolError();
    const locked = groupLocked(state, id);
    const focused = document.activeElement;
    const overlay = overlayFor(state, id);
    const sizing = Object.hasOwn(state.sizing, id) ? state.sizing[id] : {};
    $('sizing-fields').disabled = !enabled || locked;
    for (const [key, input] of SIZING_FIELDS) $(input).value = sizing[key] ?? '';
    const toggle = $('toggle-lock');
    toggle.disabled = !enabled && !locked;
    toggle.textContent = locked ? '解锁组' : '锁定组';
    toggle.classList.toggle('is-locked', locked);
    toggle.setAttribute('aria-label', '组锁定');
    toggle.setAttribute('aria-pressed', String(locked));
    $('lock-help').textContent = !enabled && locked ? '该组没有开放标签，当前只可解锁。'
      : '锁定后可激活标签，但不能增删、关闭、移动、调整尺寸或主动隐藏。';
    $('float-group').disabled = !enabled || locked || overlay?.mode === 'float';
    $('rail-group').disabled = !enabled || locked || overlay?.mode === 'rail';
    $('restore-group').disabled = !enabled || locked || !overlay;
    if (focused?.disabled && $('group-tools').contains(focused)) {
      const next = !$('restore-group').disabled ? $('restore-group') : enabled ? $('policy-group') : $('group-tools').querySelector('summary');
      next.focus({ preventScroll: true });
    }
  }
  function renderPolicy(state) {
    const select = $('policy-group');
    const previous = select.value;
    const groups = [...state.index.groups.values()].filter((group) => hasOpenTabs(group) || groupLocked(state, group.id));
    const ids = groups.map(({ id }) => id);
    const options = groups.map((group) => {
      const { id } = group;
      const label = hasOpenTabs(group) ? visibilityLabel(state, id) : '无开放标签 · 已锁定';
      return option(id, label ? `${groupName(id)} · ${label}` : groupName(id));
    });
    const lockFocused = document.activeElement === $('toggle-lock');
    select.replaceChildren(...(ids.length ? options : [option('', '无可选标签组')]));
    select.disabled = !ids.length;
    const tabGroup = state.index.tabs.get(state.selected)?.group.id;
    select.value = ids.includes(previous) ? previous : ids.includes(tabGroup) ? tabGroup : ids[0] ?? '';
    renderPolicyFields(state);
    if (lockFocused && previous !== select.value && !select.disabled) select.focus({ preventScroll: true });

    const manuallyHidden = state.manual.map((id) => {
      const entry = element('li', 'chip chip-manual', groupName(id));
      entry.dataset.groupId = id;
      return entry;
    });
    $('manual-groups').replaceChildren(...(manuallyHidden.length ? manuallyHidden : [element('li', 'dim', '无')]));

    const restoration = state.layout.restoration;
    const folded = state.hidden.map((id) => {
      const row = element('li', 'fold-entry');
      row.dataset.groupId = id;
      const priority = Object.hasOwn(state.priorities, id) ? state.priorities[id] : '未配置';
      const threshold = Object.hasOwn(restoration, id) ? restoration[id] : null;
      const gap = threshold
        ? `宽差 ${Math.max(0, threshold.width - state.width)} px · 高差 ${Math.max(0, threshold.height - state.height)} px`
        : '宽高缺口不可计算';
      const rule = threshold
        ? `单独恢复：视口至少 ${threshold.width} × ${threshold.height} px${threshold.width > VIEWPORT_MAX || threshold.height > VIEWPORT_MAX ? '（超出视口范围）' : ''}`
        : '恢复条件超出范围';
      row.append(element('strong', '', groupName(id)), element('p', 'fold-reason', `优先级 ${priority} · ${gap}`),
        element('p', 'fold-restoration', rule));
      return row;
    });
    $('fold-reasons').replaceChildren(...(folded.length ? folded : [element('li', 'dim', '无')]));
    $('restoration-help').hidden = !folded.length;
  }

  function renderMinimum(state) {
    const entry = state.index.tabs.get(state.selected);
    $('minimum-fields').disabled = !entry;
    for (const node of $('minimum-fields').querySelectorAll('input, button')) node.disabled = !!entry && groupLocked(state, entry.group.id);
    $('minimum-width').value = entry?.item.width ?? '';
    $('minimum-height').value = entry?.item.height ?? '';
    if (entry) choice.value = entry.item.id;
  }

  function render(state) {
    $('viewport-width').value = state.width;
    $('viewport-height').value = state.height;
    for (const control of $('presets').querySelectorAll('button')) {
      control.setAttribute('aria-pressed', String(control.dataset.preset === state.preset));
    }
    $('export-button').disabled = false;
    const layout = state.layout;
    const fmt = (size) => `${size.width} × ${size.height}`;
    $('required').textContent = fmt(layout.required);
    $('minimum').textContent = fmt(layout.minimum);
    $('layout-state').textContent = state.hidden.length ? '自适应' : state.manual.length ? '主动隐藏' : '已求解';
    $('layout-state').dataset.kind = state.hidden.length || state.manual.length ? 'warn' : 'ok';
    const protectedIds = [...state.index.groups.values()].filter((group) => hasOpenTabs(group)
      && !Object.hasOwn(state.priorities, group.id)).map(({ id }) => id);
    $('protected-groups').replaceChildren(...(protectedIds.length
      ? protectedIds.map((id) => element('span', 'chip chip-protected', groupName(id))) : ['无']));

    const closed = [];
    const options = [];
    for (const { item, group } of state.index.tabs.values()) {
      const label = item.closed ? '已关闭' : visibilityLabel(state, group.id);
      const suffix = label ? ` · ${label}` : '';
      const identity = tabIdentity(state, item.id);
      const option = element('option', '', `${identity} / ${groupName(group.id)}${suffix}`);
      option.value = item.id;
      options.push(option);
      if (item.closed) {
        const name = tabDisplayName(state, item.id);
        const reopen = button('', `＋ ${name}`, `重开 ${name}`);
        reopen.addEventListener('click', () => {
          if (!apply({ type: 'reopen', id: item.id }).error) {
            focusTab(item.id, { preventScroll: true });
          }
        });
        closed.push(reopen);
      }
    }
    choice.replaceChildren(...options);
    $('closed-tabs').replaceChildren(...closed);
    $('closed-tray').hidden = !closed.length;
    renderMinimum(state);
    renderLayoutTools(state);
    renderPresetControls(state);
    renderPolicy(state);
  }

  // Bind once. Rendered buttons in the closed tray belong to their freshly rendered nodes.
  for (const [id, offset] of [['tab-left', -1], ['tab-right', 1]]) {
    $(id).addEventListener('click', () => apply({ type: 'reorder', offset }));
  }
  $('swap-target').addEventListener('change', () => {
    $('swap-groups').disabled = !eligibleSwapTargets(getState()).includes($('swap-target').value);
  });
  $('swap-groups').addEventListener('click', () => apply({ type: 'swap', target: $('swap-target').value }));
  for (const [id, type] of [['toggle-maximize', 'maximize'], ['undo', 'undo'], ['redo', 'redo']]) {
    $(id).addEventListener('click', () => apply({ type }));
  }

  $('preset-name').addEventListener('input', () => renderPresetControls());
  $('saved-presets').addEventListener('change', () => renderPresetControls());
  $('save-preset-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const state = getState();
    const name = $('preset-name').value.trim();
    if (!name || !state.layout) return;
    try {
      if (listPresets().includes(name) && !window.confirm(`覆盖本机预设「${name}」？`)) return;
      savePreset(name, presetData(state));
      $('preset-name').value = name;
      presetStatus(`已保存「${name}」`);
      refreshPresets(name);
    } catch (error) {
      presetStatus(error.message, 'error');
    }
  });
  $('load-preset').addEventListener('click', () => {
    const name = $('saved-presets').value;
    if (!name) return;
    try {
      const saved = loadPreset(name);
      const { error } = dispatch({ type: 'load', saved });
      if (error) throw new Error(error);
      presetStatus(`已加载「${name}」`);
    } catch (error) {
      presetStatus(error.message, 'error');
    }
  });
  $('delete-preset').addEventListener('click', () => {
    const name = $('saved-presets').value;
    if (!name || !window.confirm(`删除本机预设「${name}」？`)) return;
    try {
      deletePreset(name);
      presetStatus(`已删除「${name}」`);
      refreshPresets('');
    } catch (error) {
      presetStatus(error.message, 'error');
    }
  });
  window.addEventListener('storage', () => refreshPresets());

  $('policy-group').addEventListener('change', () => renderPolicyFields(getState()));
  $('policy-protected').addEventListener('change', () => {
    const input = $('policy-priority');
    input.disabled = $('policy-protected').checked;
    if (!input.disabled && input.value === '') input.value = 0;
  });
  $('policy-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const id = $('policy-group').value;
    const value = $('policy-protected').checked ? null : $('policy-priority').valueAsNumber;
    if (apply({ type: 'priority', id, value }).error) renderPolicyFields(getState());
  });
  $('toggle-manual').addEventListener('click', () => apply({ type: 'manual', id: $('policy-group').value }));

  function applySizing(rule) {
    if (apply({ type: 'sizing', id: $('policy-group').value, rule }, '无法应用组尺寸，请检查规则或放大视口。').error) {
      renderPolicyFields(getState());
      showGroupToolError($('status').textContent);
    }
  }
  $('sizing-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const sizing = {};
    for (const [key, id] of SIZING_FIELDS) {
      const field = $(id);
      if (!field.value) continue;
      if (!int(field.valueAsNumber, 1, I32_MAX)) return;
      sizing[key] = field.valueAsNumber;
    }
    applySizing(sizing);
  });
  $('clear-sizing').addEventListener('click', () => applySizing({}));
  $('toggle-lock').addEventListener('click', () => apply({ type: 'lock', id: $('policy-group').value }));
  for (const [control, mode] of [['float-group', 'float'], ['rail-group', 'rail'], ['restore-group', null]]) {
    $(control).addEventListener('click', () => changeOverlay(mode === null
      ? { type: 'overlay', id: $('policy-group').value, rect: null }
      : { type: 'overlayMode', id: $('policy-group').value, mode }));
  }

  function setViewport(width, height) {
    if (!apply({ type: 'viewport', width, height }).error) return;
    const state = getState();
    $('viewport-width').value = state.width;
    $('viewport-height').value = state.height;
  }
  for (const id of ['viewport-width', 'viewport-height']) {
    $(id).addEventListener('change', () => setViewport($('viewport-width').valueAsNumber, $('viewport-height').valueAsNumber));
  }
  $('compact').addEventListener('click', () => setViewport(COMPACT.width, COMPACT.height));
  $('expand').addEventListener('click', () => setViewport(NORMAL.width, NORMAL.height));
  $('presets').addEventListener('click', (event) => {
    const name = event.target.closest('button')?.dataset.preset;
    if (name) apply({ type: 'builtin', name });
  });
  $('reset-button').addEventListener('click', () => apply({ type: 'reset' }));
  choice.addEventListener('change', () => dispatch({ type: 'select', id: choice.value }));
  $('minimum-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const width = $('minimum-width').valueAsNumber;
    const height = $('minimum-height').valueAsNumber;
    if (!int(width, 0, I32_MAX) || !int(height, 0, I32_MAX)) return;
    if (apply({ type: 'minimum', width, height }).error) renderMinimum(getState());
  });

  return { render, renderMinimum, renderLayoutTools, refreshPresets, showGroupToolError };
}
