import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createController } from '../packages/web/controller.js';
import { createDock, createWorkspace, DockError } from '../packages/web/index.js';
const { dispatch } = await import(process.env.MOONDOCK_ENGINE ? pathToFileURL(process.env.MOONDOCK_ENGINE) : '../playground/engine.js');
function workspace(options = {}) {
  const dock = createWorkspace({ dispatch, ...options });
  dock.registerPanel('text', { mount() {} });
  return dock;
}
test('SDK respects singleton getters on class-based panel definitions', () => {
  class Editor {
    get singleton() { return true; }
    mount() {}
  }
  const dock = workspace();
  dock.registerPanel('editor', new Editor());
  dock.addPanel({ id: 'a', component: 'editor' });
  assert.throws(() => dock.addPanel({ id: 'b', component: 'editor' }), { code: 'INVALID' });
  assert.equal(dock.groupOf('b'), null);
  dock.dispose();
});

const add = id => ({ type: 'add', component: 'text', id });
const split = { ...add('b'), type: 'splitGroup', target: 'main', groupId: 'tools', splitId: 's', zone: 'right' };

test('SDK batch is atomic; no-op and rejected commands preserve redo and emit no events', () => {
  const w = workspace({ historyLimit: 1 });
  const events = [];
  const off = w.subscribe(event => events.push(event.type));
  assert.ok(w.batch([add('a'), split]));
  assert.equal(events.filter(t => t === 'transactionCommitted').length, 1);
  assert.equal(w.groupOf('b'), 'tools');
  assert.ok(w.undo());
  const count = events.length;
  assert.throws(() => w.batch([add('a'), { type: 'activate', id: 'unknown' }]), { code: 'ENGINE' });
  assert.equal(w.groupOf('a'), null);
  assert.equal(w.batch([]), false);
  assert.equal(events.length, count);
  assert.ok(w.redo());
  assert.equal(w.execute({ type: 'activate', id: 'b' }), false);
  off();
  w.execute({ type: 'remove', id: 'b' });
  assert.ok(w.undo()); assert.equal(w.undo(), false);
  assert.ok(w.redo());
  w.dispose(); w.dispose();
  assert.throws(w.snapshot, { code: 'DISPOSED' });
});

test('SDK document restore validates before commit, unknown panels survive and singletons include closed slots', () => {
  const w = workspace();
  const data = { text: '<script>' };
  w.addPanel({ component: 'text', id: '__proto__', data });
  data.text = 'changed';
  const saved = JSON.parse(JSON.stringify(w.snapshot()));
  assert.equal(saved.panels.__proto__.data.text, '<script>');
  const other = createWorkspace({ dispatch });
  other.restore(saved);
  assert.deepEqual(other.snapshot(), saved);
  other.registerPanel('text', { singleton: true, mount() {} });
  other.execute({ type: 'close', id: '__proto__' });
  const before = other.snapshot();
  assert.throws(() => other.addPanel(add('next')), /Singleton/);
  for (const patch of [{ version: 2 }, { panels: {} }, { floating: { absent: {} } },
    { policies: { ...saved.policies, locked: ['missing'] } }, { preferences: { theme: 'purple', divider: 3 } }]) {
    assert.throws(() => other.restore({ ...saved, ...patch }), DockError);
    assert.deepEqual(other.snapshot(), before);
  }
});

test('SDK previews respect policies and leave the tree and business data unchanged', () => {
  const w = workspace();
  w.batch([add('a'), add('b')]);
  const drop = { type: 'floatDrop', id: 'a', sourceKind: 'tab', placement: 'detach',
    rect: { mode: 'float', x: 4, y: 6, width: 320, height: 225 } };
  const before = w.snapshot();
  assert.equal(w.preview(drop).width, 320);
  assert.deepEqual(w.snapshot(), before);
  w.execute(drop);
  assert.equal(w.groupOf('a'), 'float-group-1');
  const back = { type: 'dockTo', id: 'a', sourceKind: 'tab', placement: 'insert', target: 'main', index: 0 };
  assert.ok(w.preview(back));
  w.execute({ type: 'policies', value: { permissions: { b: { acceptsDrop: false } } } });
  assert.equal(w.preview(back), null);
  assert.throws(() => w.execute(back), { code: 'ENGINE' });
  w.undo(); w.execute(back);
  before.layout.root.active = 'a'; // A successful insertion activates its source.
  assert.deepEqual(w.snapshot(), before);
});

test('SDK panel queries return independent committed metadata, including closed panels', () => {
  const w = workspace();
  w.batch([{ ...add('__proto__'), icon: '◆', dirty: true, data: { items: [1] } }, add('b'),
    { type: 'close', id: 'b' }, { ...split, id: 'closed-tool' }, { type: 'close', id: 'closed-tool' }]);
  const expected = { id: '__proto__', component: 'text', title: '__proto__', icon: '◆', dirty: true, data: { items: [1] } };
  assert.deepEqual(w.getPanel('__proto__'), expected);
  assert.deepEqual(w.getActivePanel('main'), expected);
  assert.equal(w.getPanel('toString'), null);
  assert.equal(w.getActivePanel('missing'), null);
  assert.equal(w.getActivePanel('tools'), null);
  const panels = w.getPanels();
  assert.deepEqual(panels.map(p => p.id), ['__proto__', 'b', 'closed-tool']);
  panels[0].data.items.push(2);
  panels[0].title = 'Local edit';
  w.getActivePanel('main').data.items.push(3);
  w.getPanel('__proto__').data.items.push(4);
  panels.pop();
  assert.deepEqual(w.getPanel('__proto__'), expected);
  assert.equal(w.getPanels().length, 3);
  w.execute({ type: 'remove', id: 'b' });
  assert.equal(w.getPanel('b'), null);
  w.dispose();
  for (const read of [() => w.getPanel('__proto__'), () => w.getPanels(), () => w.getActivePanel('main')]) {
    assert.throws(read, { code: 'DISPOSED' });
  }
});

test('SDK panel updates are atomic, observable and saved in undo/redo history', () => {
  let dispatches = 0;
  const w = workspace({ dispatch: input => { dispatches++; return dispatch(input); } });
  w.batch([add('a'), add('b'), { type: 'close', id: 'b' }]);
  const layout = w.layout(), initial = dispatches, events = [];
  w.subscribe(event => events.push([event.type, event.action, event.id, w.getPanel('a').title]));
  assert.equal(w.updatePanel('a', { title: 'Renamed', icon: '◆', dirty: true }), true);
  assert.equal(w.updatePanel('a', { title: 'Renamed' }), false);
  assert.equal(w.updatePanel('a', {}), false);
  assert.throws(() => w.updatePanel('missing', { title: 'No' }), { code: 'INVALID' });
  for (const patch of [null, [], { title: 1 }, { icon: null }, { dirty: 'yes' }, { component: 'other' }, { data: [] }]) {
    assert.throws(() => w.updatePanel('a', patch), { code: 'INVALID' });
  }
  assert.throws(() => w.batch([{ type: 'updatePanel', id: 'a', patch: { title: 'Rolled back' } },
    { type: 'updatePanel', id: 'b', patch: { dirty: null } }]), { code: 'INVALID' });
  assert.deepEqual(w.layout(), layout);
  assert.deepEqual(events, [
    ['panelUpdated', 'updatePanel', 'a', 'Renamed'], ['transactionCommitted', 'updatePanel', undefined, 'Renamed'],
  ]);
  assert.equal(w.undo(), true);
  assert.equal(w.getPanel('a').title, 'a');
  assert.equal(w.getPanel('a').icon, '');
  assert.equal(w.getPanel('a').dirty, false);
  assert.equal(w.updatePanel('a', {}), false); // A no-op must not clear redo.
  assert.equal(w.redo(), true);
  assert.equal(w.getPanel('a').title, 'Renamed');
  assert.equal(w.getPanel('a').dirty, true);
  assert.equal(w.batch([{ type: 'updatePanel', id: 'b', patch: { title: 'Closed' } },
    { type: 'theme', value: 'light' }]), true);
  assert.equal(w.getPanel('b').title, 'Closed');
  assert.equal(w.getActivePanel('main').id, 'a');
  assert.deepEqual(events.slice(2), [
    ['panelUpdated', 'undo', 'a', 'a'], ['transactionCommitted', 'undo', undefined, 'a'],
    ['panelUpdated', 'redo', 'a', 'Renamed'], ['transactionCommitted', 'redo', undefined, 'Renamed'],
    ['panelUpdated', 'batch', 'b', 'Renamed'], ['themeChanged', 'batch', undefined, 'Renamed'],
    ['transactionCommitted', 'batch', undefined, 'Renamed'],
  ]);
  assert.equal(dispatches, initial);
});

test('SDK metadata commits and their history invalidate the renderer without a panel reset', () => {
  const frames = [];
  const w = createController({ dispatch, render: (state, registry, reset) => frames.push({ state, reset }) });
  w.registerPanel('text', { mount() {} });
  w.addPanel(add('a'));
  w.updatePanel('a', { title: 'Updated' });
  w.undo();
  w.redo();
  const edits = frames.slice(-4);
  assert.deepEqual(edits.map(({ state }) => state.doc.panels.a.title), ['a', 'Updated', 'a', 'Updated']);
  for (let i = 1; i < edits.length; i++) {
    const { state, reset } = edits[i], previous = edits[i - 1].state;
    assert.equal(state.layout, previous.layout);
    assert.notEqual(state.index, previous.index);
    assert.equal(reset, false);
  }
});

test('SDK snapshots round-trip panel metadata and normalize legacy records', () => {
  const w = workspace();
  w.addPanel({ ...add('a'), title: 'Before', icon: 'A' });
  w.updatePanel('a', { title: '', icon: '◆', dirty: true });
  const saved = JSON.parse(JSON.stringify(w.snapshot()));
  assert.deepEqual(saved.panels.a, { component: 'text', title: '', icon: '◆', dirty: true, data: null });
  const other = workspace();
  assert.equal(other.restore(saved), true);
  assert.deepEqual(other.getPanel('a'), w.getPanel('a'));
  for (const patch of [{ icon: 1 }, { dirty: null }, { dirty: undefined }]) {
    assert.throws(() => other.restore({ ...saved, panels: { a: { ...saved.panels.a, ...patch } } }), { code: 'INVALID' });
  }
  assert.deepEqual(other.snapshot(), saved);
  const legacy = { ...saved, panels: { a: { component: 'text', title: '', data: null } } };
  assert.equal(other.restore(legacy), true);
  assert.deepEqual(other.getPanel('a'), { id: 'a', component: 'text', title: '', icon: '', dirty: false, data: null });
  assert.equal(other.restore(legacy), false);
});

test('SDK document restores rail overlays without redacting the active panel', () => {
  const w = workspace();
  w.addPanel(add('a'));
  const doc = w.snapshot();
  doc.floating.main = { mode: 'rail', x: 3, y: 4, width: 240, height: 180 };
  assert.equal(w.restore(doc), true);
  assert.deepEqual(w.snapshot().floating, doc.floating);
  assert.equal(w.getActivePanel('main').id, 'a');
  assert.throws(() => w.restore({ ...doc, floating: { main: { ...doc.floating.main, mode: 'invalid' } } }), { code: 'INVALID' });
  assert.deepEqual(w.snapshot().floating, doc.floating);
});

test('SDK callback errors are isolated, resize does not enter history, and indexes remain valid', () => {
  const errors = [];
  const w = workspace({ onError: e => errors.push(e.code) });
  w.subscribe(() => w.undo());
  let commits = 0;
  w.subscribe(e => { if (e.type === 'transactionCommitted') commits++; });
  w.addPanel(add('a'));
  w.resize(512, 320);
  assert.equal(w.layout().groups.main.width, 512);
  assert.equal(w.groupOf('a'), 'main');
  assert.equal(commits, 2);
  assert.ok(errors.length && errors.every(code => code === 'BUSY'));
  w.undo();
  assert.equal(w.groupOf('a'), null);
  assert.equal(w.layout().width, 512);
});

test('SDK policy and theme events reflect only committed documents', () => {
  const w = workspace();
  w.addPanel(add('a'));
  const events = [];
  w.subscribe(event => events.push(event.type));
  w.batch([{ type: 'theme', value: 'light' }, { type: 'policies', value: { locked: ['main'] } }]);
  assert.deepEqual(events, ['themeChanged', 'policiesChanged', 'transactionCommitted']);
  const doc = w.snapshot();
  doc.policies.permissions.a = { data: 'not a permission' };
  assert.throws(() => w.restore(doc), { code: 'INVALID' });
  assert.equal(events.length, 3);
  assert.ok(w.undo());
  assert.equal(w.snapshot().preferences.theme, 'dark');
});

test('SDK movement reports open positions and physical slots across reorder, move and merge', () => {
  const w = workspace();
  w.batch([add('a'), add('gap'), add('c'), { type: 'close', id: 'gap' }, split]);
  const moves = new Map();
  w.subscribe(e => { if (e.type === 'panelMoved') moves.set(e.id, e); });
  function positions(id, from, to, oldSlot, slot) {
    const e = moves.get(id);
    assert.deepEqual([e.fromOpenIndex, e.openIndex, e.fromSlot, e.slot, e.fromIndex, e.index],
      [from, to, oldSlot, slot, oldSlot, slot]);
    moves.clear();
  }
  w.execute({ type: 'reorder', id: 'a', index: 1 });
  positions('a', 0, 1, 0, 2);
  w.execute({ type: 'move', id: 'a', target: 'tools', index: 1 });
  positions('a', 1, 1, 2, 1);
  w.execute({ type: 'merge', source: 'main', target: 'tools' });
  positions('gap', null, null, 1, 3);
  w.undo();
  positions('c', 2, 0, 2, 0);
});

test('SDK restore canonicalizes absent data, rejects lossy values and preserves redo on rejection', () => {
  const w = workspace();
  w.addPanel(add('a'));
  const doc = w.snapshot();
  delete doc.panels.a.data;
  assert.equal(w.restore(doc), false);
  assert.ok(!Object.hasOwn(doc.panels.a, 'data'));
  w.execute({ type: 'close', id: 'a' });
  w.undo();
  let events = 0;
  w.subscribe(() => events++);
  for (const data of [undefined, NaN, Infinity, new Date(), { value: undefined }, new (class Data {})()]) {
    doc.panels.a.data = data;
    assert.throws(() => w.restore(doc), { code: 'INVALID' });
  }
  const valid = w.snapshot();
  assert.throws(() => w.restore({ ...valid, floating: new Map() }), { code: 'INVALID' });
  assert.equal(events, 0);
  assert.ok(w.redo());
  doc.panels.a.data = { draft: [null, 3, 'text'] };
  assert.ok(w.restore(doc));
  assert.deepEqual(w.snapshot(), JSON.parse(JSON.stringify(doc)));
});

test('SDK policy rejections have a stable reason across single and batch edits', () => {
  const w = workspace();
  w.batch([add('a'), split]);
  w.execute({ type: 'policies', value: { locked: ['main'] } });
  const denied = { code: 'ENGINE', reason: 'POLICY' };
  for (const command of [{ type: 'close', id: 'a' }, { type: 'remove', id: 'a' },
    { type: 'closeMany', ids: ['a'] }, { type: 'drag', id: 's', delta: 3 }]) {
    assert.throws(() => w.execute(command), denied);
    assert.throws(() => w.batch([{ type: 'theme', value: 'light' }, command]), denied);
  }
  assert.equal(w.snapshot().preferences.theme, 'dark');
  w.execute({ type: 'policies', value: { locked: [], permissions: { a: { pinned: true } } } });
  assert.throws(() => w.execute({ type: 'close', id: 'a' }), denied);
  assert.throws(() => w.execute({ type: 'activate', id: 'missing' }), e => e.code === 'ENGINE' && !e.reason);
});

test('SDK invalid inputs and disposed subscriptions use DockError', () => {
  const w = workspace();
  for (const run of [() => w.preview(null), () => w.subscribe(null), () => createWorkspace(), () => createDock(null),
    () => createWorkspace({ dispatch, historyLimit: -1 }), () => createWorkspace({ dispatch, theme: 'invalid' })]) {
    assert.throws(run, e => e instanceof DockError && e.code === 'INVALID');
  }
  w.dispose();
  assert.throws(() => w.subscribe(() => {}), { code: 'DISPOSED' });
});

test('SDK singleton registration checks undo and redo documents without destroying them', () => {
  const source = workspace();
  source.batch([add('a'), add('b'), { type: 'close', id: 'b' }]);
  for (const past of [false, true]) {
    const w = createWorkspace({ dispatch });
    w.restore(source.snapshot());
    if (past) w.execute({ type: 'remove', id: 'b' }); else w.undo();
    assert.throws(() => w.registerPanel('text', { singleton: true, mount() {} }), { code: 'INVALID' });
    w.registerPanel('text', { mount() {} });
    assert.ok(past ? w.undo() : w.redo());
    assert.deepEqual(w.snapshot(), source.snapshot());
  }
});

test('SDK shared history isolates snapshots, failed pruning, policy maps and floating state', () => {
  const w = workspace();
  w.batch([{ ...add('a'), data: { items: [1] } }, split,
    { type: 'policies', value: { priorities: { tools: 1 }, permissions: { b: { movable: true } } } },
    { type: 'float', id: 'tools', rect: { x: 0, y: 0, width: 200, height: 140 } }]);
  const before = w.snapshot(), copy = w.snapshot();
  copy.panels.a.data.items.push(2);
  copy.policies.permissions.b.movable = false;
  copy.layout.root.ratio = 1234;
  copy.floating.tools.x = 50;
  assert.throws(() => w.batch([{ type: 'remove', id: 'b' }, { type: 'activate', id: 'b' }]));
  assert.deepEqual(w.snapshot(), before);
  w.execute({ type: 'float', id: 'tools', rect: null });
  w.execute({ type: 'remove', id: 'b' });
  w.undo(); w.undo();
  assert.deepEqual(w.snapshot(), before);
  w.redo(); w.redo();
  assert.equal(w.groupOf('b'), null);
});

test('SDK theme-only history skips dispatch and compact resize invalidates the cached tree after edits', () => {
  const calls = [];
  const w = workspace({ dispatch(input) {
    const result = dispatch(input);
    calls.push([JSON.parse(input), JSON.parse(result)]);
    return result;
  } });
  w.addPanel(add('a'));
  calls.length = 0;
  const events = [];
  w.subscribe(e => events.push(e.type));
  w.execute({ type: 'theme', value: 'light' });
  w.undo(); w.redo();
  assert.equal(calls.length, 0);
  assert.deepEqual(events, Array(3).fill(['themeChanged', 'transactionCommitted']).flat());
  w.resize(801, 480);
  w.resize(802, 480);
  assert.equal(calls[1][1].geometryOnly, true);
  assert.ok(!Object.hasOwn(calls[1][1], 'workspace'));
  w.execute(split);
  w.resize(803, 480);
  assert.equal(calls.at(-1)[0].workspace.root.type, 'split');
  assert.equal(Object.keys(w.layout().groups).length, 2);
  w.undo();
  w.resize(804, 480);
  assert.equal(w.layout().groups.main.width, 804);
});

test('SDK compact ratios preserve nested branches, rollback, locks and legacy transport', () => {
  const compact = workspace(), legacy = workspace({ dispatch(input) {
    const req = JSON.parse(input);
    delete req.action.geometryOnly;
    return dispatch(JSON.stringify(req));
  } });
  const commands = [add('a'), split, { ...split, id: 'c', target: 'tools', groupId: 'lower', splitId: 't', zone: 'bottom' },
    { type: 'ratio', id: 't', ratio: 4300 }, { type: 'ratio', id: 's', ratio: 5200 }];
  for (const w of [compact, legacy]) w.batch(commands);
  const before = compact.snapshot();
  assert.equal(before.layout.root.second.ratio, 4300);
  for (const w of [compact, legacy]) {
    assert.throws(() => w.batch([{ type: 'ratio', id: 't', ratio: 3300 }, { type: 'ratio', id: 's', ratio: -1 }]));
    assert.deepEqual(w.snapshot(), before);
    w.execute({ type: 'ratio', id: 't', ratio: 3800 });
    w.undo(); assert.deepEqual(w.snapshot(), before); w.redo();
    w.execute({ type: 'policies', value: { dividerLocks: ['t'] } });
    assert.throws(() => w.execute({ type: 'ratio', id: 't', ratio: 4200 }), { reason: 'POLICY' });
  }
  assert.deepEqual(compact.snapshot(), legacy.snapshot());
  assert.deepEqual(compact.layout(), legacy.layout());
});

test('SDK projection reuse respects hysteresis, failed solves and public snapshot isolation', () => {
  let calls = 0;
  const w = workspace({ dispatch(input) { calls++; return dispatch(input); } });
  w.batch([add('a'), split, { type: 'policies', value: { priorities: { tools: 1 } } }]);
  w.resize(250, 400);
  assert.deepEqual(w.layout().hidden, []);
  w.resize(200, 400); w.resize(250, 400);
  assert.deepEqual(w.layout().hidden, ['tools']);
  w.resize(300, 400); w.resize(310, 400); w.resize(320, 400);
  const copy = w.layout(); copy.groups.main.width = 0;
  const count = calls;
  w.resize(310, 400); w.resize(320, 400);
  assert.equal(calls, count);
  assert.ok(w.layout().groups.main.width > 0);
  for (let i = 0; i < 2; i++) assert.throws(() => w.resize(1, 1), { code: 'ENGINE' });
  assert.equal(calls, count + 2);
  assert.equal(w.layout().width, 320);
});

test('SDK onboarding errors identify the missing dependency or invalid option', () => {
  for (const [options, hint] of [[{ dispatch: undefined }, /engine\.js/], [{ divider: 0 }, /divider/],
    [{ width: 0 }, /width/], [{ historyLimit: -1 }, /historyLimit/], [{ theme: 'blue' }, /theme/]]) {
    assert.throws(() => createWorkspace({ dispatch, ...options }), { code: 'INVALID', message: hint });
  }
  const dock = createWorkspace({ dispatch });
  assert.throws(() => dock.addPanel(add('a')), { code: 'INVALID', message: /registerPanel/ });
  dock.registerPanel('text', { mount() {} });
  assert.ok(dock.addPanel(add('a')));
  dock.dispose();
});

test('SDK scoped closes use candidate order, reject protected targets and preserve redo', () => {
  const w = workspace();
  w.batch([add('a'), add('b'), add('c'), { type: 'close', id: 'b' }]);
  const original = w.snapshot();
  assert.equal(w.execute({ type: 'closeRight', id: 'a' }), true);
  assert.equal(w.getGroup('main').active, 'a');
  assert.equal(w.undo(), true);
  assert.deepEqual(w.snapshot(), original);
  assert.throws(() => w.batch([{ type: 'policies', value: { permissions: { c: { pinned: true } } } },
    { type: 'closeOthers', id: 'a' }]), { code: 'ENGINE', reason: 'POLICY' });
  assert.deepEqual(w.snapshot(), original);
  assert.equal(w.redo(), true);
  assert.equal(w.focusPanel('c'), false);
  const copy = w.getGroup('main');
  copy.tabs.length = 0;
  assert.equal(w.getGroup('main').tabs.length, 3);
  assert.equal(w.getGroup('missing'), null);
  w.dispose();
});

test('SDK auto-hide is undoable and checks group policy in both directions', () => {
  const w = workspace();
  w.batch([add('a'), split]);
  const hide = { type: 'autoHide', id: 'tools', value: true };
  w.execute({ type: 'policies', value: { locked: ['tools'] } });
  assert.throws(() => w.execute(hide), { reason: 'POLICY' });
  w.undo();
  const original = w.snapshot();
  assert.ok(w.execute(hide));
  assert.equal(w.execute(hide), false);
  assert.equal(w.layout().groups.tools, undefined);
  assert.equal(w.layout().groups.main.width, 960 - 28);
  assert.equal(w.getActivePanel('tools').id, 'b');
  assert.ok(w.undo());
  assert.deepEqual(w.snapshot(), original);
  assert.ok(w.redo());
  w.execute({ type: 'policies', value: { permissions: { b: { groupMovable: false } } } });
  assert.throws(() => w.execute({ ...hide, value: false }), { reason: 'POLICY' });
  assert.throws(() => w.execute({ type: 'float', id: 'tools', rect: null }), { reason: 'POLICY' });
  assert.equal(w.snapshot().floating.tools.mode, 'rail');
  w.dispose();
});
