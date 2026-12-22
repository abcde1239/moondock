import { $, element, option } from './dom.js';
import { axisName, groupName } from './fixtures.js';
import { DOCK_ZONES, sameJSON, tabMeta } from './metadata.js';
import { tabIdentity } from './tab-labels.js';
import { groupLocked, hasOpenTabs, int, visibilityLabel } from './model.js';

const RATIO_MAX = 10000;
const ZONES = new Set(['left', 'right', 'top', 'bottom']);
const FLAGS = ['dirty', 'pinned', 'closable', 'movable', 'splittable', 'groupMovable', 'acceptsDrop'];
const groupSelects = ['move-target', 'split-target', 'merge-source', 'merge-target'];
const eventNames = new Map(Object.entries({
  added: '新增', removed: '移除', moved: '移动', closed: '关闭', reopened: '重开',
  activated: '激活', selection: '选择', metadata: '属性变更', resized: '尺寸调整', layout: '布局变更',
}));
const actionNames = new Map(Object.entries({
  toggleDividerLock: '分隔条锁定', equalizeSubtree: '均分子树', dockTo: '指定位置停靠', move: '直接移动', splitTab: '拆出标签', splitGroup: '新建组', merge: '合并组', ratio: '设置比例', equalize: '全局均分',
  metadata: '编辑属性', undo: '撤销', redo: '重做', add: '新增标签', remove: '移除标签', select: '选择标签',
  close: '关闭标签', reopen: '重开标签', activate: '激活标签', drag: '拖动分隔条', dock: '拖动停靠',
  load: '加载预设', builtin: '内置预设', reset: '重置', import: '导入', viewport: '视口',
}));

function enabled(id, blocked = '') {
  const control = $(id);
  control.disabled = Boolean(blocked);
  control.title = blocked;
}
function feedback(id, message = '', kind = '') {
  const output = $(id);
  output.textContent = message;
  output.dataset.kind = kind;
}
function fillSelect(select, options, fallback, emptyLabel) {
  const previous = select.value;
  const ids = options.map(([id]) => id);
  select.replaceChildren(...(options.length ? options.map(([id, name]) => option(id, name)) : [option('', emptyLabel)]));
  select.value = ids.includes(previous) ? previous : ids.includes(fallback) ? fallback : ids[0] ?? '';
  select.disabled = !options.length;
}
function groupLabel(state, group) {
  const name = groupName(group.id);
  const tags = [groupLocked(state, group.id) && '已锁定', !hasOpenTabs(group) && '无开放标签', visibilityLabel(state, group.id)];
  return [name === group.id ? name : `${name}（${group.id}）`, ...tags.filter(Boolean)].join(' · ');
}
function freshNodeIds(index, tabId) {
  const used = new Set([...index.tabs.keys(), ...index.groups.keys(), ...index.splits.keys(), tabId]);
  function take(prefix) {
    let number = 1;
    while (used.has(`${prefix}-${number}`)) number++;
    const id = `${prefix}-${number}`;
    used.add(id);
    return id;
  }
  return { splitId: take('split'), groupId: take('group') };
}

export function createWorkspaceTools({ getState, previewRequest, apply, setStatus, revealTab }) {
  const toolStatus = 'workspace-tools-status';
  const metaStatus = 'metadata-status';
  let formBaseline;

  function sourceIssue(state, entry, flag) {
    if (!entry || entry.item.closed) return '请先选择一个开放标签。';
    if (groupLocked(state, entry.group.id)) return '所选标签所在组已锁定。';
    const meta = tabMeta(state, entry.item.id);
    if (!meta.movable) return '所选标签不可移动。';
    return flag === 'split' && !meta.splittable ? '所选标签不可拆出。' : '';
  }
  function targetIssue(state, id) {
    if (!state.index.groups.has(id)) return '请选择目标组。';
    return groupLocked(state, id) ? '目标组已锁定。' : '';
  }
  function available(state) {
    const entry = state.index.tabs.get(state.selected);
    const moveTarget = $('move-target').value;
    const splitTarget = $('split-target').value;
    const mergeSource = $('merge-source').value;
    const mergeTarget = $('merge-target').value;
    const split = state.index.splits.get($('ratio-split').value);
    const moveGroup = state.index.groups.get(moveTarget);
    const maxIndex = moveGroup ? Math.max(0, moveGroup.tabs.filter((item) => !item.closed).length - Number(entry?.group === moveGroup)) : 0;
    const moveIssue = sourceIssue(state, entry, 'move') || targetIssue(state, moveTarget);
    const splitTargetGroup = state.index.groups.get(splitTarget);
    const splitIssue = targetIssue(state, splitTarget) || (splitTargetGroup?.tabs
      .some(({ id }) => !tabMeta(state, id).splittable) ? '目标组包含不可拆出的标签。' : '');
    const splitSourceIssue = sourceIssue(state, entry, 'split') ||
      (!hasOpenTabs(splitTargetGroup) ? '拆出标签需要有开放标签的目标组。' : '') ||
      (entry.group.id === splitTarget && entry.group.tabs.filter((item) => !item.closed).length === 1
        ? '原组仅剩一个开放标签，请使用另外的目标组。' : '');
    const mergeGroup = state.index.groups.get(mergeSource);
    const mergeIssue = !mergeGroup || mergeSource === mergeTarget ? '请选择不同的来源组和目标组。'
      : groupLocked(state, mergeSource) ? '来源组已锁定。' : targetIssue(state, mergeTarget) ||
        (mergeGroup.tabs.some(({ id }) => !tabMeta(state, id).movable) ? '来源组包含不可移动的标签。' : '');
    const ratioIssue = !split ? '请选择分隔条。' : state.lockedSplits.has(split.id) ? '该分隔条或其下方分组已锁定。' : '';
    const equalizeIssue = !state.index.splits.size ? '当前没有分隔条。'
      : state.locked.length || state.dividerLocks.length ? '请先解除组或分隔条锁定。' : '';
    return { entry, maxIndex, moveIssue, splitIssue, splitSourceIssue, mergeIssue, ratioIssue, equalizeIssue, split };
  }
  function renderButtons(state) {
    $('edge-result').textContent = '';
    const info = available(state);
    enabled('move-index', info.moveIssue);
    $('move-index').max = String(info.maxIndex);
    $('move-help').textContent = info.moveIssue || `仅计算开放标签；可用位置 0–${info.maxIndex}。`;
    enabled('move-tab', info.moveIssue);
    enabled('split-zone', info.splitIssue);
    enabled('split-ratio', info.splitIssue);
    enabled('split-tab', info.splitIssue || info.splitSourceIssue);
    enabled('split-group-tab-id', info.splitIssue);
    enabled('split-group', info.splitIssue || (!$('split-group-tab-id').value.trim() ? '请填写新标签 ID。' : ''));
    enabled('merge-groups', info.mergeIssue);
    enabled('ratio-value', info.ratioIssue);
    enabled('apply-ratio', info.ratioIssue);
    enabled('lock-divider', info.split ? '' : '请选择分隔条。');
    $('lock-divider').textContent = state.dividerLocks.includes(info.split?.id) ? '解锁分隔条' : '锁定分隔条';
    enabled('equalize-subtree', info.ratioIssue);
    enabled('equalize', info.equalizeIssue);
    const { entry } = info;
    $('workspace-tool-selection').textContent = entry
      ? `所选标签：${tabIdentity(state, entry.item.id)} · 原组：${groupLabel(state, entry.group)}${entry.item.closed ? ' · 已关闭' : ''}`
      : '先在「标签最小尺寸」选择要移动或拆出的标签。';
  }

  function render(state) {
    const source = state.index.tabs.get(state.selected)?.group.id;
    const groups = [...state.index.groups.values()].map((group) => [group.id, groupLabel(state, group)]);
    fillSelect($('move-target'), groups, groups.find(([id]) => id !== source && !groupLocked(state, id))?.[0], '无目标组');
    fillSelect($('split-target'), groups, source, '无目标组');
    fillSelect($('merge-source'), groups, source, '无来源组');
    const targets = groups.filter(([id]) => id !== $('merge-source').value);
    fillSelect($('merge-target'), targets, targets.find(([id]) => !groupLocked(state, id))?.[0], '无其他组');
    const splits = [...state.index.splits.values()].map(({ id, axis }) => [id,
      `${axisName(axis)} · ${id}${state.lockedSplits.has(id) ? ' · 已锁定' : ''}`]);
    fillSelect($('dock-anchor'), [['', '整个工作区'], ...groups, ...splits], '', '整个工作区');
    fillSelect($('ratio-split'), splits, null, '无分隔条');
    renderRatio(state);
    renderButtons(state);
    renderMetadata(state);
    feedback(toolStatus);
  }
  function renderRatio(state) {
    $('ratio-value').value = state.index.splits.get($('ratio-split').value)?.ratio ?? '';
  }
  function renderSelection(state) {
    renderButtons(state);
    renderMetadata(state);
  }
  function renderMetadata(state, force = false) {
    const id = state.selected;
    const entry = state.index.tabs.get(id);
    const meta = entry ? tabMeta(state, id) : null;
    const locked = entry && groupLocked(state, entry.group.id);
    $('metadata-fields').disabled = !entry || Boolean(locked);
    $('metadata-selection').textContent = entry
      ? `${tabIdentity(state, id)}${entry.item.closed ? ' · 已关闭' : ''}${locked ? ' · 所在组已锁定' : ''}` : '先在上方选择标签。';
    if (!force && formBaseline?.id === id && sameJSON(formBaseline.meta, meta)) return;
    formBaseline = { id, meta };
    $('meta-title').value = meta?.title ?? '';
    $('meta-icon').value = meta?.icon ?? '';
    $('meta-data').value = meta ? JSON.stringify(meta.data, null, 2) : '';
    $('blocked-targets').value = meta?.blockedTargets.join('\n') ?? '';
    for (const zone of DOCK_ZONES) $(`zone-${zone}`).checked = meta?.zones.includes(zone) ?? false;
    for (const key of FLAGS) $(`meta-${key}`).checked = meta?.[key] ?? false;
    feedback(metaStatus);
  }

  function localError(message, status = toolStatus) {
    setStatus(message, 'error');
    feedback(status, message, 'error');
  }
  function submit(command, title, success, status = toolStatus) {
    const { error } = apply(command, `无法${title}`);
    if (error) {
      feedback(status, `无法${title} · ${error}`, 'error');
      return false;
    }
    feedback(status, success, 'ok');
    return true;
  }
  function onSubmit(id, run) {
    $(id).addEventListener('submit', (event) => {
      event.preventDefault();
      run(getState(), event);
    });
  }
  for (const id of groupSelects) $(id).addEventListener('change', () => {
    const state = getState();
    if (id === 'merge-source') {
      const targets = [...state.index.groups.values()].filter((group) => group.id !== $(id).value);
      fillSelect($('merge-target'), targets.map((group) => [group.id, groupLabel(state, group)]),
        targets.find((group) => !groupLocked(state, group.id))?.id, '无其他组');
    }
    if (id === 'move-target') $('move-index').value = '0';
    renderButtons(state);
    feedback(toolStatus);
  });
  $('ratio-split').addEventListener('change', () => { renderRatio(getState()); renderButtons(getState()); feedback(toolStatus); });
  $('split-group-tab-id').addEventListener('input', () => { renderButtons(getState()); feedback(toolStatus); });

  onSubmit('move-tab-form', (state) => {
    const { entry, moveIssue, maxIndex } = available(state);
    const index = $('move-index').valueAsNumber;
    if (moveIssue) return localError(moveIssue);
    if (!int(index, 0, maxIndex)) return localError(`开放位置必须是 0–${maxIndex} 的整数。`);
    const id = entry.item.id, target = $('move-target').value;
    if (submit({ type: 'move', id, target, index }, '移动标签', `已将所选标签移动到「${groupName(target)}」的开放位置 ${index}。`)) revealTab(id);
  });
  onSubmit('split-form', (state, event) => {
    // Enter in the new-ID field must not trigger “拆出所选标签”.
    const newGroup = event.submitter?.id === 'split-group';
    const { entry, splitIssue, splitSourceIssue } = available(state);
    const issue = splitIssue || (!newGroup && splitSourceIssue);
    if (issue) return localError(issue);
    const target = $('split-target').value, zone = $('split-zone').value, ratio = $('split-ratio').valueAsNumber;
    if (!ZONES.has(zone) || !int(ratio, 0, RATIO_MAX)) return localError('请选择方向，并输入 0–10000 的整数比例。');
    const id = newGroup ? $('split-group-tab-id').value.trim() : entry.item.id;
    if (!id) return localError('请输入新标签 ID。');
    const { tabs, groups, splits } = state.index;
    if (newGroup && (tabs.has(id) || groups.has(id) || splits.has(id))) return localError(`ID 已存在：${id}`);
    const ids = freshNodeIds(state.index, id);
    const command = newGroup ? { type: 'splitGroup', target, zone, ...ids, id, width: 120, height: 80, ratio }
      : { type: 'splitTab', id, target, zone, ...ids, ratio };
    if (!submit(command, newGroup ? '新建分组' : '拆出标签', `已创建分组「${ids.groupId}」。`)) return;
    if (newGroup) {
      $('split-group-tab-id').value = '';
      renderButtons(getState());
    }
    revealTab(id);
  });
  $('split-group-tab-id').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!$('split-group').disabled) $('split-form').requestSubmit($('split-group'));
  });
  $('dock-to-form').addEventListener('input', () => { $('edge-result').textContent = ''; });
  onSubmit('dock-to-form', (state, event) => {
    const entry = state.index.tabs.get(state.selected);
    const sourceKind = $('dock-source-kind').value;
    const target = $('dock-anchor').value;
    const output = $('edge-result');
    if (!entry || (sourceKind === 'tab' && entry.item.closed)) {
      output.textContent = '请先选择要停靠的开放标签或分组。';
      return;
    }
    const command = { sourceKind, id: sourceKind === 'group' ? entry.group.id : state.selected,
      placement: target ? 'node' : 'root', target, zone: $('dock-edge').value, ratio: $('dock-ratio').valueAsNumber };
    if (event.submitter?.id !== 'commit-edge') {
      const { preview, error } = previewRequest({ ...command, type: 'previewTo' });
      output.textContent = error || `位置 (${preview.x}, ${preview.y}) · ${preview.width} × ${preview.height} px`;
      return;
    }
    if (submit({ ...command, type: 'dockTo' }, '停靠', '已停靠到指定边缘。')) revealTab(getState().selected);
  });
  onSubmit('merge-form', (state) => {
    const { mergeIssue } = available(state);
    if (mergeIssue) return localError(mergeIssue);
    const source = $('merge-source').value, target = $('merge-target').value;
    submit({ type: 'merge', source, target }, '合并分组', `已将「${groupName(source)}」合并到「${groupName(target)}」。`);
  });
  onSubmit('ratio-form', (state) => {
    const { ratioIssue, split } = available(state);
    if (ratioIssue) return localError(ratioIssue);
    const ratio = $('ratio-value').valueAsNumber;
    if (!int(ratio, 0, RATIO_MAX)) return localError('比例必须是 0–10000 的整数。');
    submit({ type: 'ratio', id: split.id, ratio }, '设置比例', `已将首侧比例设为 ${ratio} 基点。`);
  });
  $('lock-divider').addEventListener('click', () => {
    const id = $('ratio-split').value;
    submit({ type: 'toggleDividerLock', id }, '更新锁定', '已更新分隔条锁定。');
  });
  $('equalize-subtree').addEventListener('click', () => {
    submit({ type: 'equalizeSubtree', id: $('ratio-split').value }, '均分子树', '已均分所选分隔条及其下方的布局。');
  });
  $('equalize').addEventListener('click', () => {
    const { equalizeIssue } = available(getState());
    if (equalizeIssue) return localError(equalizeIssue);
    submit({ type: 'equalize' }, '均分布局', '已将全部分隔比例设为 5000 基点。');
  });
  onSubmit('metadata-form', (state) => {
    const id = state.selected;
    const entry = state.index.tabs.get(id);
    if (!entry || groupLocked(state, entry.group.id)) return;
    let data;
    try { data = JSON.parse($('meta-data').value.trim() || 'null'); }
    catch { return localError('数据必须是有效 JSON，例如 null、{"key": 1} 或 [1, 2]。', metaStatus); }
    const values = { title: $('meta-title').value, icon: $('meta-icon').value, data };
    values.zones = DOCK_ZONES.filter(zone => $(`zone-${zone}`).checked);
    values.blockedTargets = $('blocked-targets').value.split('\n').filter(Boolean);
    for (const key of FLAGS) values[key] = $(`meta-${key}`).checked;
    const before = tabMeta(state, id);
    const patch = Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameJSON(before[key], value)));
    if (!Object.keys(patch).length) return feedback(metaStatus, '属性未变化。');
    submit({ type: 'metadata', id, patch }, '更新标签属性', '已更新标签属性。', metaStatus);
  });
  return { render, renderSelection };
}

export function createEventLog(subscribe) {
  const list = $('workspace-event-list'), count = $('workspace-event-count');
  const entries = [];
  const limit = 12;
  let scheduled = false;
  subscribe((event) => {
    entries.unshift(event);
    if (entries.length > limit) entries.pop();
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      count.textContent = `（${entries.length}）`;
      list.replaceChildren(...entries.map(({ type, action, id, source, target }) => {
        const name = eventNames.get(type) ?? type;
        const context = source && target ? ` · ${source} → ${target}` : '';
        const what = actionNames.get(action) ?? action;
        const row = element('li', '', `${name}${id != null ? ` · ${id}` : ''}${context}${what ? `（${what}）` : ''}`);
        row.dataset.eventType = type;
        if (action !== undefined) row.dataset.action = action;
        return row;
      }));
    });
  });
}
