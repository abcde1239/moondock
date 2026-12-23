import { bindTabActions } from './tab-actions.js';
import { fit, adjust, snap } from './float-geometry.js';

export function revealTab(strip, button) {
  if (!button || strip.childElementCount < 2 || strip.scrollWidth <= strip.clientWidth) return;
  const bounds = strip.getBoundingClientRect(), tab = button.getBoundingClientRect();
  // Do not scroll the group, the workspace or the embedding page.
  if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
  else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
}

export function bindGestures({ root, api, safe, el, place, state, raise }) {
  const abort = new AbortController();
  const on = (node, type, fn) => node.addEventListener(type, fn, { signal: abort.signal });
  // Panel content can contain another dock or controls with similar class names.
  const ownsControl = node => node.closest('.moondock, .md-panel') === root;
  const win = root.ownerDocument.defaultView;
  const apply = command => safe(() => api.execute(command));
  let drag, frame, suppress = false;
  const marker = el('div', 'md-preview');
  function cancel() {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    marker.remove();
    const old = drag;
    drag = null;
    if (old && root.hasPointerCapture(old.pointer)) root.releasePointerCapture(old.pointer);
  }
  function toggle(group) {
    const s = state();
    apply({ type: 'float', id: group, rect: Object.hasOwn(s.overlays, group) ? null :
      { x: 12, y: 12, width: Math.min(400, s.width), height: Math.min(280, s.height) } });
  }
  on(root, 'click', e => {
    if (!ownsControl(e.target)) return;
    if (suppress && e.detail) return;
    const box = e.target.closest('.md-group');
    if (!box) return;
    const group = box.dataset.group;
    const tab = e.target.closest('.md-tab');
    if (tab) apply({ type: 'activate', id: tab.dataset.tab });
    else if (e.target.closest('.md-close')) apply({ type: 'close', id: state().index.groups.get(group).active });
    else if (e.target.closest('.md-float-toggle')) toggle(group);
  });
  bindTabActions({ root, api, state, el, apply, toggle, on, ownsControl, safe });
  on(root, 'keydown', e => {
    if (!ownsControl(e.target)) return;
    if (e.key === 'Escape') { root.querySelector(':scope > .md-menu')?.remove(); cancel(); return; }
    const tab = e.target.closest('.md-tab'), divider = e.target.closest('.md-divider');
    if (!tab && !divider) return;
    const keys = divider?.dataset.axis === 'vertical' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const direction = e.key === keys[0] ? -1 : 1;
    if (divider) {
      const id = divider.dataset.split;
      apply({ type: 'drag', id, delta: direction * (e.shiftKey ? 1 : 12) });
      [...root.querySelectorAll(':scope > .md-divider')].find(d => d.dataset.split === id)?.focus();
    } else {
      const tabs = [...tab.closest('.md-tab-strip').querySelectorAll('.md-tab')];
      const id = tabs.at((tabs.indexOf(tab) + direction + tabs.length) % tabs.length).dataset.tab;
      apply({ type: 'activate', id });
      const next = [...root.querySelectorAll(':scope > .md-group > .md-tabs > .md-tab-strip > .md-tab')].find(t => t.dataset.tab === id);
      if (next) {
        next.focus({ preventScroll: true });
        revealTab(next.closest('.md-tab-strip'), next);
      }
    }
  });
  on(root, 'dblclick', e => {
    if (!ownsControl(e.target) || drag || suppress) return;
    const bar = e.target.closest('.md-tabs');
    if (bar && !e.target.closest('.md-close,.md-float-toggle,.md-tab-overflow')) {
      const id = bar.closest('.md-group').dataset.group;
      safe(() => api.maximizeGroup(api.maximizedGroup() === id ? null : id));
      return;
    }
    const divider = e.target.closest('.md-divider');
    if (divider?.parentElement !== root) return;
    const id = divider.dataset.split;
    if (state().dividerLocks.includes(id)) return;
    e.preventDefault();
    apply({ type: 'ratio', id, ratio: 5000 });
  });
  on(root, 'pointerdown', e => {
    if (!ownsControl(e.target)) return;
    if (drag || !e.isPrimary || e.button !== 0) return;
    suppress = false;
    if (api.maximizedGroup() || e.target.closest('.md-drawer')) return;
    const box = e.target.closest('.md-group');
    if (box?.classList.contains('md-float')) raise(box);
    const group = box?.dataset.group;
    const edge = e.target.closest('.md-resize-handle')?.dataset.resizeEdge;
    if (edge && box?.classList.contains('md-float')) {
      const s = state();
      drag = { pointer: e.pointerId, group, x: e.clientX, y: e.clientY, edge, start: fit(s.overlays[group], s) };
      root.setPointerCapture(e.pointerId);
      return;
    }
    const handle = e.target.closest('.md-tab,.md-grip,.md-divider');
    if (!handle) return;
    drag = { pointer: e.pointerId, group, id: handle.dataset.tab ?? group, kind: handle.dataset.tab ? 'tab' : 'group',
      x: e.clientX, y: e.clientY, split: handle.dataset.split, axis: handle.dataset.axis };
  });
  function plan(e) {
    const s = state(), { id, group, kind, split, axis } = drag;
    const dx = Math.round(e.clientX - drag.x), dy = Math.round(e.clientY - drag.y);
    if (drag.edge) {
      const { start, edge } = drag;
      const rect = adjust(start, dx, dy, edge, s);
      if (rect.x === start.x && rect.y === start.y && rect.width === start.width && rect.height === start.height) return null;
      return { command: { type: 'float', id: group, rect }, rect };
    }
    if (split) {
      const delta = axis === 'horizontal' ? dx : dy;
      const r = s.layout.dividers[split];
      return { command: { type: 'drag', id: split, delta }, rect: { ...r, x: r.x + (axis === 'horizontal' ? dx : 0), y: r.y + (axis === 'vertical' ? dy : 0) } };
    }
    const hit = root.ownerDocument.elementFromPoint(e.clientX, e.clientY);
    if (!root.contains(hit) || hit.closest('.moondock') !== root) return null;
    const target = hit.closest('.md-group');
    if (e.altKey) {
      const bounds = root.getBoundingClientRect();
      const command = { type: 'floatDrop', id, sourceKind: kind, placement: 'detach', rect: { mode: 'float',
        x: Math.max(0, Math.round(e.clientX - bounds.left - 180)), y: Math.max(0, Math.round(e.clientY - bounds.top - 16)), width: 360, height: 240 } };
      const rect = api.preview(command);
      return rect && { command, rect };
    }
    if (kind === 'group' && Object.hasOwn(s.overlays, group) && !e.shiftKey) {
      const r = adjust(fit(s.overlays[group], s), dx, dy, 'move', s);
      const rect = snap(r, s, Object.entries(s.overlays).filter(([key]) => key !== group).map(([,v]) => fit(v,s)));
      return { command: { type: 'float', id: group, rect }, rect };
    }
    if (target?.parentElement !== root || target.classList.contains('md-drawer')) return null;
    const dest = target.dataset.group, r = target.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const zone = hit.closest('.md-tabs') ? 'center' : x < .22 ? 'left' : x > .78 ? 'right' : y < .22 ? 'top' : y > .78 ? 'bottom' : 'center';
    const open = s.index.groups.get(dest).tabs.filter(t => !t.closed && t.id !== id);
    const peer = hit.closest('.md-tab');
    const pos = open.findIndex(t => t.id === peer?.dataset.tab);
    const index = pos < 0 ? open.length : pos + Number(e.clientX > peer.getBoundingClientRect().left + peer.offsetWidth / 2);
    if (peer?.dataset.tab === id) return null;
    const floating = target.classList.contains('md-float');
    const command = { type: floating ? 'floatDrop' : 'dockTo', sourceKind: kind, id, target: dest, ...(zone === 'center' ?
      { placement: 'insert', index } : { placement: floating ? 'floatEdge' : 'node', zone, ratio: 5000 }) };
    const rect = api.preview(command);
    return rect && { command, rect };
  }
  on(root, 'pointermove', e => {
    if (drag?.pointer !== e.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.moved = suppress = true;
    root.setPointerCapture(e.pointerId);
    drag.last = e;
    if (!frame) frame = win.requestAnimationFrame(() => {
      frame = 0;
      const result = plan(drag.last);
      if (result) { place(marker, result.rect); root.append(marker); } else marker.remove();
    });
  });
  on(root, 'pointerup', e => {
    if (drag?.pointer !== e.pointerId) return;
    const result = drag.moved && plan(e);
    cancel();
    if (result) apply(result.command);
  });
  for (const type of ['pointercancel','lostpointercapture']) on(root, type, e => { if (drag?.pointer === e.pointerId) cancel(); });
  on(win, 'keydown', e => { if (drag && e.key === 'Escape') cancel(); });
  on(win, 'pointerup', e => { if (drag?.pointer === e.pointerId) cancel(); });
  on(win, 'blur', cancel);
  return { cancel, dispose() { cancel(); abort.abort(); } };
}
