import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createWorkspace, DockError } from '../packages/web/index.js';
const { dispatch } = await import(process.env.MOONDOCK_ENGINE ? pathToFileURL(process.env.MOONDOCK_ENGINE) : '../playground/engine.js');
function workspace(options = {}) {
  const dock = createWorkspace({ dispatch, ...options });
  dock.registerPanel('text', { mount() {} });
  return dock;
}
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
