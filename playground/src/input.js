import { $ } from './dom.js';
import { ZONE_NAMES } from './fixtures.js';
import { tabMeta } from './metadata.js';
import { tabLocked } from './model.js';
import { canCloseTab } from './tab-strip.js';
import { dropTarget } from './drop-target.js';

export function bindInput({ surface, scene, preview, importDialog, getState, apply, previewRequest,
  drawScene, drawPreview, focusTab, setStatus, readyStatus }) {
  let gesture = null;
  let frame = 0;
  let blockedClickUntil = 0;

  const canMoveTab = (state, id) => !tabLocked(state, id) && tabMeta(state, id).movable;

  function logicalPoint(clientX, clientY) {
    const state = getState();
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height || clientX < rect.left || clientY < rect.top || clientX >= rect.right || clientY >= rect.bottom) return null;
    return {
      x: Math.min(state.width - 1, Math.floor((clientX - rect.left) * state.width / rect.width)),
      y: Math.min(state.height - 1, Math.floor((clientY - rect.top) * state.height / rect.height)),
    };
  }
  function dragDelta(current) {
    const state = getState();
    const rect = surface.getBoundingClientRect();
    const horizontal = current.axis === 'horizontal';
    const pixels = horizontal ? (current.x - current.startX) * state.width / (rect.width || 1)
      : (current.y - current.startY) * state.height / (rect.height || 1);
    const input = $('drag-step');
    const step = input.validity.valid ? input.valueAsNumber || 1 : 1;
    return Math.sign(pixels) * Math.round(Math.abs(pixels) / step) * step;
  }
  function zoneName(zone) {
    return ZONE_NAMES.get(typeof zone === 'string' ? zone.toLowerCase() : '') ?? '停靠预演';
  }
  const marker = $('insert-marker');
  function resolveDrop(current, scroll) {
    const point = logicalPoint(current.x, current.y);
    if (!point) return null;
    const drop = dropTarget(getState(), surface, current, point, scroll);
    if (!drop?.action) return drop;
    if (drop.floating) {
      const result = previewRequest({ ...drop.action, type: 'previewFloat' });
      return { ...drop, ...result, commit: { ...drop.action, type: 'floatDrop' } };
    }
    const explicit = Boolean(drop.action.placement);
    const result = previewRequest({ ...drop.action, type: explicit ? 'previewTo' : 'preview' });
    return { ...drop, ...result, commit: { ...drop.action, type: explicit ? 'dockTo' : 'dock' } };
  }
  function renderGesture() {
    frame = 0;
    if (!gesture?.moved) return;
    if (gesture.kind === 'divider') {
      const delta = dragDelta(gesture);
      if (delta === gesture.lastDelta) return;
      gesture.lastDelta = delta;
      const result = delta ? previewRequest({ type: 'drag', id: gesture.id, delta }) : getState().layout;
      const motion = { moved: true, draggedDivider: gesture.id };
      if (result.error) {
        drawScene(undefined, motion);
        setStatus(result.error, 'error');
      } else {
        drawScene(result, motion);
        setStatus(`分隔条 ${delta > 0 ? '+' : ''}${delta} px · 松开应用 / Esc 取消`, 'preview');
      }
      return;
    }
    const result = resolveDrop(gesture, true);
    if (result?.autoScroll) frame = requestAnimationFrame(renderGesture);
    marker.hidden = !result?.marker || !result.preview || Boolean(result.error);
    if (!marker.hidden) {
      const box = surface.getBoundingClientRect();
      marker.style.left = `${result.marker.x - box.left - surface.clientLeft}px`;
      marker.style.top = `${result.marker.y - box.top - surface.clientTop}px`;
      marker.style.height = `${result.marker.height}px`;
    }
    preview.hidden = !result?.preview || Boolean(result.error);
    if (!preview.hidden) {
      drawPreview(result.preview);
      const scope = result.zone === 'center' ? '' : result.label;
      const label = result.floating || result.marker ? result.label : [scope, zoneName(result.zone)].filter(Boolean).join(' · ');
      $('preview-label').textContent = label;
      setStatus(`${label} · 松开停靠 / Esc 取消`, 'preview');
    } else {
      setStatus(result?.error ?? '拖到标签组内预演 · Esc 取消', result?.error ? 'error' : 'preview');
    }
  }
  function stopGesture(announce = false) {
    if (!gesture) return;
    const current = gesture;
    gesture = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    marker.hidden = preview.hidden = true;
    delete surface.dataset.drag;
    if (surface.hasPointerCapture(current.pointer)) surface.releasePointerCapture(current.pointer);
    if (current.moved) {
      blockedClickUntil = performance.now() + 350;
      if (current.kind === 'divider') drawScene();
      setStatus(announce ? '已取消，保留原布局。' : readyStatus());
    }
  }
  scene.addEventListener('click', (event) => {
    const target = event.target.closest('[data-control]');
    if (!target) return;
    if (event.detail && performance.now() < blockedClickUntil) return;
    const { control, id } = target.dataset;
    if (control === 'tab') apply({ type: 'activate', id });
    if (control === 'close' && canCloseTab(getState(), id)) apply({ type: 'close', id });
  });
  scene.addEventListener('dblclick', (event) => {
    const divider = event.target.closest('[data-control="divider"]');
    const state = getState();
    if (!divider || state.maximizedGroup !== null || state.lockedSplits.has(divider.dataset.id)) return;
    event.preventDefault();
    const type = $('divider-double').value;
    if (type !== 'none') apply({ type, id: divider.dataset.id, ...(type === 'ratio' ? { ratio: 5000 } : {}) });
  });
  surface.addEventListener('pointerdown', (event) => {
    if (getState().maximizedGroup !== null || !event.isPrimary || event.button !== 0 || gesture) return;
    const target = event.target.closest('[data-control="tab"], [data-control="group"], [data-control="divider"]');
    if (!target || target.closest('.overlay-drawer') || getState().maximizedFloat != null) return;
    const { control, id, axis } = target.dataset;
    if (control === 'divider' ? getState().lockedSplits.has(id) : control === 'tab' && !canMoveTab(getState(), id)) return;
    blockedClickUntil = 0;
    gesture = {
      fromFloat: !!target.closest('.overlay-float'), kind: control, id, axis, pointer: event.pointerId,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false,
    };
    if (gesture.kind === 'divider') target.focus({ preventScroll: true });
  });
  document.addEventListener('pointermove', (event) => {
    if (event.pointerId !== gesture?.pointer) return;
    gesture.alt = event.altKey;
    gesture.shift = event.shiftKey;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (!gesture.moved) {
      if (Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 4) return;
      gesture.moved = true;
      surface.dataset.drag = gesture.kind;
      surface.setPointerCapture(event.pointerId); // Stable even when a speculative render replaces a divider.
    }
    if (!frame) frame = requestAnimationFrame(renderGesture);
  });
  document.addEventListener('pointerup', (event) => {
    if (event.pointerId !== gesture?.pointer) return;
    const current = gesture;
    current.x = event.clientX;
    current.y = event.clientY;
    current.alt = event.altKey;
    current.shift = event.shiftKey;
    const drop = current.kind !== 'divider' && current.moved ? resolveDrop(current, false) : null;
    const delta = current.kind === 'divider' && current.moved ? dragDelta(current) : 0;
    stopGesture();
    if (delta && !getState().lockedSplits.has(current.id)) apply({ type: 'drag', id: current.id, delta });
    if (drop?.error) setStatus(drop.error, 'error');
    else if (drop?.preview) apply(drop.commit);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    document.addEventListener(type, (event) => {
      if (event.pointerId === gesture?.pointer) stopGesture(true);
    });
  }
  for (const type of ['keydown', 'keyup']) {
    document.addEventListener(type, event => {
      if (!['Shift', 'Alt'].includes(event.key) || !gesture?.moved || gesture.kind === 'divider') return;
      gesture.alt = event.altKey;
      gesture.shift = event.shiftKey;
      if (!frame) frame = requestAnimationFrame(renderGesture);
    });
  }
  window.addEventListener('blur', () => stopGesture(true));
  function shortcutBlocked(event) {
    if (event.defaultPrevented || event.isComposing || importDialog.open) return true;
    const target = event.composedPath()[0];
    return target instanceof Element && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'));
  }
  scene.addEventListener('keydown', (event) => {
    if (gesture?.moved || shortcutBlocked(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target.closest('[data-control="tab"], [data-control="divider"]');
    if (!target) return;
    const { control, id, axis } = target.dataset;
    const keys = axis === 'vertical' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    const direction = keys.indexOf(event.key);
    if (direction < 0) return;
    event.preventDefault();
    const offset = direction === 0 ? -1 : 1;
    if (control === 'divider') {
      if (!getState().lockedSplits.has(id)) apply({ type: 'drag', id, delta: offset * (event.shiftKey ? 1 : 12) });
      return;
    }
    if (event.shiftKey) {
      if (canMoveTab(getState(), id)) apply({ type: 'reorder', id, offset });
    } else {
      const { focusTab: next } = apply({ type: 'cycle', id, offset });
      if (next) focusTab(next);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (shortcutBlocked(event)) return;
    if (event.key === 'Escape') {
      if (gesture) {
        event.preventDefault();
        stopGesture(true);
      } else if (getState().maximizedGroup !== null) {
        event.preventDefault();
        apply({ type: 'maximize' });
      }
      return;
    }
    if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && !(event.ctrlKey && key === 'y' && !event.shiftKey)) return;
    event.preventDefault();
    if (event.repeat) return;
    apply({ type: key === 'y' || event.shiftKey ? 'redo' : 'undo' });
  });

  return { stopGesture };
}
