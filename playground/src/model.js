import { FOLD_POLICIES } from './fixtures.js';
import { metadataFor, parseMetadata, sameJSON, tabMeta } from './metadata.js';

const I32_MAX = 2147483647;
const I32_MIN = -2147483648;
const VIEWPORT_MAX = 2400;
const SIZING_FIELDS = Object.entries({
  maxWidth: 'max-width', maxHeight: 'max-height', preferredWidth: 'preferred-width',
  preferredHeight: 'preferred-height', fixedWidth: 'fixed-width', fixedHeight: 'fixed-height',
});
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const int = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const idValue = (value) => typeof value === 'string' && value.length > 0;
const hasOpenTabs = (group) => group?.tabs.some((item) => !item.closed) === true;
const recordSize = (value) => object(value) && int(value.width, 0, I32_MAX) && int(value.height, 0, I32_MAX);
const rectValue = (value) => recordSize(value) && int(value.x, 0, I32_MAX) && int(value.y, 0, I32_MAX);

// Only validate wire shape and UI limits here; layout and semantic validation belong to the engine.
function indexWorkspace(workspace) {
  if (!object(workspace) || workspace.schema !== 1 || !Object.hasOwn(workspace, 'root')) {
    throw new Error('需要 schema: 1 和 root。');
  }
  const groups = new Map(), splits = new Map(), tabs = new Map(), parents = new Map();
  function visit(node, depth, parent = null) {
    if (depth > 64) throw new Error('工作区树过深（上限 64 层）。');
    if (!object(node) || !idValue(node.id)) throw new Error('节点缺少有效 ID。');
    if (groups.has(node.id) || splits.has(node.id) || tabs.has(node.id)) throw new Error(`节点 ID 重复：${node.id}`);
    if (parent !== null) parents.set(node.id, parent);
    if (node.type === 'group' && Array.isArray(node.tabs) && (node.active === null || idValue(node.active))) {
      groups.set(node.id, node);
      for (const item of node.tabs) {
        if (!recordSize(item) || !idValue(item.id) || typeof item.closed !== 'boolean') throw new Error('标签格式无效。');
        if (tabs.has(item.id) || groups.has(item.id) || splits.has(item.id)) throw new Error(`标签 ID 重复：${item.id}`);
        tabs.set(item.id, { item, group: node });
      }
    } else if (node.type === 'split' && ['horizontal', 'vertical'].includes(node.axis) && int(node.ratio, 0, 10000)) {
      splits.set(node.id, node);
      visit(node.first, depth + 1, node.id);
      visit(node.second, depth + 1, node.id);
    } else {
      throw new Error(`节点格式无效：${node.id}`);
    }
  }
  if (workspace.root !== null) visit(workspace.root, 1);
  return { groups, splits, tabs, parents };
}
// Keep policies for existing groups even when all their tabs are temporarily closed.
function retainPolicy(groups, { priorities, manual, sizing, locked, overlays }) {
  const matched = (record) => Object.fromEntries(Object.entries(record).filter(([id]) => groups.has(id)));
  const keptOverlays = matched(overlays);
  return {
    priorities: matched(priorities), sizing: matched(sizing), overlays: keptOverlays,
    manual: [...new Set(manual.filter((id) => groups.has(id) && !Object.hasOwn(keptOverlays, id)))],
    locked: [...new Set(locked.filter((id) => groups.has(id)))],
  };
}
const groupLocked = (state, id) => state.locked.includes(id);
const tabLocked = (state, id) => groupLocked(state, state.index.tabs.get(id)?.group.id);
const overlayFor = (state, id) => Object.hasOwn(state.overlays, id) ? state.overlays[id] : null;
function ancestorLocks(index, locked) {
  const splits = new Set();
  for (const id of locked) {
    for (let parent = index.parents.get(id); parent !== undefined && !splits.has(parent); parent = index.parents.get(parent)) {
      splits.add(parent);
    }
  }
  return splits;
}
// Only keep the inputs necessary to solve again; derived rectangles and DOM are not history.
function snapshot({ workspace, width, height, hidden, preset, policyPreset, priorities, manual, sizing, locked, overlays, metadata, selected, dividerLocks = [] }) {
  return { workspace, width, height, hidden, preset, policyPreset, priorities, manual, sizing, locked, overlays, metadata, selected, dividerLocks };
}
function changed(before, after) {
  const { selected: _beforeSelection, ...left } = before;
  const { selected: _afterSelection, ...right } = after;
  return !sameJSON(left, right);
}
function visibleGroup(layout, id) {
  const rect = layout && Object.hasOwn(layout.groups, id) ? layout.groups[id] : null;
  return rect?.width > 0 && rect.height > 0;
}
function workspaceCandidate(workspace, width, height, policyPreset, policy = {}) {
  if (!Object.hasOwn(FOLD_POLICIES, policyPreset) || !int(width, 1, VIEWPORT_MAX) || !int(height, 1, VIEWPORT_MAX)) {
    throw new Error('预设工作区的尺寸或折叠策略无效。');
  }
  // Legacy presets omit the fields; an explicit empty map means every group is protected.
  const { priorities = FOLD_POLICIES[policyPreset], manual = [], sizing = {}, locked = [], overlays = {} } = policy;
  const { groups, tabs, splits } = indexWorkspace(workspace);
  const locks = policy.dividerLocks ?? [];
  if (!Array.isArray(locks) || !locks.every(idValue)) throw new Error('分隔条锁定列表无效。');
  const dividerLocks = [...new Set(locks.filter(id => splits.has(id)))];
  const retained = retainPolicy(groups, { priorities, manual, sizing, locked, overlays });
  const metadata = metadataFor(tabs, Object.hasOwn(policy, 'metadata') ? parseMetadata(policy.metadata) : {});
  return { workspace, width, height, policyPreset, ...retained, metadata, dividerLocks, hidden: [], preset: null };
}
function selectedVisibleTab(state, id = state.selected) {
  const entry = state.index.tabs.get(id);
  if (!entry || entry.item.closed || !visibleGroup(state.layout, entry.group.id)) return null;
  if (state.maximizedGroup !== null && state.maximizedGroup !== entry.group.id) return null;
  return entry;
}
// Match the tab strip's stable pinned-first partition without mutating the source tree.
function displayedOpenTabs(state, group) {
  const pinned = [], unpinned = [];
  for (const item of group.tabs) {
    if (item.closed) continue;
    (tabMeta(state, item.id).pinned ? pinned : unpinned).push(item);
  }
  return pinned.concat(unpinned);
}
function moveTab(state, offset, id = state.selected) {
  if (offset !== -1 && offset !== 1) return null;
  const entry = selectedVisibleTab(state, id);
  if (!entry || groupLocked(state, entry.group.id)) return null;
  const { movable, pinned } = tabMeta(state, entry.item.id);
  if (!movable) return null;
  const open = entry.group.tabs.filter((item) => !item.closed);
  // The bridge wants the final index among all source-tree open slots.
  for (let index = open.indexOf(entry.item) + offset; index >= 0 && index < open.length; index += offset) {
    if (tabMeta(state, open[index].id).pinned === pinned) return { type: 'reorder', id: entry.item.id, index };
  }
  return null;
}
function swapTargets(state) {
  const entry = selectedVisibleTab(state);
  return entry && !groupLocked(state, entry.group.id) && state.maximizedGroup === null
    ? [...state.index.groups.keys()].filter((id) => id !== entry.group.id && !groupLocked(state, id) && visibleGroup(state.layout, id))
    : [];
}
function validOverlay(value) {
  return object(value) && (value.mode === 'rail' || value.mode === 'float') &&
    int(value.x, 0, I32_MAX) && int(value.y, 0, I32_MAX) &&
    int(value.width, 1, I32_MAX) && int(value.height, 1, I32_MAX);
}
function visibilityLabel(state, id) {
  const mode = overlayFor(state, id)?.mode;
  if (mode === 'float') return '浮动';
  if (mode === 'rail') return '侧栏';
  return state.manual.includes(id) ? '主动隐藏' : state.hidden.includes(id) ? '自动折叠' : '';
}

// Named presets intentionally exclude history, transient mode, selection and hysteresis.
function presetData({ workspace, width, height, policyPreset, priorities, manual, sizing, locked, overlays, metadata, dividerLocks = [] }) {
  return { workspace, width, height, preset: policyPreset, priorities, manual, sizing, locked, overlays,
    ...(dividerLocks.length ? { dividerLocks } : {}),
    ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
  };
}

export {
  I32_MAX, I32_MIN, VIEWPORT_MAX, SIZING_FIELDS, object, int, idValue, hasOpenTabs, recordSize, rectValue,
  indexWorkspace, retainPolicy, groupLocked, tabLocked, overlayFor, ancestorLocks, snapshot, changed, visibleGroup,
  workspaceCandidate, selectedVisibleTab, displayedOpenTabs, moveTab, swapTargets, validOverlay, visibilityLabel, presetData,
};
