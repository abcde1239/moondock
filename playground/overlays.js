import {
  appendTabLabel, createTabStrip, disposeTabStrips, revealTabControl, tabDescription, tabPopupContains, tabPresentation,
} from './src/tab-strip.js';

import { fit, adjust, snap } from './src/float-geometry.js';

const RECT_KEYS = ['x', 'y', 'width', 'height'];
const ARROWS = new Map([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
]);

export function createOverlays({ surface, panelContent, groupName, activate, update, apply }) {
  const doc = surface.ownerDocument;
  const node = (tag, className, text) => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (className, text, kind, id, tabId) => {
    const element = node('button', className, text);
    element.type = 'button';
    element.dataset.overlayFocus = JSON.stringify([kind, id, tabId]);
    return element;
  };
  const layer = node('div', 'overlay-layer');
  const canvas = node('div', 'overlay-canvas');
  const floats = node('div', 'overlay-floats');
  const rail = node('nav', 'overlay-rail');
  rail.setAttribute('aria-label', '自动隐藏的面板组');
  rail.dataset.dockOverlay = '';
  canvas.append(floats);
  layer.append(canvas, rail);
  layer.hidden = true;
  surface.append(layer);

  let viewport;
  let openId = null;
  let drawer = null;
  let gesture = null;
  const entries = new Map();
  const floatPanels = new Map();
  const railButtons = new Map();
  const order = new Set();

  // Percentages match the scene's scaled surface without scaling control text.
  function place(element, rect) {
    const { x, y, width, height } = rect;
    element.style.left = `${x / viewport.width * 100}%`;
    element.style.top = `${y / viewport.height * 100}%`;
    element.style.width = `${width / viewport.width * 100}%`;
    element.style.height = `${height / viewport.height * 100}%`;
    for (const key of RECT_KEYS) element.dataset[key] = String(rect[key]);
  }

  function orderFloats() {
    let index = 0;
    for (const id of order) floatPanels.get(id).style.zIndex = String(++index);
  }

  function raise(id) {
    order.delete(id);
    order.add(id);
    orderFloats();
  }

  function updateRect(id, start, rect) {
    if (RECT_KEYS.some((key) => start[key] !== rect[key])) update(id, { mode: 'float', ...rect });
  }

  function releaseGesture(commit = false) {
    const current = gesture;
    if (!current) return;
    gesture = null;
    delete current.panel.dataset.overlayGesture;
    if (current.handle.hasPointerCapture(current.pointer)) current.handle.releasePointerCapture(current.pointer);
    // Preview was DOM-only; even a rejected update must leave committed geometry intact.
    place(current.panel, current.start);
    if (commit) updateRect(current.id, current.start, current.preview);
  }

  function previewGesture(event) {
    const current = gesture;
    const dx = event.clientX - current.clientX;
    const dy = event.clientY - current.clientY;
    if (!current.moved && Math.hypot(dx, dy) < 3) return;
    const box = surface.getBoundingClientRect();
    if (!box.width || !box.height) return;
    current.moved = true;
    current.panel.dataset.overlayGesture = current.kind;
    current.preview = adjust(current.start, Math.round(dx * viewport.width / box.width),
      Math.round(dy * viewport.height / box.height), current.kind, viewport);
    if (current.kind === 'move' && !event.altKey) {
      current.preview = snap(current.preview, viewport, current.neighbors);
    }
    place(current.panel, current.preview);
  }

  function bindHandle(handle, panel, id, start, kind) {
    handle.addEventListener('pointerdown', (event) => {
      if (gesture || !event.isPrimary || event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      gesture = {
        neighbors: [...entries.values()].filter(e => e.id !== id && e.overlay.mode === 'float').map(e => fit(e.overlay, viewport)),
        id, panel, handle, kind, start, preview: start, pointer: event.pointerId, moved: false,
        clientX: event.clientX, clientY: event.clientY,
      };
    });
    handle.addEventListener('keydown', (event) => {
      const direction = ARROWS.get(event.key);
      if (!direction || gesture || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      raise(id);
      const step = event.shiftKey ? 1 : 12;
      updateRect(id, start, adjust(start, direction[0] * step, direction[1] * step, kind, viewport));
    });
  }

  function focusTab(id) {
    const tab = [...layer.querySelectorAll('.overlay-tab')].find((node) => node.dataset.tabId === id);
    tab?.focus({ preventScroll: true });
    revealTabControl(tab);
  }

  function makePanel(entry, rect, floating) {
    const { id, group, active, locked, state } = entry;
    const name = groupName(id);
    const zoomed = floating && state.maximizedFloat === id;
    const panel = node('section', `overlay-panel ${floating ? 'overlay-float' : 'overlay-drawer'}`);
    panel.setAttribute('aria-label', name);
    panel.dataset.groupId = id;
    panel.dataset.dockOverlay = '';
    panel.dataset.locked = String(locked);
    const header = node('header', 'overlay-header');
    const meta = tabPresentation(state, active);
    const description = tabDescription(meta);
    const title = floating ? button('overlay-title', undefined, 'title', id) : node('span', 'overlay-title');
    appendTabLabel(title, meta);
    title.title = description;
    if (floating) {
      title.setAttribute('aria-label', `${name} · ${description} · ${locked || zoomed ? '置顶' : '置顶，方向键移动'}`);
      title.title = `${description} · 双击最大化 / 还原 · Ctrl + ↑ / ↓ 置顶 / 置底`;
      title.addEventListener('click', () => raise(id));
      title.addEventListener('keydown', event => {
        if (!event.ctrlKey || zoomed || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'ArrowUp') raise(id);
        else {
          const others = [...order].filter(key => key !== id);
          order.clear();
          order.add(id);
          for (const key of others) order.add(key);
          orderFloats();
        }
      });
      panel.addEventListener('pointerdown', (event) => {
        if (event.isPrimary && event.button === 0) raise(id);
      });
      const toggle = () => apply({ type: 'maximizeFloat', id });
      const zoom = button('overlay-zoom', zoomed ? '还原' : '最大化', 'zoom', id);
      zoom.setAttribute('aria-pressed', String(zoomed));
      zoom.addEventListener('click', toggle);
      title.addEventListener('dblclick', toggle);
      header.append(zoom);
      panel.dataset.zoomed = String(zoomed);
      if (!locked && !zoomed) bindHandle(title, panel, id, rect, 'move');
    }
    const restore = button('overlay-return', '归位', 'return', id);
    restore.disabled = locked;
    restore.title = locked ? '面板组已锁定' : '恢复到工作区原位';
    restore.addEventListener('click', () => update(id, null));
    header.prepend(title);
    header.append(restore);
    panel.append(header);

    const strip = createTabStrip({ state, group: { ...group, active }, locked, apply, activate, focusTab, overlay: true });
    panel.append(strip, panelContent(active, rect, meta));
    if (floating && !zoomed) {
      // One keyboard control; the other seven handles are pointer-only.
      if (!locked) for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'sw']) {
        const handle = node('span', 'overlay-edge');
        handle.dataset.edge = edge;
        handle.setAttribute('aria-hidden', 'true');
        bindHandle(handle, panel, id, rect, edge);
        panel.append(handle);
      }
      const grip = button('overlay-resize', '', 'resize', id);
      grip.disabled = locked;
      grip.setAttribute('aria-label', `${name} · 方向键调整浮窗大小`);
      if (!locked) bindHandle(grip, panel, id, rect, 'se');
      panel.append(grip);
    }
    place(panel, rect);
    return panel;
  }

  function showDrawer(id, { focus = false, restore = false } = {}) {
    const previous = openId;
    if (drawer) {
      disposeTabStrips(drawer);
      drawer.remove();
    }
    drawer = null;
    openId = id;
    for (const [key, control] of railButtons) control.setAttribute('aria-expanded', String(key === openId));
    if (id === null) {
      if (restore) railButtons.get(previous)?.focus({ preventScroll: true });
      return;
    }
    const entry = entries.get(id);
    const rect = { x: 0, y: 0, width: Math.min(entry.overlay.width, viewport.width), height: viewport.height };
    drawer = makePanel(entry, rect, false);
    canvas.append(drawer);
    if (focus) focusTab(entry.active);
  }

  function onOutsidePress(event) {
    if (drawer && !drawer.contains(event.target) && !rail.contains(event.target) &&
      !tabPopupContains(event.target, drawer)) showDrawer(null);
  }

  doc.addEventListener('pointerdown', onOutsidePress, true);
  doc.addEventListener('click', (event) => {
    if (event.detail === 0) onOutsidePress(event);
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (surface.dataset.drag || event.key !== 'Escape' || event.defaultPrevented || event.target.closest?.('dialog[open]') ||
      tabPopupContains(event.target)) return;
    if (gesture) releaseGesture();
    else if (drawer) showDrawer(null, { restore: true });
    else {
      const zoomed = !layer.hidden && layer.querySelector('.overlay-float[data-zoomed="true"]');
      if (!zoomed) return;
      apply({ type: 'maximizeFloat', id: zoomed.dataset.groupId });
    }
    event.preventDefault();
  }, true);
  layer.addEventListener('pointermove', (event) => {
    if (event.pointerId === gesture?.pointer) previewGesture(event);
  });
  layer.addEventListener('pointerup', (event) => {
    if (event.pointerId !== gesture?.pointer) return;
    previewGesture(event);
    releaseGesture(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    layer.addEventListener(type, (event) => {
      if (event.pointerId === gesture?.pointer) releaseGesture();
    });
  }
  doc.defaultView?.addEventListener('blur', () => releaseGesture());

  function render(state, maximizedGroup) {
    releaseGesture();
    disposeTabStrips(layer);
    const focused = layer.contains(doc.activeElement) ? doc.activeElement.dataset.overlayFocus : undefined;
    layer.hidden = maximizedGroup != null || !state.index || state.width < 1 || state.height < 1;
    if (layer.hidden) {
      surface.removeAttribute('data-overlay-rail');
      showDrawer(null);
      return;
    }
    viewport = { width: state.width, height: state.height };
    const locked = new Set(state.locked ?? []);
    entries.clear();
    floatPanels.clear();
    railButtons.clear();
    for (const [id, overlay] of Object.entries(state.overlays ?? {})) {
      const group = state.index.groups.get(id);
      const tabs = group?.tabs.filter((tab) => !tab.closed);
      if (!tabs?.length) continue;
      const active = tabs.find((tab) => tab.id === group.active)?.id ?? tabs[0].id;
      entries.set(id, { id, group, state, overlay, active, locked: locked.has(id) });
    }
    for (const id of order) if (entries.get(id)?.overlay.mode !== 'float') order.delete(id);
    for (const [id, entry] of entries) {
      if (entry.overlay.mode === 'float') {
        const zoomed = state.maximizedFloat === id;
        const panel = makePanel(entry, zoomed ? { x: 0, y: 0, ...viewport } : fit(entry.overlay, viewport), true);
        panel.hidden = state.maximizedFloat != null && !zoomed;
        floatPanels.set(id, panel);
        order.add(id);
      } else if (entry.overlay.mode === 'rail') {
        const control = button('overlay-rail-button', groupName(id), 'rail', id);
        control.dataset.groupId = id;
        control.addEventListener('click', () => showDrawer(openId === id ? null : id, { focus: true, restore: true }));
        railButtons.set(id, control);
      }
    }
    orderFloats();
    floats.replaceChildren(...floatPanels.values());
    rail.replaceChildren(...railButtons.values());
    rail.hidden = railButtons.size === 0;
    surface.toggleAttribute('data-overlay-rail', !rail.hidden);
    showDrawer(railButtons.has(openId) ? openId : null);
    if (focused) {
      const next = [...layer.querySelectorAll('[data-overlay-focus]')]
        .find((control) => control.dataset.overlayFocus === focused && !control.disabled && !control.hidden);
      if (next) {
        next.focus({ preventScroll: true });
        revealTabControl(next);
      } else {
        const [, groupId] = JSON.parse(focused);
        const active = entries.get(groupId)?.active;
        if (active) focusTab(active);
        else (railButtons.get(groupId) ?? doc.getElementById('compact'))?.focus({ preventScroll: true });
      }
    }
  }

  return { render };
}
