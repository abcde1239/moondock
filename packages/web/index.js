import { createController, DockError } from './controller.js';
import { cloneJSON, sameJSON } from './metadata.js';
import { fit } from './float-geometry.js';
import { bindGestures, revealTab } from './interaction.js';
import { createViews } from './views.js';
import { decorateTabs } from './tab-actions.js';
export { DockError };
export { createHost } from './adapter.js';

// The headless API has no dependence on document or window.
export function createWorkspace(options) {
  if (!options) throw new DockError('INVALID', 'Expected workspace options');
  const { dispatch, width, height, divider, theme, historyLimit, onError } = options;
  return createController({ dispatch, width, height, divider, theme, historyLimit, onError });
}

export function createDock(input) {
  const { container, renderTab, emptyText = 'No open panels', ...options } = input ?? {};
  if (container?.nodeType !== 1 || !container.ownerDocument) {
    throw new DockError('INVALID', 'Expected a container element; check the selector and run after the DOM is ready');
  }
  if (typeof emptyText !== 'string') throw new DockError('INVALID', 'emptyText must be a string');
  if (renderTab !== undefined && typeof renderTab !== 'function') throw new DockError('INVALID', 'renderTab must be a function');
  const doc = container.ownerDocument;
  const el = (tag, cls, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const root = el('div', 'moondock');
  const mounted = new Map();
  let api, current, report, observer, gestures, top = 1;
  let redraw, disposed = false;
  const views = createViews(root, el, change => redraw(change));
  function allowClose(next, replaced, saved) {
    for (const [id, panel] of mounted) {
      const tab = next.index.tabs.get(id);
      if (!panel.instance.beforeClose) continue;
      if (tab && !tab.item.closed && !replaced?.has(id) && panel.component === next.doc.panels[id].component &&
        (!saved || sameJSON(saved.panels[id].data, next.doc.panels[id].data))) continue;
      const allowed = panel.instance.beforeClose();
      if (typeof allowed !== 'boolean') throw new DockError('INVALID', 'beforeClose must return a synchronous boolean');
      if (!allowed) return false;
    }
    return true;
  }
  function focus(id, group) {
    if (Object.hasOwn(current.overlays, group) && current.overlays[group].mode === 'rail') views.reveal(group);
    else if (views.zoom !== group) views.maximize(null);
    const body = mounted.get(id)?.body;
    if (!body?.isConnected) return false;
    const target = body.querySelector('input:not(:disabled),textarea:not(:disabled),button:not(:disabled),select:not(:disabled),[contenteditable=true],[tabindex="0"]') ?? body;
    target.focus({ preventScroll: true });
    return body.contains(doc.activeElement);
  }
  function safe(fn) { try { return fn(); } catch (error) { report(error); } }
  function place(node, r) {
    Object.assign(node.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  }
  function release(id, panel) {
    mounted.delete(id);
    safe(() => panel.instance.dispose?.());
    panel.body.remove();
  }
  function capture(store) {
    for (const [id, panel] of mounted) {
      if (panel.instance.save) store(id, cloneJSON(panel.instance.save()));
    }
  }
  function render(state, registry, reset, diagnostic, action) {
    report = diagnostic;
    gestures?.cancel();
    const { index, layout, doc: saved } = state;
    root.dataset.theme = saved.preferences.theme;
    if (!reset && current && current !== state && current.layout === layout && current.index === index && !renderTab) {
      current = state;
      root.querySelector(':scope > .md-menu')?.remove();
      return;
    }
    const resizeOnly = current?.index === index && current?.layout !== layout;
    const exitZoom = views.zoom && current?.overlays !== state.overlays &&
      current.overlays[views.zoom]?.mode !== state.overlays[views.zoom]?.mode;
    current = state;
    root.querySelector(':scope > .md-menu')?.remove();
    views.sync(state, reset === true || exitZoom);
    const old = new Map([...root.querySelectorAll(':scope > .md-group')].map(n => [n.dataset.group, n]));
    const visible = new Set();
    const tabStrips = [];
    for (const [id, panel] of mounted) {
      if (reset === true || (reset && reset.has(id)) || !index.tabs.has(id) || index.tabs.get(id).item.closed || panel.component !== saved.panels[id].component) release(id, panel);
    }
    for (const [group, node] of index.groups) {
      const overlay = Object.hasOwn(saved.floating, group) ? saved.floating[group] : null;
      const floating = overlay?.mode === 'float' && !views.zoom;
      const drawer = overlay?.mode === 'rail' && !views.zoom;
      const rect = views.zoom || drawer ? views.rect(group, state, overlay)
        : floating ? fit(overlay, state) : Object.hasOwn(layout.groups, group) ? layout.groups[group] : null;
      if (!node.active || !rect?.width || !rect.height) continue;
      const id = node.active, model = saved.panels[id];
      visible.add(id);
      const box = old.get(group) ?? el('section', 'md-group');
      old.delete(group);
      box.dataset.group = group;
      box.classList.toggle('md-float', floating);
      box.classList.toggle('md-drawer', drawer);
      if (!floating) box.style.zIndex = '';
      place(box, rect);
      if (!box.isConnected) root.append(box);
      if (!resizeOnly || !box.firstChild) {
        const previousBar = box.firstElementChild;
        const focused = previousBar?.contains(doc.activeElement) ? doc.activeElement : null;
        const focusedTab = focused?.closest('.md-tab');
        const bar = el('div', 'md-tabs');
        const strip = el('div', 'md-tab-strip');
        const grip = el('span', 'md-grip', '⠿');
        grip.title = 'Drag group';
        bar.append(grip, strip);
        let tabToFocus;
        for (const tab of node.tabs) {
          if (tab.closed) continue;
          const spec = saved.panels[tab.id];
          const label = `${spec.icon ? spec.icon + ' ' : ''}${spec.title}${spec.dirty ? ' •' : ''}`;
          const button = el('button', 'md-tab', label);
          button.dataset.tab = tab.id;
          button.setAttribute('aria-pressed', String(id === tab.id));
          button.title = spec.title;
          if (renderTab) safe(() => renderTab(button, { id: tab.id, ...structuredClone(spec) }));
          strip.append(button);
          if (focusedTab && (focusedTab.getAttribute('aria-pressed') === 'true' ? tab.id === id : tab.id === focusedTab.dataset.tab)) {
            tabToFocus = button;
          }
        }
        const toggle = el('button', 'md-float-toggle', overlay ? '↙' : '↗');
        toggle.title = overlay ? 'Dock group' : 'Float group';
        const close = el('button', 'md-close', '×');
        close.setAttribute('aria-label', `Close ${model.title}`);
        const permission = Object.hasOwn(saved.policies.permissions, id) ? saved.policies.permissions[id] : null;
        close.disabled = !!permission?.pinned || permission?.closable === false || saved.policies.locked.includes(group);
        bar.append(toggle, close);
        decorateTabs({ bar, strip, group, state, el });
        if (previousBar) previousBar.replaceWith(bar); else box.append(bar);
        if (focusedTab) (tabToFocus ?? strip.querySelector('.md-tab[aria-pressed="true"]'))?.focus({ preventScroll: true });
        else if (focused === previousBar?.querySelector('.md-float-toggle')) toggle.focus({ preventScroll: true });
        else if (focused === previousBar?.querySelector('.md-close')) close.focus({ preventScroll: true });
      }
      const bar = box.firstElementChild;
      let handles = bar.nextElementSibling;
      if (!handles?.classList.contains('md-resize-handles')) handles = null;
      if (floating && !handles) {
        handles = el('div', 'md-resize-handles');
        handles.setAttribute('aria-hidden', 'true');
        for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) {
          const handle = el('span', 'md-resize-handle');
          handle.dataset.resizeEdge = edge;
          handles.append(handle);
        }
        bar.after(handles);
      } else if (!floating && handles) {
        handles.remove();
        handles = null;
      }
      const strip = bar.querySelector('.md-tab-strip');
      if (strip.childElementCount > 1) tabStrips.push(strip);
      let panel = mounted.get(id);
      const oldBody = (handles ?? bar).nextElementSibling;
      if (oldBody && oldBody !== panel?.body) oldBody.remove();
      if (!panel) {
        const body = el('div', 'md-panel');
        body.dataset.panel = id;
        box.append(body);
        const def = registry.get(model.component);
        if (!def) { body.textContent = `Unregistered panel: ${model.component}`; continue; }
        const instance = safe(() => def.mount(body, { id, ...structuredClone(model) }) ?? {});
        if (!instance) { body.textContent = `Could not mount ${id}`; continue; }
        panel = { body, instance, component: model.component };
        mounted.set(id, panel);
        body.tabIndex = -1;
        body.addEventListener('focusin', e => { if (!body.contains(e.relatedTarget)) safe(() => instance.onFocus?.()); });
        body.addEventListener('focusout', e => { if (!body.contains(e.relatedTarget)) safe(() => instance.onBlur?.()); });
        if (action === 'restore') safe(() => instance.onRestore?.());
      }
      if (panel.body.parentNode !== box) box.append(panel.body);
      if (!panel.visible) safe(() => panel.instance.visibilityChanged?.(true));
      const oldFrame = panel.frame;
      const moved = oldFrame && (oldFrame.group !== group || oldFrame.floating !== floating || oldFrame.rect.x !== rect.x || oldFrame.rect.y !== rect.y);
      const resized = !oldFrame || oldFrame.rect.width !== rect.width || oldFrame.rect.height !== rect.height;
      if (!panel.visible || moved || resized) {
        const frame = () => ({ id, group, rect: { ...rect }, floating });
        panel.frame = frame();
        safe(() => panel.instance.update?.(frame()));
        if (moved) safe(() => panel.instance.onMove?.(frame()));
        if (resized) safe(() => panel.instance.onResize?.(frame()));
      }
      panel.visible = true;
    }
    for (const box of old.values()) box.remove();
    for (const [id, panel] of mounted) if (!visible.has(id) && panel.visible) {
      panel.visible = false;
      panel.body.remove();
      safe(() => panel.instance.visibilityChanged?.(false));
    }
    const dividers = new Map([...root.querySelectorAll(':scope > .md-divider')].map(d => [d.dataset.split, d]));
    root.querySelector(':scope > .md-empty')?.remove();
    if (!visible.size) root.append(el('div', 'md-empty', emptyText));
    for (const [id, rect] of Object.entries(views.zoom ? {} : layout.dividers)) {
      const d = dividers.get(id) ?? el('div', 'md-divider');
      dividers.delete(id);
      d.dataset.split = id;
      d.dataset.axis = index.splits.get(id).axis;
      d.setAttribute('role', 'separator');
      d.setAttribute('aria-orientation', d.dataset.axis === 'horizontal' ? 'vertical' : 'horizontal');
      d.tabIndex = 0;
      place(d, rect);
      if (d.parentNode !== root) root.append(d);
    }
    for (const stale of dividers.values()) stale.remove();
    // Defer geometry reads until all group and divider writes are done.
    for (const strip of tabStrips) {
      const focusedTab = strip.contains(doc.activeElement) ? doc.activeElement.closest('.md-tab') : null;
      revealTab(strip, focusedTab ?? strip.querySelector('.md-tab[aria-pressed="true"]'));
    }
  }
  function cleanup() {
    disposed = true;
    views.dispose();
    observer?.disconnect(); gestures?.dispose();
    for (const [id, panel] of mounted) release(id, panel);
    root.remove();
  }
  const size = () => [Math.max(1, container.clientWidth), Math.max(1, container.clientHeight)];
  const [width, height] = size();
  api = createController({ ...options, width, height, render, capture, cleanup, allowClose, focus,
    connectView: update => { redraw = update; } });
  api.maximizedGroup = () => {
    if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
    return views.zoom;
  };
  api.maximizeGroup = id => {
    if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
    if (id !== null && !current.index.groups.get(id)?.active) return false;
    const changed = views.maximize(id);
    if (changed) root.focus({ preventScroll: true });
    return changed;
  };
  root.tabIndex = -1;
  views.attach();
  container.append(root);
  gestures = bindGestures({ root, api, safe, el, place, state: () => current, raise: box => { box.style.zIndex = String(++top); } });
  observer = new ResizeObserver(() => safe(() => api.resize(...size())));
  observer.observe(container);
  return api;
}
