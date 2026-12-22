import { createController, DockError } from './controller.js';
import { cloneJSON } from './metadata.js';
import { fit } from './float-geometry.js';
import { bindGestures, revealTab } from './interaction.js';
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
  function render(state, registry, reset, diagnostic) {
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
    current = state;
    root.querySelector(':scope > .md-menu')?.remove();
    const old = new Map([...root.querySelectorAll(':scope > .md-group')].map(n => [n.dataset.group, n]));
    const visible = new Set();
    const tabStrips = [];
    for (const [id, panel] of mounted) {
      if (reset === true || (reset && reset.has(id)) || !index.tabs.has(id) || index.tabs.get(id).item.closed || panel.component !== saved.panels[id].component) release(id, panel);
    }
    for (const [group, node] of index.groups) {
      const floating = Object.hasOwn(saved.floating, group);
      const rect = floating ? fit(saved.floating[group], state) : Object.hasOwn(layout.groups, group) ? layout.groups[group] : null;
      if (!node.active || !rect?.width || !rect.height) continue;
      const id = node.active, model = saved.panels[id];
      visible.add(id);
      const box = old.get(group) ?? el('section', 'md-group');
      old.delete(group);
      box.dataset.group = group;
      box.classList.toggle('md-float', floating);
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
          const button = el('button', 'md-tab', spec.title);
          button.dataset.tab = tab.id;
          button.setAttribute('aria-pressed', String(id === tab.id));
          button.title = spec.title;
          if (renderTab) safe(() => renderTab(button, { id: tab.id, ...structuredClone(spec) }));
          strip.append(button);
          if (focusedTab && (focusedTab.getAttribute('aria-pressed') === 'true' ? tab.id === id : tab.id === focusedTab.dataset.tab)) {
            tabToFocus = button;
          }
        }
        const toggle = el('button', 'md-float-toggle', floating ? '↙' : '↗');
        toggle.title = floating ? 'Dock group' : 'Float group';
        const close = el('button', 'md-close', '×');
        close.setAttribute('aria-label', `Close ${model.title}`);
        bar.append(toggle, close);
        if (previousBar) previousBar.replaceWith(bar); else box.append(bar);
        if (focusedTab) (tabToFocus ?? strip.querySelector('.md-tab[aria-pressed="true"]'))?.focus({ preventScroll: true });
        else if (focused === previousBar?.querySelector('.md-float-toggle')) toggle.focus({ preventScroll: true });
        else if (focused === previousBar?.querySelector('.md-close')) close.focus({ preventScroll: true });
      }
      const strip = box.firstElementChild.querySelector('.md-tab-strip');
      if (strip.childElementCount > 1) tabStrips.push(strip);
      let panel = mounted.get(id);
      if (box.lastChild !== box.firstChild && box.lastChild !== panel?.body) box.lastChild.remove();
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
      }
      if (panel.body.parentNode !== box) box.append(panel.body);
      if (!panel.visible) safe(() => panel.instance.visibilityChanged?.(true));
      const key = JSON.stringify([group, rect.x, rect.y, rect.width, rect.height, floating]);
      if (!panel.visible || panel.key !== key) safe(() => {
        panel.instance.update?.({ id, group, rect: { ...rect }, floating });
        panel.key = key;
      });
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
    for (const [id, rect] of Object.entries(layout.dividers)) {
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
    observer?.disconnect(); gestures?.dispose();
    for (const [id, panel] of mounted) release(id, panel);
    root.remove();
  }
  const size = () => [Math.max(1, container.clientWidth), Math.max(1, container.clientHeight)];
  const [width, height] = size();
  api = createController({ ...options, width, height, render, capture, cleanup });
  container.append(root);
  gestures = bindGestures({ root, api, safe, el, place, state: () => current, raise: box => { box.style.zIndex = String(++top); } });
  observer = new ResizeObserver(() => safe(() => api.resize(...size())));
  observer.observe(container);
  return api;
}
