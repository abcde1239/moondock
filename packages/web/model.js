const I32_MAX = 2147483647;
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
export { object, int, idValue, hasOpenTabs, recordSize, rectValue, indexWorkspace };

export const overlayFor = (state, id) => Object.hasOwn(state.overlays, id) ? state.overlays[id] : null;

export function visibleGroup(layout, id) {
  const rect = layout && Object.hasOwn(layout.groups, id) ? layout.groups[id] : null;
  return rect?.width > 0 && rect.height > 0;
}

export function validOverlay(value) {
  return object(value) && (value.mode === 'rail' || value.mode === 'float') &&
    int(value.x, 0, I32_MAX) && int(value.y, 0, I32_MAX) &&
    int(value.width, 1, I32_MAX) && int(value.height, 1, I32_MAX);
}

// Replay an engine-approved ratio replacement without cloning sibling subtrees.
export function withRatio(workspace, index, id, ratio) {
  const split = index.splits.get(id);
  if (!split || !int(ratio, 0, 10000)) throw new Error('Invalid ratio patch');
  if (split.ratio === ratio) return workspace;
  let node = { ...split, ratio };
  while (index.parents.has(node.id)) {
    const parent = index.splits.get(index.parents.get(node.id));
    node = { ...parent, [parent.first.id === node.id ? 'first' : 'second']: node };
  }
  return { ...workspace, root: node };
}
