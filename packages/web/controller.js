import { floatPlan } from './float-plan.js';
import { createClient } from './client.js';
import { check, emptyDocument, panelDefinition, panelPatch, prune, readDocument, validateDocument } from './document.js';
import { diffEvents } from './events.js';
import { indexWorkspace, int, rectValue, withRatio } from './model.js';
import { sameJSON } from './metadata.js';

export class DockError extends Error {
  constructor(code, message, cause, reason) {
    super(message, { cause });
    this.name = 'DockError';
    this.code = code;
    if (reason) this.reason = reason;
  }
}

const edits = new Set(['activate', 'close', 'closeMany', 'closeOthers', 'closeRight', 'remove', 'reopen', 'move', 'reorder', 'ratio',
  'equalize', 'equalizeSubtree', 'minimum', 'merge', 'swap', 'drag', 'dockTo', 'splitTab']);
const solve = { type: 'solve' };
const geometry = { ...solve, geometryOnly: true };
const eventNames = { added: 'panelAdded', removed: 'panelRemoved', moved: 'panelMoved', activated: 'panelActivated',
  closed: 'panelClosed', reopened: 'panelReopened', layout: 'layoutChanged', metadata: 'policyChanged' };

function presentationChanged(before, after) {
  return before.title !== after.title || before.icon !== after.icon || before.dirty !== after.dirty;
}

function* updatedPanels(before, after) {
  if (before === after) return;
  for (const id of Object.keys(after)) {
    if (Object.hasOwn(before, id) && before[id].component === after[id].component &&
      presentationChanged(before[id], after[id])) yield id;
  }
}

function changes(before, after, action) {
  const events = diffEvents(before, after, action, { explicitPositions: true }).map(e => ({ ...e, type: eventNames[e.type] ?? e.type }));
  for (const id of updatedPanels(before.doc.panels, after.doc.panels)) {
    events.push({ type: 'panelUpdated', id, group: after.index.tabs.get(id).group.id, action });
  }
  if (before.doc.preferences.theme !== after.doc.preferences.theme) events.push({ type: 'themeChanged', action, theme: after.doc.preferences.theme });
  if (!sameJSON(before.doc.policies, after.doc.policies)) events.push({ type: 'policiesChanged', action });
  for (const id of new Set([...before.index.groups.keys(), ...after.index.groups.keys()])) {
    const a = before.index.groups.has(id), b = after.index.groups.has(id);
    if (a !== b) events.push({ type: b ? 'groupCreated' : 'groupRemoved', id, action });
    if (!sameJSON(Object.hasOwn(before.overlays, id) ? before.overlays[id] : null, Object.hasOwn(after.overlays, id) ? after.overlays[id] : null)) events.push({ type: 'floatingChanged', id, action });
    const active = s => {
      const rect = Object.hasOwn(s.layout.groups, id) && s.layout.groups[id];
      return (rect?.width && rect?.height || (Object.hasOwn(s.overlays, id) && s.overlays[id].mode === 'float')) ? s.index.groups.get(id)?.active : null;
    };
    const prev = active(before), next = active(after);
    if (prev !== next) {
      if (prev) events.push({ type: 'visibilityChanged', id: prev, group: id, visible: false, action });
      if (next) events.push({ type: 'visibilityChanged', id: next, group: id, visible: true, action });
    }
  }
  events.push({ type: 'transactionCommitted', action });
  return events;
}

export function createController({ dispatch, width = 960, height = 600, divider = 6, theme = 'dark', historyLimit = 50,
  onError = console.error, render = () => {}, capture = () => {}, cleanup = () => {}, allowClose = () => true, focus, connectView }) {
  if (typeof dispatch !== 'function') throw new DockError('INVALID', 'Expected dispatch from engine.js; pass { dispatch }');
  if (typeof onError !== 'function') throw new DockError('INVALID', 'onError must be a function');
  if (!int(historyLimit, 0, 1000)) throw new DockError('INVALID', 'historyLimit must be an integer from 0 to 1000');
  if (!int(divider, 1, 32)) throw new DockError('INVALID', 'divider must be an integer from 1 to 32 pixels');
  if (!['light', 'dark'].includes(theme)) throw new DockError('INVALID', 'theme must be light or dark');
  const request = createClient(dispatch, { immutableLayout: true }), registry = new Map(), listeners = new Set(), past = [], future = [];
  let busy = false, disposed = false;
  function report(error) { try { onError(error); } catch { /* diagnostic hooks never abort commits */ } }
  function guard(callback) {
    if (disposed || busy) throw new DockError(disposed ? 'DISPOSED' : 'BUSY', disposed ? 'Dock disposed' : 'Reentrant operation');
    busy = true;
    try { return callback(); }
    catch (error) {
      if (error instanceof DockError) throw error;
      throw new DockError('INVALID', error?.message ?? String(error), error);
    } finally { busy = false; }
  }
  function project(doc, action = solve, previous = [], viewport = { width, height }, patchRatio) {
    if (!int(viewport.width, 1, 2147483647) || !int(viewport.height, 1, 2147483647)) {
      throw new DockError('INVALID', 'Viewport width and height must be positive 32-bit integers in pixels');
    }
    const p = doc.policies;
    // Reserve the rail in the solver, so it cannot cover a docked close button.
    const rail = Object.values(doc.floating).some(item => item.mode === 'rail');
    const available = rail ? Math.max(1, viewport.width - 28) : viewport.width;
    const result = request({ ...action, diagnostics: true }, { ...viewport, width: available, ...p, patchRatio, workspace: doc.layout, manual: [], hidden: previous,
      metadata: p.permissions, overlays: doc.floating, divider: doc.preferences.divider });
    if (result.error) throw new DockError('ENGINE', result.error, undefined, result.reason);
    return result;
  }
  function state(doc, layout, viewport = { width, height }, index = validateDocument(doc, registry)) {
    return { ...viewport, doc, layout, index, workspace: doc.layout,
      hidden: layout.hidden, overlays: doc.floating, metadata: doc.policies.permissions, dividerLocks: doc.policies.dividerLocks };
  }
  const initial = emptyDocument(theme, divider);
  let current = state(initial, project(initial));
  // Internal snapshots share immutable layout and panel records. Only mounted
  // components with save hooks need replacement records. Public snapshots copy.
  function save() {
    const doc = current.doc;
    let panels = doc.panels;
    try {
      capture((id, data) => {
        if (panels === doc.panels) panels = { ...panels };
        panels[id] = { ...panels[id], data };
      });
    } catch (error) { throw new DockError('SAVE', 'Panel save failed; check that save() returns synchronous JSON data', error); }
    return panels === doc.panels ? doc : { ...doc, panels };
  }
  function draw(reset = false, action) {
    try { render(current, registry, reset, report, action); } catch (error) { report(error); }
  }
  function publish(next, action, reset = false) {
    const previous = current;
    current = next;
    width = next.width; height = next.height;
    draw(reset, action);
    if (listeners.size) {
      const subscriptions = [...listeners];
      for (const event of changes(previous, next, action)) {
        for (const callback of subscriptions) {
          try { callback(Object.freeze(event)); } catch (error) { report(error); }
        }
      }
    }
    return true;
  }
  function remember(doc) {
    if (historyLimit) { past.push(doc); if (past.length > historyLimit) past.shift(); }
    future.length = 0;
  }
  function indexOf(doc) {
    return doc.layout === current.workspace ? current.index : indexWorkspace(doc.layout);
  }
  function step(doc, command, previous) {
    const hidden = previous.hidden;
    const { type, id } = command;
    let action = command;
    if (type === 'add' || type === 'splitGroup') {
      check(!Object.hasOwn(doc.panels, id), `Duplicate panel: ${id}`);
      check(registry.has(command.component), `Unknown component: ${command.component}. Call registerPanel before adding a panel.`);
      doc.panels = { ...doc.panels, [id]: panelDefinition(command) };
      const { component, title, icon, dirty, data, ...fields } = command;
      action = { width: 120, height: 80, group: 'main', ratio: 5000, ...fields };
    } else if (type === 'floatDrop') {
      const plan = floatPlan(state(doc, previous), command);
      action = plan.action;
      doc.floating = plan.candidate.overlays;
    } else if (type === 'autoHide') {
      check(typeof command.value === 'boolean', 'Expected a boolean autoHide value');
      check(indexOf(doc).groups.get(id)?.active, 'Unknown or closed group');
      const old = Object.hasOwn(doc.floating, id) ? doc.floating[id] : null;
      if ((old?.mode === 'rail') === command.value) return previous;
      if (command.value) {
        const rect = old ?? (Object.hasOwn(previous.groups, id) ? previous.groups[id] : null);
        const rail = { mode: 'rail', x: 0, y: 0, width: rect?.width || 320, height: rect?.height || height };
        doc.floating = { ...doc.floating, [id]: rail };
      } else {
        doc.floating = { ...doc.floating };
        delete doc.floating[id];
      }
      // Both directions require the same group permissions as detaching a float.
      action = { type: 'floatEdit', sourceKind: 'group', id, placement: 'detach', target: id };
    } else if (type === 'float') {
      if (command.rect === null && doc.policies.locked.includes(id)) throw new DockError('ENGINE', 'Locked group', undefined, 'POLICY');
      const group = indexOf(doc).groups.get(id);
      check(group?.active, 'Unknown or closed group');
      if (command.rect === null) {
        doc.floating = { ...doc.floating };
        delete doc.floating[id];
      }
      else {
        check(rectValue(command.rect) && command.rect.width && command.rect.height, 'Invalid rectangle');
        doc.floating = { ...doc.floating, [id]: { ...command.rect, mode: 'float' } };
        action = { type: 'floatEdit', sourceKind: 'group', id, placement: 'detach', target: id };
      }
      if (command.rect === null) action = { type: 'floatEdit', sourceKind: 'group', id, placement: 'detach', target: id };
    } else if (type === 'ratio') {
      const ratio = command.ratio;
      const result = project(doc, { type, id, ratio, geometryOnly: true }, hidden, undefined,
        () => withRatio(doc.layout, indexOf(doc), id, ratio));
      doc.layout = result.workspace;
      return result;
    } else if (type === 'updatePanel') {
      check(typeof id === 'string' && Object.hasOwn(doc.panels, id), `Unknown panel: ${id}`);
      const previousPanel = doc.panels[id], revised = { ...previousPanel, ...panelPatch(command.patch) };
      if (presentationChanged(previousPanel, revised)) doc.panels = { ...doc.panels, [id]: revised };
      return previous;
    } else if (type === 'theme') {
      check(command.value === 'dark' || command.value === 'light', 'Invalid theme');
      doc.preferences = { ...doc.preferences, theme: command.value };
      return previous;
    } else if (type === 'policies') {
      check(command.value && Object.keys(command.value).every(key => Object.hasOwn(doc.policies, key)), 'Invalid policy');
      doc.policies = { ...doc.policies, ...structuredClone(command.value) };
      validateDocument(doc, registry);
      action = solve;
    } else {
      check(edits.has(type), `Unknown command: ${type}`);
    }
    const result = project(doc, action, hidden);
    doc.layout = result.workspace;
    if (['remove', 'move', 'merge', 'dockTo', 'splitTab', 'floatDrop'].includes(type)) {
      prune(doc, indexWorkspace(doc.layout));
      if (type === 'dockTo' && command.sourceKind === 'group') delete doc.floating[id];
    }
    return result;
  }
  function batch(commands) {
    return guard(() => {
      check(Array.isArray(commands), 'Expected an array');
      if (!commands.length) return false;
      const before = save(), doc = { ...before };
      let layout = current.layout;
      for (const command of commands) layout = step(doc, command, layout);
      if (sameJSON(before, doc)) return false;
      // A metadata edit changes tab chrome, not the tree or its projection.
      const index = layout !== current.layout ? undefined : updatedPanels(before.panels, doc.panels).next().done
        ? current.index : { ...current.index };
      const next = state(doc, layout, undefined, index);
      const replaced = new Set(commands.filter(c => c.type === 'remove').map(c => c.id));
      if (!allowClose(next, replaced)) return false;
      remember(before);
      return publish(next, commands.length === 1 ? commands[0].type : 'batch', replaced.size ? replaced : false);
    });
  }
  function history(from, to, action) {
    return guard(() => {
      if (!from.length) return false;
      const doc = from.at(-1), now = current.doc;
      const sameGeometry = doc.layout === now.layout && doc.policies === now.policies &&
        doc.floating === now.floating && doc.preferences.divider === now.preferences.divider;
      const saved = save();
      const metadata = sameGeometry ? [...updatedPanels(now.panels, doc.panels)] : [];
      let next;
      if (metadata.length) {
        // Replaying tab presentation must not rewind a newer draft.
        const panels = { ...saved.panels };
        for (const id of metadata) panels[id] = { ...doc.panels[id], data: saved.panels[id].data };
        next = { ...current, doc: { ...doc, panels }, index: { ...current.index } };
      } else {
        next = sameGeometry && !current.hidden.length ? { ...current, doc } : state(doc, project(doc, geometry));
        if (!allowClose(next, undefined, saved)) return false;
      }
      to.push(saved); from.pop();
      return publish(next, action, !metadata.length);
    });
  }
  function panelView(id) {
    return typeof id === 'string' && Object.hasOwn(current.doc.panels, id)
      ? structuredClone({ id, ...current.doc.panels[id] }) : null;
  }
  const api = {
    registerPanel(component, definition) {
      return guard(() => {
        const { mount, singleton } = definition ?? {};
        check(typeof component === 'string' && component && !registry.has(component) && typeof mount === 'function', 'Invalid or duplicate component');
        check(singleton === undefined || typeof singleton === 'boolean', 'Invalid singleton flag');
        if (singleton) {
          // Registering a type must not make a reachable history entry unusable.
          for (const doc of past.concat(future)) {
            let seen = false;
            for (const panel of Object.values(doc.panels)) {
              if (panel.component !== component) continue;
              check(!seen, `Singleton conflicts with history: ${component}`);
              seen = true;
            }
          }
        }
        registry.set(component, { singleton, mount: mount.bind(definition) });
        try { validateDocument(current.doc, registry); } catch (error) { registry.delete(component); throw error; }
        draw();
      });
    },
    addPanel: options => batch([{ ...options, type: 'add' }]),
    execute: command => batch([command]), batch,
    updatePanel: (id, patch) => batch([{ type: 'updatePanel', id, patch }]),
    focusPanel(id) {
      if (disposed || busy) throw new DockError(disposed ? 'DISPOSED' : 'BUSY', 'Cannot focus panel');
      const entry = current.index.tabs.get(id);
      if (!entry || entry.item.closed) return false;
      if (entry.group.active !== id) batch([{ type: 'activate', id }]);
      return focus ? focus(id, entry.group.id) : true;
    },
    getGroup(id) {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      return structuredClone(current.index.groups.get(id) ?? null);
    },
    getPanel(id) {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      return panelView(id);
    },
    getPanels() {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      return Array.from(current.index.tabs.keys(), panelView);
    },
    getActivePanel(groupId) {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      return panelView(current.index.groups.get(groupId)?.active);
    },
    undo: () => history(past, future, 'undo'), redo: () => history(future, past, 'redo'),
    preview(command) {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      if (!command || typeof command !== 'object') throw new DockError('INVALID', 'Expected a preview command');
      if (command.type === 'floatDrop') {
        try {
          const plan = floatPlan(current, command);
          project({ ...current.doc, floating: plan.candidate.overlays }, plan.action, current.hidden);
          return plan.preview;
        } catch { return null; }
      }
      if (command.type !== 'dockTo') throw new DockError('INVALID', 'Expected dockTo or floatDrop');
      try { return project(current.doc, { ...command, type: 'previewTo' }, current.hidden).preview ?? null; }
      catch { return null; }
    },
    snapshot: () => guard(() => structuredClone(save())),
    layout: () => {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      const { groups, dividers, hidden, required, minimum, restoration } = current.layout;
      return structuredClone({ groups, dividers, hidden, required, minimum, restoration, width, height });
    },
    groupOf: id => {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      return current.index.tabs.get(id)?.group.id ?? null;
    },
    restore: value => guard(() => {
      const doc = readDocument(value, registry);
      const result = project(doc);
      doc.layout = result.workspace;
      const next = state(doc, result);
      const before = save();
      if (sameJSON(before, doc) || !allowClose(next, undefined, before)) return false;
      remember(before);
      return publish(next, 'restore', true);
    }),
    resize: (w,h) => guard(() => {
      if (w === width && h === height) return false;
      const viewport = { width: w, height: h };
      return publish(state(current.doc, project(current.doc, geometry, current.hidden, viewport), viewport, current.index), 'resize');
    }),
    subscribe(callback) {
      if (disposed) throw new DockError('DISPOSED', 'Dock disposed');
      if (typeof callback !== 'function') throw new DockError('INVALID', 'Invalid listener');
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    dispose() {
      if (disposed) return;
      guard(() => { disposed = true; listeners.clear(); past.length = future.length = 0; cleanup(); registry.clear(); });
    },
  };
  connectView?.(change => guard(() => { change(); draw(); }));
  draw();
  return api;
}
