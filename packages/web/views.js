// A rail is persisted as a manual exclusion. Zoom and the open drawer are
// transient view choices: neither edits split ratios nor creates history.
export function createViews(root, el, redraw) {
  let zoom = null, drawer = null;
  const rail = el('div', 'md-rail');
  rail.setAttribute('aria-label', 'Auto-hidden groups');
  function select(nextZoom, nextDrawer) {
    if (zoom === nextZoom && drawer === nextDrawer) return false;
    redraw(() => { zoom = nextZoom; drawer = nextDrawer; });
    return true;
  }
  function sync(state, reset) {
    const { index, overlays, doc } = state;
    if (reset || !index.groups.get(zoom)?.active) zoom = null;
    if (reset || !index.groups.get(drawer)?.active || !Object.hasOwn(overlays, drawer) || overlays[drawer].mode !== 'rail') drawer = null;
    rail.replaceChildren();
    if (!zoom) for (const [id, overlay] of Object.entries(overlays)) {
      const active = index.groups.get(id)?.active;
      if (overlay.mode !== 'rail' || !active) continue;
      const button = el('button', 'md-rail-tab', doc.panels[active].title);
      button.dataset.rail = id;
      button.setAttribute('aria-expanded', String(id === drawer));
      button.onclick = () => {
        select(null, id === drawer ? null : id);
        root.focus({ preventScroll: true });
      };
      rail.append(button);
    }
    if (!rail.childElementCount) rail.remove();
    else if (!rail.parentNode) root.append(rail);
  }
  function dismiss(event) {
    if (drawer && !rail.contains(event.target) && !event.target.closest?.('.md-drawer, .md-menu')) select(null, null);
  }
  const doc = root.ownerDocument;
  function escape(event) {
    if (event.key === 'Escape' && (zoom || drawer) && root.contains(event.target) && event.target.closest('.moondock') === root) select(null, null);
  }
  return {
    sync,
    attach() {
      doc.addEventListener('pointerdown', dismiss, true);
      doc.addEventListener('keydown', escape);
    },
    dispose() {
      doc.removeEventListener('pointerdown', dismiss, true);
      doc.removeEventListener('keydown', escape);
    },
    get zoom() { return zoom; },
    get drawer() { return drawer; },
    maximize: id => select(id, null),
    reveal: id => select(null, id),
    rect(id, state, overlay) {
      if (zoom) return id === zoom ? { x: 0, y: 0, width: state.width, height: state.height } : null;
      if (drawer !== id) return null;
      const margin = Math.min(28, Math.max(0, state.width - 1));
      const width = Math.min(state.width - margin, overlay.width);
      return { x: state.width - width - margin, y: 0, width, height: state.height };
    },
  };
}
