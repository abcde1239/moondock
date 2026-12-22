import { tabMeta } from './metadata.js';

function outerEdge(rect, x, y) {
  const edges = [['left', x - rect.left], ['right', rect.right - x],
    ['top', y - rect.top], ['bottom', rect.bottom - y]];
  const [zone, distance] = edges.reduce((a, b) => a[1] <= b[1] ? a : b);
  return distance < Math.min(8, rect.width / 12, rect.height / 12) ? zone : null;
}

// Convert the rendered pinned-first order back to the engine's final open index.
function insertTarget(state, drag, target, lane, scroll) {
  const box = lane.getBoundingClientRect();
  const margin = Math.min(24, box.width / 4);
  const direction = drag.x < box.left + margin ? -1 : drag.x > box.right - margin ? 1 : 0;
  const start = lane.scrollLeft;
  if (scroll && direction) lane.scrollLeft += direction * 8;
  const autoScroll = lane.scrollLeft !== start;
  const moving = drag.kind === 'tab' ? drag.id : null;
  // A mixed group is displayed in two partitions; indicate the active tab's partition.
  const active = moving ?? state.index.groups.get(drag.id).active;
  const pinned = tabMeta(state, active).pinned;
  const open = state.index.groups.get(target).tabs.filter(t => !t.closed && t.id !== moving);
  const items = [...lane.children].filter(el => el.dataset.tabId !== moving);
  const peers = items.filter(el => el.hasAttribute('data-pinned') === pinned);
  const next = peers.find(el => {
    const rect = el.getBoundingClientRect();
    return drag.x < rect.left + rect.width / 2;
  });
  const previous = peers.at(-1);
  const anchor = next ?? previous;
  const index = anchor ? open.findIndex(t => t.id === anchor.dataset.tabId) + Number(!next) : pinned ? 0 : open.length;
  const x = next?.getBoundingClientRect().left ?? previous?.getBoundingClientRect().right ??
    (pinned ? box.left : items.at(-1)?.getBoundingClientRect().right ?? box.left);
  return { action: { placement: 'insert', target, index }, autoScroll,
    marker: { x: Math.max(box.left, Math.min(box.right - 3, x)), y: box.top, height: box.height } };
}

export function dropTarget(state, surface, drag, point, scroll) {
  const { x, y, kind: sourceKind, id } = drag;
  const hit = document.elementFromPoint(x, y);
  const base = { sourceKind, id };
  if (drag.alt) {
    const width = Math.min(420, state.width), height = Math.min(300, state.height);
    const rect = { mode: 'float', width, height, x: Math.max(0, point.x - Math.floor(width / 2)), y: Math.max(0, point.y - 16) };
    return { floating: true, action: { ...base, placement: 'detach', rect }, label: '拆为浮窗' };
  }
  const panel = hit?.closest('.overlay-float');
  if (panel) {
    const target = panel.dataset.groupId;
    const lane = hit.closest('.tab-lane');
    if (lane) {
      const slot = insertTarget(state, drag, target, lane, scroll);
      return { ...slot, floating: true, action: { ...base, ...slot.action }, label: '插入浮窗' };
    }
    const box = panel.getBoundingClientRect();
    const u = (x - box.left) / box.width, v = (y - box.top) / box.height;
    const zone = u < .2 ? 'left' : u > .8 ? 'right' : v < .2 ? 'top' : v > .8 ? 'bottom' : null;
    const index = state.index.groups.get(target).tabs.filter(t => !t.closed && t.id !== id).length;
    return { floating: true, label: zone ? '拆分浮窗' : '合并浮窗',
      action: { ...base, target, index, placement: zone ? 'floatEdge' : 'insert', zone } };
  }
  if (hit?.closest('[data-dock-overlay]')) return { error: '侧栏不能作为停靠目标。' };
  const zone = outerEdge(surface.getBoundingClientRect(), x, y);
  if (zone) return { action: { ...base, placement: 'root', zone, ratio: 5000 }, label: '工作区外沿' };
  const group = hit?.closest('#scene .panel[data-group-id]')?.dataset.groupId;
  if (!group) return null;
  if (state.locked.includes(group)) return { error: '目标组已锁定，不能停靠。' };
  const lane = hit.closest('.tab-lane');
  if (lane && !drag.shift) {
    const slot = insertTarget(state, drag, group, lane, scroll);
    return { ...slot, action: { ...base, ...slot.action }, label: '插入标签' };
  }
  const anchor = drag.shift ? state.index.parents.get(group) : undefined;
  if (sourceKind === 'group' || anchor || drag.fromFloat) {
    return { action: { ...base, placement: 'pointer', ...point, anchor }, label: anchor ? '父级' : sourceKind === 'group' ? '整组' : '浮窗标签' };
  }
  return { action: { id, ...point } };
}
