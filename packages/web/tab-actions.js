import { tabMeta } from './metadata.js';

const tabSelector = ':scope > .md-group > .md-tabs > .md-tab-strip > .md-tab';
const overflowSelector = ':scope > .md-group > .md-tabs > .md-tab-overflow';
const editable = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="spinbutton"]';

export function decorateTabs({ bar, strip, group, state, el }) {
  const tabs = [...strip.children].filter(node => node.matches('.md-tab'));
  for (const tab of tabs) tab.classList.toggle('md-tab-pinned', tabMeta(state, tab.dataset.tab).pinned);
  // Stable partition of the DOM only. The engine's source slots are unchanged.
  if (tabs.some(tab => tab.classList.contains('md-tab-pinned'))) {
    strip.append(...tabs.filter(tab => tab.classList.contains('md-tab-pinned')),
      ...tabs.filter(tab => !tab.classList.contains('md-tab-pinned')));
  }
  if (tabs.length < 2) return;
  // Keep it in the flex row, not over the strip or existing group controls.
  const more = el('button', 'md-overflow md-tab-overflow', '⋯');
  more.dataset.group = group;
  more.title = 'More tabs';
  more.setAttribute('aria-label', 'More tabs');
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  bar.append(more);
}

export function bindTabActions({ root, api, state, el, apply, toggle, on, ownsControl, safe }) {
  const doc = root.ownerDocument;
  let popup;
  const own = target => target?.nodeType === 1 && ownsControl(target) && !target.isContentEditable && !target.closest(editable);
  const groupOf = node => node.closest('.md-group')?.dataset.group;
  const locked = (s, group) => s.doc.policies.locked.includes(group);
  const canClose = (s, group, id) => {
    const { pinned, closable } = tabMeta(s, id);
    return !locked(s, group) && !pinned && closable;
  };
  const groupTabs = (s, group) => s.index.groups.get(group)?.tabs;
  const consume = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  const liveTabs = group => [...root.querySelectorAll(tabSelector)].filter(tab => groupOf(tab) === group);
  const liveMore = group => [...root.querySelectorAll(overflowSelector)].find(node => node.dataset.group === group);

  function focusTab(group, id) {
    const tabs = liveTabs(group);
    const tab = tabs.find(node => node.dataset.tab === id) ?? tabs.find(node => node.getAttribute('aria-pressed') === 'true');
    if (!tab) return;
    tab.focus({ preventScroll: true });
    const strip = tab.parentElement;
    const bounds = strip.getBoundingClientRect(), rect = tab.getBoundingClientRect();
    if (rect.left < bounds.left) strip.scrollLeft += rect.left - bounds.left;
    else if (rect.right > bounds.right) strip.scrollLeft += rect.right - bounds.right;
  }

  function dismiss(restore = false) {
    if (!popup) return;
    const { menu, anchor, observer, restoreFocus } = popup;
    popup = null;
    observer.disconnect();
    menu.remove();
    if (anchor.matches('.md-tab-overflow')) anchor.setAttribute('aria-expanded', 'false');
    if (restore) restoreFocus();
  }

  function showMenu(anchor, kind, items, point, restoreFocus) {
    dismiss();
    const menu = el('div', `md-menu ${kind}`);
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', kind === 'md-tab-menu' ? 'Tab actions' : 'More tabs');
    menu.tabIndex = -1;
    const bounds = root.getBoundingClientRect(), target = anchor.getBoundingClientRect();
    const width = root.clientWidth, height = root.clientHeight;
    Object.assign(menu.style, { left: '0px', top: '0px', maxWidth: `${width}px`, maxHeight: `${height}px`, overflow: 'auto' });
    const buttons = items.map(({ label, disabled, checked, run, after }) => {
      const button = el('button', '', label);
      button.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemradio');
      if (checked !== undefined) button.setAttribute('aria-checked', String(checked));
      button.disabled = Boolean(disabled);
      button.tabIndex = -1;
      button.onclick = () => {
        if (popup?.menu !== menu) return;
        dismiss();
        run();
        (after ?? restoreFocus)();
      };
      return button;
    });
    menu.append(...buttons);
    menu.addEventListener('focusout', e => {
      if (popup?.menu === menu && !menu.contains(e.relatedTarget)) dismiss();
    });
    root.append(menu);
    // The SDK also removes .md-menu on redraw. Reset aria-expanded even when
    // the old bar survives a geometry-only render.
    const observer = new doc.defaultView.MutationObserver(() => {
      if (popup?.menu === menu && (!root.contains(menu) || !root.contains(anchor))) dismiss();
    });
    observer.observe(root, { childList: true });
    popup = { menu, anchor, restoreFocus, observer };
    if (anchor.matches('.md-tab-overflow')) anchor.setAttribute('aria-expanded', 'true');
    const originX = bounds.left + root.clientLeft, originY = bounds.top + root.clientTop;
    let top = (point?.y ?? target.bottom) - originY;
    if (kind === 'md-tab-overflow-menu') {
      const above = Math.max(0, target.top - originY);
      const below = Math.max(0, height - top);
      // Keep the bar clickable; a short host scrolls the list instead of
      // moving the popup back over the float, close and overflow buttons.
      if (menu.offsetHeight > below && above > below) {
        menu.style.maxHeight = `${above}px`;
        top = above - menu.offsetHeight;
      } else if (below > 0) menu.style.maxHeight = `${below}px`;
    }
    const x = Math.max(0, Math.min((point?.x ?? target.left) - originX, width - menu.offsetWidth));
    const y = Math.max(0, Math.min(top, height - menu.offsetHeight));
    Object.assign(menu.style, { left: `${x}px`, top: `${y}px` });
    focusItem(menu, buttons.find(button => button.getAttribute('aria-checked') === 'true') ?? buttons.find(button => !button.disabled) ?? menu);
  }

  function focusItem(menu, item) {
    item.focus({ preventScroll: true });
    const bounds = menu.getBoundingClientRect(), rect = item.getBoundingClientRect();
    if (rect.top < bounds.top) menu.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.top + menu.clientHeight) menu.scrollTop += rect.bottom - bounds.top - menu.clientHeight;
  }

  function context(tab, point) {
    const s = state(), id = tab.dataset.tab, group = groupOf(tab);
    const tabs = groupTabs(s, group);
    const open = tabs?.filter(t => !t.closed).map(t => t.id) ?? [];
    if (!open.includes(id)) return;
    const permitted = ids => ids.length > 0 && ids.every(peer => canClose(s, group, peer));
    const others = open.filter(peer => peer !== id);
    // A pinned tab may be on the left visually but on the right in the document.
    const visual = liveTabs(group).map(item => item.dataset.tab);
    const right = visual.slice(visual.indexOf(id) + 1);
    const sourceRight = open.slice(open.indexOf(id) + 1);
    const sameRight = sourceRight.length === right.length && right.every((peer, i) => peer === sourceRight[i]);
    const closable = open.filter(peer => canClose(s, group, peer));
    const isRail = Object.hasOwn(s.overlays, group) && s.overlays[group]?.mode === 'rail';
    const isMaximized = api.maximizedGroup?.() === group;
    const canMoveGroup = !locked(s, group) && tabs.every(t => {
      const { movable, groupMovable } = tabMeta(s, t.id);
      return movable && groupMovable;
    });
    const pinned = tabMeta(s, id).pinned;
    const permissions = s.doc.policies.permissions;
    const cmd = (label, type, disabled, fields = { id }) => ({ label, disabled, run: () => apply({ type, ...fields }) });
    showMenu(tab, 'md-tab-menu', [
      { label: 'Float / dock', disabled: !canMoveGroup || isRail, run: () => toggle(group) },
      { label: isMaximized ? 'Restore' : 'Maximize', disabled: typeof api.maximizeGroup !== 'function' || (!isMaximized && locked(s, group)),
        run: () => api.maximizeGroup(isMaximized ? null : group) },
      cmd(isRail ? 'Dock' : 'Auto hide', 'autoHide', !canMoveGroup, { id: group, value: !isRail }),
      cmd(pinned ? 'Unpin' : 'Pin', 'policies', locked(s, group), { value: { permissions: {
        ...permissions, [id]: { ...(Object.hasOwn(permissions, id) ? permissions[id] : {}), pinned: !pinned },
      } } }),
      // Scoped commands are atomic and resolve their targets in source order.
      cmd('Close Others', 'closeOthers', !permitted(others)),
      cmd('Close to the Right', sameRight ? 'closeRight' : 'closeMany', !permitted(right), sameRight ? { id } : { ids: right }),
      cmd('Close All', 'closeMany', !closable.length, { ids: closable }),
      cmd('Close', 'close', !canClose(s, group, id)),
    ], point, () => focusTab(group, id));
  }

  function overflow(anchor) {
    if (popup?.anchor === anchor) { dismiss(true); return; }
    const s = state(), group = anchor.dataset.group;
    const active = s.index.groups.get(group)?.active;
    const items = liveTabs(group).map(tab => {
      const id = tab.dataset.tab;
      return { label: s.doc.panels[id].title, checked: id === active, run: () => apply({ type: 'activate', id }), after: () => focusTab(group, id) };
    });
    if (items.length) showMenu(anchor, 'md-tab-overflow-menu', items, undefined, () => liveMore(group)?.focus({ preventScroll: true }));
  }

  function reorder(tab, direction) {
    const s = state(), id = tab.dataset.tab, group = groupOf(tab);
    const { pinned, movable } = tabMeta(s, id);
    if (locked(s, group) || pinned || !movable) return;
    const open = groupTabs(s, group)?.filter(t => !t.closed).map(t => t.id) ?? [];
    const current = open.indexOf(id);
    if (current < 0) return;
    for (let index = current + direction; index >= 0 && index < open.length; index += direction) {
      if (!tabMeta(s, open[index]).pinned) {
        apply({ type: 'reorder', id, index });
        focusTab(group, id);
        return;
      }
    }
  }

  on(doc, 'pointerdown', e => {
    if (!popup || popup.menu.contains(e.target)) return;
    if (!popup.anchor.contains(e.target)) dismiss();
    else if (e.button === 0 && popup.anchor.matches('.md-tab-overflow')) {
      // Let the click toggle it instead of blurring and reopening it.
      e.preventDefault();
    }
  });
  on(root, 'click', e => {
    if (!own(e.target)) return;
    const more = e.target.closest('.md-tab-overflow');
    if (more) overflow(more);
  });
  on(root, 'contextmenu', e => {
    if (!own(e.target)) return;
    const tab = e.target.closest('.md-tab');
    if (!tab) return;
    consume(e);
    context(tab, e.button === 2 ? { x: e.clientX, y: e.clientY } : undefined);
  });
  on(root, 'mousedown', e => {
    // Suppress the browser's middle-button autoscroll only over SDK tabs.
    if (e.button === 1 && own(e.target) && e.target.closest('.md-tab')) e.preventDefault();
  });
  on(root, 'auxclick', e => {
    if (e.button !== 1 || !own(e.target)) return;
    const tab = e.target.closest('.md-tab');
    if (!tab) return;
    consume(e);
    const s = state(), id = tab.dataset.tab, group = groupOf(tab);
    if (canClose(s, group, id)) apply({ type: 'close', id });
  });
  // Register before bindGestures' keydown. Leave unmodified tab and divider
  // arrows unclaimed so existing navigation and resizing still work.
  on(root, 'keydown', e => {
    if (e.defaultPrevented || e.isComposing || !own(e.target)) return;
    const tab = e.target.closest('.md-tab');
    const menu = popup?.menu;
    if (menu?.contains(e.target)) {
      if (e.key === 'Escape') { consume(e); dismiss(true); return; }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        consume(e);
        const items = [...menu.children].filter(button => !button.disabled);
        if (!items.length) return;
        const index = items.indexOf(e.target);
        let next;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = items.length - 1;
        else if (e.key === 'ArrowDown') next = (index + 1) % items.length;
        else next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
        focusItem(menu, items[next]);
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'z' || (key === 'y' && !e.shiftKey)) {
        consume(e);
        if (menu?.contains(e.target)) dismiss(true);
        safe(() => key === 'y' || e.shiftKey ? api.redo() : api.undo());
      }
      return;
    }
    if (e.altKey) return;
    if (tab && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      consume(e); context(tab);
    } else if (tab && e.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      consume(e);
      reorder(tab, e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
    }
  });
}
