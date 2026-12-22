import { button, element } from './dom.js';
import { groupName, TAB_INFO, tabName } from './fixtures.js';
import { tabMeta } from './metadata.js';
import { tabLocked } from './model.js';

let popup;
let observer;

export function tabPresentation(state, id) {
  const meta = tabMeta(state, id);
  return {
    ...meta, title: meta.title.trim() ? meta.title : tabName(id),
    icon: meta.icon.trim() ? meta.icon : TAB_INFO.get(id)?.[1] ?? '◇',
  };
}

export function canCloseTab(state, id) {
  const { pinned, closable } = tabMeta(state, id);
  return !tabLocked(state, id) && !pinned && closable;
}

export function appendTabLabel(control, { title, icon, dirty, pinned }) {
  const mark = (cls, text) => {
    const node = element('span', cls, text);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };
  control.append(mark('tab-icon', icon), element('span', 'tab-title', title));
  if (pinned) control.append(mark('tab-pin', '◆'));
  if (dirty) control.append(mark('tab-dirty', '●'));
}

export function tabDescription({ title, dirty, pinned }) {
  return `${title}${pinned ? ' · 已固定' : ''}${dirty ? ' · 未保存' : ''}`;
}

function closePopup(restore = false) {
  if (!popup) return;
  const { anchor, menu, listeners } = popup;
  popup = undefined;
  listeners.abort();
  anchor.setAttribute('aria-expanded', 'false');
  menu.remove();
  if (restore) anchor.focus({ preventScroll: true });
}

// Owners replace strips during render, including divider previews. Tear down both
// the detached popup and observations before replacing their DOM.
export function disposeTabStrips(root) {
  if (popup && root.contains(popup.anchor)) closePopup(popup.menu.contains(root.ownerDocument.activeElement));
  if (observer) for (const strip of root.querySelectorAll('.tab-strip')) observer.unobserve(strip);
}

export function tabPopupContains(target, owner) {
  return !!popup && (!owner || owner.contains(popup.anchor)) && popup.menu.contains(target);
}

function showPopup(anchor, style, label, items, point, initial) {
  closePopup();
  const doc = anchor.ownerDocument;
  const win = doc.defaultView;
  const menu = element('div', `tab-popup ${style}`);
  menu.setAttribute('role', 'menu');
  menu.tabIndex = -1;
  menu.setAttribute('aria-label', label);
  const listeners = new AbortController();
  popup = { anchor, menu, listeners };
  anchor.setAttribute('aria-expanded', 'true');
  const enabled = [];
  let activeItem;
  for (const item of items) {
    const control = button(item.className || '', item.label);
    if (item.id !== undefined) control.dataset.tabId = item.id;
    if (item.action) control.dataset.action = item.action;
    if (item.meta) {
      appendTabLabel(control, item.meta);
      control.setAttribute('aria-label', tabDescription(item.meta));
      control.title = tabDescription(item.meta);
    }
    control.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
    if (item.checked !== undefined) control.setAttribute('aria-checked', String(item.checked));
    control.tabIndex = -1;
    control.disabled = Boolean(item.disabled);
    if (!control.disabled) enabled.push(control);
    if (initial && item.id === initial) activeItem = control;
    control.addEventListener('click', () => {
      closePopup(true);
      item.run();
    });
    menu.append(control);
  }
  doc.body.append(menu);
  const box = anchor.getBoundingClientRect();
  const width = doc.documentElement.clientWidth;
  const height = doc.documentElement.clientHeight;
  const x = point?.x ?? box.left;
  const y = point?.y ?? box.bottom;
  const left = Math.max(6, Math.min(x, width - menu.offsetWidth - 6));
  const top = Math.max(6, Math.min(!point && y + menu.offsetHeight > height ? box.top - menu.offsetHeight : y,
    height - menu.offsetHeight - 6));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  function focusItem(control) {
    control?.focus({ preventScroll: true });
    if (!control) return;
    const item = control.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    if (item.top < bounds.top) menu.scrollTop += item.top - bounds.top;
    if (item.bottom > bounds.bottom) menu.scrollTop += item.bottom - bounds.bottom;
  }
  menu.addEventListener('keydown', (event) => {
    const index = enabled.indexOf(doc.activeElement);
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        closePopup(true);
        return;
      case 'Tab':
        // Resume the page tab order from the trigger, not from the body portal.
        closePopup(true);
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        if (enabled.length) focusItem(enabled[(index + offset + enabled.length) % enabled.length]);
        break;
      }
      case 'Home': focusItem(enabled[0]); break;
      case 'End': focusItem(enabled.at(-1)); break;
      default: return;
    }
    event.preventDefault();
  });
  const capture = { capture: true, signal: listeners.signal };
  doc.addEventListener('pointerdown', (event) => {
    if (!menu.contains(event.target) && !anchor.contains(event.target)) closePopup();
  }, capture);
  menu.addEventListener('focusout', (event) => {
    // During native mouse focus transitions, activeElement may still be Body.
    // relatedTarget is the destination, including a different menu item.
    if (popup?.menu === menu && !menu.contains(event.relatedTarget)) closePopup();
  });
  win.addEventListener('scroll', (event) => {
    if (event.target instanceof win.Node && menu.contains(event.target)) return;
    const current = anchor.getBoundingClientRect();
    if (current.left !== box.left || current.top !== box.top) closePopup(true);
  }, capture);
  win.addEventListener('resize', () => closePopup(true), { signal: listeners.signal });
  // Element blur reaches Window during capture. Opening the menu deliberately
  // blurs its trigger, so only observe a blur dispatched on Window itself.
  win.addEventListener('blur', () => closePopup(), { signal: listeners.signal });
  focusItem(activeItem ?? enabled[0] ?? menu);
}

export function revealTabControl(control) {
  const item = control?.closest('.tab-item');
  const lane = item?.closest('.tab-lane');
  if (!lane) return;
  const { left, right } = item.getBoundingClientRect();
  const start = lane.getBoundingClientRect().left + lane.clientLeft;
  if (left < start || right - left > lane.clientWidth) lane.scrollLeft += Math.round(left - start);
  else if (right > start + lane.clientWidth) lane.scrollLeft += Math.ceil(right - start - lane.clientWidth);
}

function adjacentTab(control, offset) {
  const tabs = [...control.closest('.tab-lane').querySelectorAll('.tab-select, .overlay-tab')];
  const next = tabs[(tabs.indexOf(control) + offset + tabs.length) % tabs.length];
  return next?.dataset.tabId;
}

export function createTabStrip({ state, group, locked, apply, activate, focusTab, overlay = false }) {
  const bar = element('div', `tab-strip ${overlay ? 'overlay-tabs' : 'tabbar'}`);
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', `${groupName(group.id)}的标签`);
  const lane = element('div', 'tab-lane');
  const entries = group.tabs.filter(({ closed }) => !closed).map(({ id }) => ({ id, meta: tabPresentation(state, id) }));
  const ordered = [...entries.filter(({ meta }) => meta.pinned), ...entries.filter(({ meta }) => !meta.pinned)];
  const closable = locked ? [] : entries.filter(({ meta }) => meta.closable && !meta.pinned).map(({ id }) => id);
  for (const { id, meta } of ordered) {
    const active = id === group.active;
    const item = element('div', `tab-item${active ? ' is-active' : ''}`);
    item.dataset.tabId = id;
    item.toggleAttribute('data-pinned', meta.pinned);
    const description = tabDescription(meta);
    const control = button(overlay ? 'overlay-tab' : 'tab-select', undefined, `激活 ${description}`);
    control.dataset.tabId = id;
    control.setAttribute('aria-pressed', String(active));
    control.setAttribute('aria-haspopup', 'menu');
    control.setAttribute('aria-expanded', 'false');
    appendTabLabel(control, meta);
    if (overlay) {
      control.dataset.control = 'tab';
      control.dataset.id = id;
      control.toggleAttribute('data-draggable', state.overlays[group.id]?.mode === 'float' && !locked && meta.movable && state.maximizedFloat == null);
      control.dataset.overlayFocus = JSON.stringify(['tab', group.id, id]);
      control.title = description;
      control.addEventListener('click', () => activate(id));
      control.addEventListener('keydown', (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (!offset) return;
        event.preventDefault();
        const next = adjacentTab(control, offset);
        if (next && next !== id && activate(next)) focusTab(next);
      });
    } else {
      control.dataset.control = 'tab';
      control.dataset.id = id;
      const draggable = !locked && meta.movable && state.maximizedGroup === null;
      control.toggleAttribute('data-draggable', draggable);
      control.title = `${description} · ${draggable ? '点击激活，拖动停靠' : '点击激活'}`;
    }

    const close = button('tab-close', '×', `关闭 ${meta.title}`);
    close.dataset.id = id;
    close.disabled = locked || meta.pinned || !meta.closable;
    close.title = locked ? '该组已锁定，不能关闭标签' : meta.pinned ? '已固定，不能关闭标签'
      : !meta.closable ? '此标签不允许关闭' : `关闭 ${meta.title}`;
    if (overlay) {
      close.dataset.overlayFocus = JSON.stringify(['close', group.id, id]);
      close.addEventListener('click', () => apply({ type: 'close', id }));
    } else close.dataset.control = 'close';
    item.append(control, close);
    lane.append(item);

    function context(point) {
      if (bar.closest('.surface')?.dataset.drag) return;
      const batch = (action, label, ids) => ({ action, label, disabled: ids.length === 0,
        run: () => apply({ type: 'closeMany', ids }) });
      showPopup(control, 'tab-context-menu', `${meta.title}的标签操作`, [
        { action: 'pin', label: meta.pinned ? '取消固定标签' : '固定标签', disabled: locked,
          run: () => apply({ type: 'metadata', id, patch: { pinned: !meta.pinned } }) },
        batch('close', '关闭当前标签', close.disabled ? [] : [id]),
        batch('close-others', '关闭其他标签', closable.filter((candidate) => candidate !== id)),
        batch('close-all', '关闭全部标签', closable),
      ], point);
    }
    item.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (event.button === 2) context({ x: event.clientX, y: event.clientY });
      else context();
    });
    control.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        context();
      }
    });
  }

  const overflow = button('tab-overflow', '⋯', '更多标签');
  overflow.hidden = true;
  overflow.title = '更多标签';
  overflow.setAttribute('aria-haspopup', 'menu');
  overflow.setAttribute('aria-expanded', 'false');
  if (overlay) overflow.dataset.overlayFocus = JSON.stringify(['overflow', group.id]);
  else {
    overflow.dataset.control = 'tab-overflow';
    overflow.dataset.id = group.id;
  }
  overflow.addEventListener('pointerdown', (event) => {
    if (popup?.anchor === overflow) event.preventDefault();
  });
  overflow.addEventListener('click', () => {
    if (popup?.anchor === overflow) {
      closePopup(true);
      return;
    }
    showPopup(overflow, 'tab-overflow-menu', `${groupName(group.id)}的全部标签`, ordered.map(({ id, meta }) => ({
      id, meta, className: 'tab-overflow-option', checked: id === group.active,
      run: () => { if (activate(id)) focusTab(id); },
    })), undefined, group.active);
  });
  bar.append(lane, overflow);
  if ((!overlay || state.overlays[group.id]?.mode === 'float') && !locked && state.maximizedFloat == null && state.maximizedGroup === null && group.tabs.every(tab => {
    const meta = tabMeta(state, tab.id);
    return meta.movable && meta.groupMovable;
  })) {
    const grip = element('span', 'group-grip', '⠿');
    grip.dataset.control = 'group';
    grip.dataset.id = group.id;
    grip.title = '拖动整组 · 拖至工作区外沿可跨组停靠 · Shift 拖到边缘可停靠到父级';
    bar.append(grip);
  }
  observer ??= new ResizeObserver((records) => {
    for (const { target } of records) {
      const [scroll, more] = target.children;
      // Compare to the full strip to avoid the overflow button creating its own overflow.
      const hidden = scroll.scrollWidth <= target.clientWidth - (target.querySelector('.group-grip')?.offsetWidth ?? 0);
      if (hidden && popup?.anchor === more) closePopup();
      more.hidden = hidden;
    }
  });
  if (ordered.length > 1) observer.observe(bar);
  return bar;
}
