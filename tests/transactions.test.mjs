import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createHost } from '../playground/host/adapter.js';
import { createSession } from '../playground/src/session.js';
import { createClient } from '../playground/src/client.js';

const { dispatch } = await import(process.env.MOONDOCK_ENGINE ? pathToFileURL(process.env.MOONDOCK_ENGINE) : '../playground/engine.js');
const group = id => ({ type: 'group', id: `group-${id}`, active: id, tabs: [{ id, width: 60, height: 40, closed: false }] });
function host(id, options = {}) {
  return createHost({ dispatch, workspace: { schema: 1, root: id ? group(id) : null }, width: 200, height: 100,
    mount: () => ({ update() {}, dispose() {} }), ...options });
}

test('paired transfer publishes both views before rendering, saves content and refuses stale undo', () => {
  const restored = [];
  const mount = (id, value) => {
    restored.push(value);
    return { save: () => ({ text: 'draft' }), update() {}, dispose() {} };
  };
  const a = host('a', { mount });
  const b = host(null, { mount: (id, value) => {
    assert.equal(a.snapshot().workspace.root, null);
    assert.throws(() => a.resize(201, 100), /Reentrant/);
    return mount(id, value);
  } });
  const receipt = a.transferTo(b, 'a', 'other');
  assert.equal(b.snapshot().workspace.root.active, 'a');
  receipt.undo();
  assert.equal(a.snapshot().workspace.root.active, 'a');
  assert.equal(b.snapshot().workspace.root, null);
  receipt.redo();
  assert.deepEqual(restored, [undefined, { text: 'draft' }, { text: 'draft' }, { text: 'draft' }]);
  b.resize(220, 100);
  assert.throws(receipt.undo, /Stale/);
  assert.equal(b.snapshot().workspace.root.active, 'a');
  a.dispose(); b.dispose();
});

test('rejected transfers preserve both workspaces, including locks, conflicts and insufficient space', () => {
  const a = host('a');
  for (const [b, target] of [[host(null, { width: 10 }), 'new'], [host('a'), 'group-a'],
    [host('b', { locked: ['group-b'] }), 'group-b'], [host('b', { permissions: { b: { acceptsDrop: false } } }), 'group-b']]) {
    const before = [a.snapshot(), b.snapshot()];
    assert.ok(a.transferTo(b, 'a', target).error);
    assert.deepEqual([a.snapshot(), b.snapshot()], before);
    b.dispose();
  }
  const failing = host('c', { mount: () => ({ save() { throw new Error('save failed'); }, update() {}, dispose() {} }) });
  assert.throws(() => failing.transferTo(a, 'c', 'group-a'), /save failed/);
  assert.equal(failing.snapshot().workspace.root.active, 'c');
  assert.equal(a.snapshot().workspace.root.active, 'a');
  assert.throws(() => a.transferTo(a, 'a', 'group-a'), /different/);
  a.dispose(); failing.dispose();
});

test('float preview and commit both reject disabled directions, locked groups and blocked targets', () => {
  const session = createSession({ request: createClient(dispatch) });
  const run = (type, fields) => assert.equal(session.dispatch({ type, ...fields }).error, undefined);
  run('initialize');
  run('overlayMode', { id: 'editor-group', mode: 'float' });
  const command = { sourceKind: 'tab', id: 'terminal', target: 'editor-group', placement: 'insert', index: 0 };
  const reject = action => {
    const before = session.getState();
    assert.ok(session.preview({ ...action, type: 'previewFloat' }).error);
    assert.ok(session.dispatch({ ...action, type: 'floatDrop' }).error);
    assert.strictEqual(session.getState(), before);
  };
  run('lock', { id: command.target });
  reject(command);
  run('undo');
  run('metadata', { id: 'terminal', patch: { zones: ['center'], blockedTargets: ['editor-group'] } });
  reject(command);
  reject({ ...command, placement: 'floatEdge', zone: 'left' });
});

test('1024 groups: repeated rightmost resize, solve and preview preserve IDs and geometry', () => {
  function tree(start, count, horizontal = true) {
    if (count === 1) return group(`t${start}`);
    const mid = start + count / 2;
    return { type: 'split', id: `s${mid}`, axis: horizontal ? 'horizontal' : 'vertical', ratio: 5000,
      first: tree(start, count / 2, !horizontal), second: tree(mid, count / 2, !horizontal) };
  }
  const input = { workspace: { schema: 1, root: tree(0, 1024) }, width: 4096, height: 4096,
    divider: 4, previous: [], priorities: {} };
  for (let i = 0; i < 24; i++) {
    const preview = i % 3 === 2;
    const action = preview ? { type: 'previewTo', sourceKind: 'tab', id: 't1023', placement: 'insert', target: 'group-t0', index: 0 }
      : i % 3 === 1 ? { type: 'solve' } : { type: 'ratio', id: 's1023', ratio: 4000 + i * 80 };
    const result = JSON.parse(dispatch(JSON.stringify({ ...input, action })));
    assert.equal(result.error, undefined);
    if (preview) {
      assert.deepEqual(result.workspace, input.workspace);
      assert.deepEqual(result.preview, result.groups['group-t0']);
    }
    assert.equal(Object.keys(result.groups).length, 1024);
    assert.equal(Object.keys(result.dividers).length, 1023);
    let area = 0;
    for (const r of [...Object.values(result.groups), ...Object.values(result.dividers)]) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0);
      assert.ok(r.x + r.width <= input.width && r.y + r.height <= input.height);
      area += r.width * r.height;
    }
    assert.equal(area, input.width * input.height);
    input.workspace = result.workspace;
  }
});

test('floating a group named __proto__ is safe and preview never commits', () => {
  const s = createSession({ request: createClient(dispatch) });
  s.dispatch({ type: 'initialize' });
  const root = { ...group('x'), id: '__proto__' };
  assert.equal(s.dispatch({ type: 'import', workspace: { schema: 1, root } }).error, undefined);
  const before = s.getState();
  const action = { id: root.id, sourceKind: 'group', placement: 'detach',
    rect: { mode: 'float', x: 5, y: 5, width: 205, height: 160 } };
  assert.ok(s.preview({ type: 'previewFloat', ...action }).preview);
  assert.strictEqual(s.getState(), before);
  assert.equal(s.dispatch({ type: 'floatDrop', ...action }).error, undefined);
  assert.ok(Object.hasOwn(s.getState().overlays, root.id));
  assert.deepEqual(s.getState().overlays[root.id], action.rect);
  s.dispatch({ type: 'undo' });
  assert.deepEqual(s.getState().overlays, {});
});
