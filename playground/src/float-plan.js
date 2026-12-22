import { tabMeta } from './metadata.js';
import { fit, splitFloat } from './float-geometry.js';
import { overlayFor, visibleGroup, validOverlay } from './model.js';

function nextGroup({ groups, tabs, splits }) {
  for (let n = 1; ; n++) {
    const id = `float-group-${n}`;
    if (!groups.has(id) && !tabs.has(id) && !splits.has(id)) return id;
  }
}

// Preview and commit use the same candidate. No writes to the live tree or overlays.
export function floatPlan(state, command) {
  const { id, sourceKind, placement, target, zone } = command;
  const tab = sourceKind === 'tab' ? state.index.tabs.get(id) : null;
  const source = tab?.group ?? (sourceKind === 'group' && state.index.groups.get(id));
  if (!source?.active || tab?.item.closed || (!visibleGroup(state.layout, source.id) &&
    overlayFor(state, source.id)?.mode !== 'float')) throw new Error('拖动来源不可见。');
  const overlays = new Map(Object.entries(state.overlays));
  const action = { type: 'floatEdit', sourceKind, id, placement, target, zone, index: command.index };
  let preview;
  if (placement === 'detach') {
    if (!validOverlay(command.rect) || command.rect.mode !== 'float') throw new Error('浮窗尺寸无效。');
    preview = fit(command.rect, state);
    action.target = source.id;
    // A detached tab needs a backing split for later restoration. Prefer the
    // right side, but never reject an otherwise permitted left/top/bottom split.
    if (tab) action.zone = ['right', 'left', 'bottom', 'top'].find(z => tabMeta(state, id).zones.includes(z));
    if (tab && source.tabs.filter(item => !item.closed).length === 1) {
      action.sourceKind = 'group';
      action.id = source.id;
    } else if (tab && !action.zone) throw new Error('该标签没有允许拆出的方向。');
  } else {
    const dest = overlayFor(state, target);
    if (dest?.mode !== 'float' || !state.index.groups.get(target)?.active) throw new Error('目标浮窗不可见。');
    preview = fit(dest, state);
    if (placement === 'floatEdge') {
      const pair = splitFloat(preview, zone);
      if (!pair) throw new Error('浮窗太小，请先放大再拆分。');
      preview = pair[0];
      overlays.set(target, { ...pair[1], mode: 'float' });
    } else if (placement !== 'insert') throw new Error('无效的浮窗操作。');
  }
  if (placement !== 'insert') {
    if (action.sourceKind === 'tab') action.groupId = nextGroup(state.index);
    overlays.set(action.groupId ?? source.id, { ...preview, mode: 'float' });
  }
  return { action, candidate: { ...state, overlays: Object.fromEntries(overlays) }, preview, selected: tab?.item.id ?? source.active };
}
