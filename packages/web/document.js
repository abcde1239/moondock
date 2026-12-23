import { indexWorkspace, idValue, int, object, rectValue } from './model.js';
import { parseMetadata, cloneJSON } from './metadata.js';

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function emptyDocument(theme, divider) {
  return { version: 1, layout: { schema: 1, root: null }, panels: {}, floating: {},
    policies: { locked: [], dividerLocks: [], priorities: {}, sizing: {}, permissions: {} }, preferences: { theme, divider } };
}

// Keep the JSON depth/size budget per panel, not per workspace tree.
export function readDocument(value, registry) {
  validateDocument(value, registry);
  const panels = Object.fromEntries(Object.entries(value.panels).map(([id, panel]) => {
    // structuredClone alone can flatten classes or drop symbol properties.
    const field = Object.getOwnPropertyDescriptor(panel, 'data');
    check(!field || (field.enumerable && Object.hasOwn(field, 'value')), 'Invalid panel data property');
    const { component, title, icon = '', dirty = false } = panel;
    return [id, { component, title, icon, dirty, data: field ? cloneJSON(field.value) : null }];
  }));
  return { ...structuredClone({ ...value, panels: null }), panels };
}

function record(value) {
  return object(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

export function validateDocument(doc, registry) {
  check(record(doc) && doc.version === 1, 'Unsupported document version');
  check(Object.keys(doc).every(k => ['version', 'layout', 'panels', 'floating', 'policies', 'preferences'].includes(k)), 'Unknown document field');
  const { panels, floating, policies, preferences } = doc;
  check([panels, floating, policies, preferences].every(record), 'Invalid document');
  check(['dark', 'light'].includes(preferences.theme) && int(preferences.divider, 1, 32), 'Invalid preferences');
  check(Object.keys(preferences).every(k => ['theme', 'divider'].includes(k)), 'Unknown preference');
  const index = indexWorkspace(doc.layout);
  const singles = new Set();
  check(Object.keys(panels).length === index.tabs.size, 'Panel count mismatch');
  for (const id of index.tabs.keys()) {
    const panel = panels[id];
    check(Object.hasOwn(panels, id) && record(panel) && idValue(panel.component) && typeof panel.title === 'string', `Invalid panel: ${id}`);
    check(Object.keys(panel).every(k => ['component', 'title', 'icon', 'dirty', 'data'].includes(k)), 'Unknown panel field');
    check((!Object.hasOwn(panel, 'icon') || typeof panel.icon === 'string') &&
      (!Object.hasOwn(panel, 'dirty') || typeof panel.dirty === 'boolean'), `Invalid panel metadata: ${id}`);
    if (registry.get(panel.component)?.singleton) {
      check(!singles.has(panel.component), `Singleton: ${panel.component}`);
      singles.add(panel.component);
    }
  }
  for (const [id, rect] of Object.entries(floating)) {
    check(record(rect) && Object.keys(rect).every(k => ['mode', 'x', 'y', 'width', 'height'].includes(k)), 'Invalid float fields');
    check(index.groups.has(id) && ['rail', 'float'].includes(rect.mode) && rectValue(rect) && rect.width && rect.height, `Invalid float: ${id}`);
  }
  const { locked, dividerLocks, priorities, sizing, permissions } = policies;
  check(Array.isArray(locked) && locked.every(id => index.groups.has(id)) && Array.isArray(dividerLocks) &&
    dividerLocks.every(id => index.splits.has(id)), 'Invalid locks');
  check(record(priorities) && record(sizing) && Object.keys(priorities).every(id => index.groups.has(id)) &&
    Object.keys(sizing).every(id => index.groups.has(id)), 'Invalid group policy');
  check(Object.keys(policies).every(k => ['locked', 'dividerLocks', 'priorities', 'sizing', 'permissions'].includes(k)), 'Unknown policy');
  for (const value of Object.values(priorities)) check(int(value, -2147483648, 2147483647), 'Invalid priority');
  for (const rule of Object.values(sizing)) check(record(rule) && Object.entries(rule).every(([key, value]) =>
    ['maxWidth', 'maxHeight', 'preferredWidth', 'preferredHeight', 'fixedWidth', 'fixedHeight'].includes(key) && int(value, 1, 2147483647)), 'Invalid sizing');
  const metadata = parseMetadata(permissions);
  check(Object.keys(metadata).every(id => index.tabs.has(id)), 'Invalid panel policy');
  const allowed = ['closable', 'movable', 'splittable', 'pinned', 'groupMovable', 'acceptsDrop', 'zones', 'blockedTargets'];
  check(Object.values(metadata).every(rule => Object.keys(rule).every(k => allowed.includes(k))), 'Unknown permission');
  return index;
}

export function panelDefinition({ component, title, id, icon = '', dirty = false, data = null }) {
  check(idValue(id) && idValue(component) && typeof (title ?? id) === 'string', 'Invalid panel definition');
  return { component, ...panelPatch({ title: title ?? id, icon, dirty }), data: cloneJSON(data) };
}

export function panelPatch(patch) {
  check(record(patch), 'Expected a panel metadata patch');
  const fields = Object.getOwnPropertyDescriptors(patch);
  for (const key of Reflect.ownKeys(fields)) {
    const field = fields[key];
    const type = key === 'title' || key === 'icon' ? 'string' : key === 'dirty' ? 'boolean' : null;
    check(type && field.enumerable && Object.hasOwn(field, 'value') && typeof field.value === type,
      `Invalid panel metadata field: ${String(key)}`);
  }
  return { ...patch };
}

export function prune(doc, index) {
  // These dictionaries are shared with history until a structural edit.
  doc.panels = { ...doc.panels };
  doc.floating = { ...doc.floating };
  const previous = doc.policies;
  const p = doc.policies = { ...previous, permissions: { ...previous.permissions },
    priorities: { ...previous.priorities }, sizing: { ...previous.sizing } };
  for (const [record, ids] of [[doc.panels, index.tabs], [p.permissions, index.tabs], [doc.floating, index.groups],
    [p.priorities, index.groups], [p.sizing, index.groups]]) {
    for (const key of Object.keys(record)) if (!ids.has(key)) delete record[key];
  }
  p.locked = p.locked.filter(id => index.groups.has(id));
  p.dividerLocks = p.dividerLocks.filter(id => index.splits.has(id));
}
