// Only adapters created by this module may participate in a paired transaction.
const participants = new WeakMap();

function paired(source, destination, operation) {
  const a = participants.get(source), b = participants.get(destination);
  if (!b || a === b) throw new TypeError('Expected a different MoonDock host');
  a.enter();
  try {
    b.enter();
    try { return operation(a, b); } finally { b.leave(); }
  } finally { a.leave(); }
}

// Publish both snapshots before invoking any renderer. A receipt may undo only
// the latest transaction; never overwrite an intervening edit in either host.
function transfer(source, destination, id, target, index) {
  return paired(source, destination, (a, b) => {
    const before = [a.read(), b.read()];
    const result = a.send({ type: 'transfer', id, target, index,
      destination: { ...before[1].input, action: { type: 'solve' } } });
    if (result.error) return result;
    if (!result.source?.workspace || !result.destination?.workspace) throw new Error('Invalid transfer response');
    const rules = before[0].input.permissions;
    const policy = rules && Object.hasOwn(rules, id) ? { [id]: rules[id] } : {};
    const after = [a.prepare(result.source), b.prepare(result.destination)];
    after[0].input.permissions = { ...rules };
    delete after[0].input.permissions[id];
    const destinationRules = before[1].input.permissions;
    after[1].input.permissions = { ...destinationRules };
    if (Object.hasOwn(policy, id)) {
      const overrides = destinationRules && Object.hasOwn(destinationRules, id) ? destinationRules[id] : {};
      after[1].input.permissions = { ...destinationRules, [id]: { ...policy[id], ...overrides } };
    }
    let applied = false;
    function swap(left, right, forward) {
      const expected = applied ? after : before;
      if (applied === forward || left.read().view !== expected[0].view || right.read().view !== expected[1].view) {
        throw new Error('Stale transfer');
      }
      const [from, to] = forward ? [left, right] : [right, left];
      const payload = from.capture(id);
      const next = forward ? after : before;
      left.install(next[0]);
      right.install(next[1]);
      applied = forward;
      from.render();
      to.render(id, payload);
    }
    swap(a, b, true);
    return {
      undo: () => paired(source, destination, (left, right) => swap(left, right, false)),
      redo: () => paired(source, destination, (left, right) => swap(left, right, true)),
    };
  });
}

// Synchronous adapter. The host owns panel content; the bridge owns geometry.
export function createHost({ dispatch, mount, onError = console.error, ...initial }) {
  if (typeof dispatch !== 'function' || typeof mount !== 'function') {
    throw new TypeError('dispatch and mount are required');
  }
  const panels = new Map();
  const frames = new Map();
  const pending = new Map();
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

  function reconcile({ workspace, groups }, forceId) {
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
    for (const id of pending.keys()) if (!open.has(id)) pending.delete(id);
    for (const [id, panel] of panels) {
      if (!open.has(id)) {
        panels.delete(id);
        frames.delete(id);
        notify(() => panel.dispose(), id);
      }
    }
    for (const [id, frame] of open) {
      if (!panels.has(id) && frame.rect) {
        const panel = notify(() => {
          const instance = mount(id, pending.get(id));
          if (typeof instance?.update !== 'function' || typeof instance.dispose !== 'function') {
            throw new TypeError('mount must return { update, dispose }');
          }
          return instance;
        }, id);
        if (panel) { panels.set(id, panel); pending.delete(id); }
      }
      if (!panels.has(id)) continue;
      const previous = frames.get(id);
      if (id !== forceId && previous && previous.group === frame.group && !!previous.rect === !!frame.rect &&
        ['x', 'y', 'width', 'height'].every(key => previous.rect?.[key] === frame.rect?.[key])) continue;
      notify(() => {
        const panel = panels.get(id);
        const visible = !!frame.rect;
        if (visible !== !!previous?.rect) panel.visibilityChanged?.(visible);
        panel.update({ ...frame, rect: frame.rect && { ...frame.rect } });
        frames.set(id, frame);
      }, id);
    }
  }

  function enter() {
    if (disposed || busy) throw new Error(disposed ? 'Host disposed' : 'Reentrant host operation');
    busy = true;
  }

  function apply(action, changes = {}) {
    if (action.type === 'transfer') throw new Error('Use transferTo for paired edits');
    enter();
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
  const host = {
    transferTo: (destination, id, group, index = 0) => transfer(host, destination, id, group, index),
    refresh(id) {
      enter();
      try { reconcile(view, id); } finally { busy = false; }
    },
    snapshot: () => structuredClone(view),
    run: action => apply(action),
    resize: (width, height) => apply({ type: 'solve' }, { width, height }),
    dispose() {
      if (disposed) return;
      if (busy) throw new Error('Reentrant host operation');
      disposed = true;
      for (const [id, panel] of panels) notify(() => panel.dispose(), id);
      panels.clear();
      pending.clear();
      frames.clear();
    },
  };
  participants.set(host, {
    enter, leave() { busy = false; },
    read: () => ({ input, view }),
    send: action => JSON.parse(dispatch(JSON.stringify({ ...input, action }))),
    prepare: result => ({ view: result, input: { ...input, workspace: result.workspace, previous: result.hidden } }),
    capture: id => structuredClone(panels.get(id)?.save?.() ?? pending.get(id)),
    install(next) { ({ input, view } = next); },
    render(id, payload) {
      if (id !== undefined) pending.set(id, payload);
      reconcile(view);
    },
  });
  return host;
}
