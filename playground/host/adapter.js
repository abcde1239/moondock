// Synchronous adapter. The host owns panel content; the bridge owns geometry.
export function createHost({ dispatch, mount, onError = console.error, ...initial }) {
  if (typeof dispatch !== 'function' || typeof mount !== 'function') {
    throw new TypeError('dispatch and mount are required');
  }
  const panels = new Map();
  let input = structuredClone({ divider: 6, priorities: {}, previous: [], ...initial });
  let view;
  let busy = false;
  let disposed = false;

  function notify(callback, id) {
    try { return callback(); }
    catch (error) {
      try { onError(error, id); } catch { /* Isolate the diagnostic hook too. */ }
    }
  }

  function reconcile({ workspace, groups }) {
    const open = new Map();
    function visit(node) {
      if (!node) return;
      if (node.type === 'split') {
        visit(node.first);
        visit(node.second);
        return;
      }
      const rect = Object.hasOwn(groups, node.id) ? groups[node.id] : null;
      for (const tab of node.tabs) {
        if (tab.closed) continue;
        const visible = node.active === tab.id && !!rect && rect.width > 0 && rect.height > 0;
        open.set(tab.id, { id: tab.id, group: node.id, rect: visible ? { ...rect } : null });
      }
    }
    visit(workspace.root);
    for (const [id, panel] of panels) {
      if (!open.has(id)) {
        panels.delete(id);
        notify(() => panel.dispose(), id);
      }
    }
    for (const [id, frame] of open) {
      if (!panels.has(id) && frame.rect) {
        const panel = notify(() => {
          const instance = mount(id);
          if (typeof instance?.update !== 'function' || typeof instance.dispose !== 'function') {
            throw new TypeError('mount must return { update, dispose }');
          }
          return instance;
        }, id);
        if (panel) panels.set(id, panel);
      }
      if (panels.has(id)) notify(() => panels.get(id).update(frame), id);
    }
  }

  function apply(action, changes = {}) {
    if (disposed || busy) throw new Error(disposed ? 'Host disposed' : 'Reentrant host operation');
    busy = true;
    try {
      const candidate = { ...input, ...changes };
      const result = JSON.parse(dispatch(JSON.stringify({ ...candidate, action })));
      if (result.error || action.type === 'preview' || action.type === 'previewTo') return result;
      input = { ...candidate, workspace: result.workspace, previous: result.hidden };
      view = result;
      reconcile(view);
      return structuredClone(view);
    } finally { busy = false; }
  }

  const first = apply({ type: 'solve' });
  if (first.error) throw new Error(first.error);
  return {
    snapshot: () => structuredClone(view),
    run: action => apply(action),
    resize: (width, height) => apply({ type: 'solve' }, { width, height }),
    dispose() {
      if (disposed) return;
      if (busy) throw new Error('Reentrant host operation');
      disposed = true;
      for (const [id, panel] of panels) notify(() => panel.dispose(), id);
      panels.clear();
    },
  };
}
