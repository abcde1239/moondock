import { sameJSON, tabMeta } from './metadata.js';

const sizeOf = (rect) => ({ width: rect.width, height: rect.height });

// Compare relative order among tabs that stayed in a group. Insertion, removal
// and moves across groups must not report unrelated tabs merely changing index.
function tabPositions(index, other) {
  const positions = new Map();
  for (const { id, tabs } of index.groups.values()) {
    let rank = 0, open = 0;
    for (const [slot, tab] of tabs.entries()) {
      positions.set(tab.id, { slot, open: tab.closed ? null : open++, rank: other.tabs.get(tab.id)?.group.id === id ? rank++ : null });
    }
  }
  return positions;
}

function topology({ index, workspace }) {
  return [workspace.root?.id, [...index.splits.values()].map(({ id, axis, first, second }) => [id, axis, first.id, second.id])];
}

function projection(state) {
  const { groups, dividers, required, minimum, restoration } = state.layout ?? {};
  return { maximizedFloat: state.maximizedFloat, dividerLocks: state.dividerLocks, groups, dividers, required, minimum, restoration, hidden: state.hidden, maximizedGroup: state.maximizedGroup };
}

export function diffEvents(before, after, action, { explicitPositions = false } = {}) {
  const events = [];
  const emit = (type, fields = {}) => events.push(Object.freeze({ type, action, ...fields }));
  let layoutChanged = false;
  const structural = (type, fields) => { layoutChanged = true; emit(type, fields); };
  const resized = (kind, id, previous, next) => {
    if (sameJSON(previous, next)) return;
    const bounds = (value) => typeof value === 'object' ? Object.freeze(value) : value;
    structural('resized', { kind, ...(id === null ? {} : { id }), previous: bounds(previous), next: bounds(next) });
  };

  const oldIndex = before.index, newIndex = after.index;
  if (oldIndex === newIndex && before.metadata === after.metadata && before.layout === after.layout) {
    // Selection, floating geometry and zoom never change tab ranks or tree topology.
    if (before.overlays !== after.overlays) {
      for (const [id, rect] of Object.entries(after.overlays)) {
        if (Object.hasOwn(before.overlays, id)) resized('overlay', id, sizeOf(before.overlays[id]), sizeOf(rect));
      }
    }
    if (before.selected !== after.selected) emit('selection', { id: after.selected, previous: before.selected });
    if (before.maximizedFloat !== after.maximizedFloat || before.maximizedGroup !== after.maximizedGroup ||
      !sameJSON(before.overlays, after.overlays)) emit('layout');
    return events;
  }
  if (oldIndex !== newIndex || before.metadata !== after.metadata) {
    const from = tabPositions(oldIndex, newIndex), to = tabPositions(newIndex, oldIndex);
    for (const [id, { group }] of oldIndex.tabs) {
      if (!newIndex.tabs.has(id)) structural('removed', { id, group: group.id });
    }
    for (const [id, { item, group }] of newIndex.tabs) {
      const old = oldIndex.tabs.get(id);
      if (!old) structural('added', { id, group: group.id });
      else {
        if (old.item.closed !== item.closed) structural(item.closed ? 'closed' : 'reopened', { id, group: group.id });
        if (old.group.id !== group.id || from.get(id).rank !== to.get(id).rank) {
          const a = from.get(id), b = to.get(id);
          structural('moved', {
            id, source: old.group.id, target: group.id, fromIndex: a.slot, index: b.slot,
            ...(explicitPositions ? { fromSlot: a.slot, slot: b.slot, fromOpenIndex: a.open, openIndex: b.open } : {}),
          });
        }
        resized('tab', id, sizeOf(old.item), sizeOf(item));
      }
      if (!sameJSON(tabMeta(before, id), tabMeta(after, id))) emit('metadata', { id });
    }
    for (const [group, { active }] of newIndex.groups) {
      const previous = oldIndex.groups.get(group)?.active ?? null;
      if (active !== null && previous !== active) emit('activated', { id: active, group, previous });
    }
    for (const [id, { ratio }] of newIndex.splits) {
      const old = oldIndex.splits.get(id);
      if (old) resized('split', id, old.ratio, ratio);
    }
  }
  for (const [id, rect] of Object.entries(after.layout?.groups ?? {})) {
    const old = before.layout?.groups;
    if (old && Object.hasOwn(old, id)) resized('group', id, sizeOf(old[id]), sizeOf(rect));
  }
  for (const [id, rect] of Object.entries(after.overlays)) {
    if (Object.hasOwn(before.overlays, id)) resized('overlay', id, sizeOf(before.overlays[id]), sizeOf(rect));
  }
  resized('viewport', null, sizeOf(before), sizeOf(after));
  if (before.selected !== after.selected) emit('selection', { id: after.selected, previous: before.selected });
  if (layoutChanged || (oldIndex !== newIndex && !sameJSON(topology(before), topology(after))) ||
    !sameJSON(projection(before), projection(after)) || !sameJSON(before.overlays, after.overlays)) emit('layout');
  return events;
}
