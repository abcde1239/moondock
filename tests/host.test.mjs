import assert from 'node:assert/strict';
import test from 'node:test';
import { createHost } from '../playground/host/adapter.js';

function fixture(mount, onError) {
  const calls = [];
  const workspace = { root: { type: 'group', id: 'g', active: 'a', tabs: [{ id: 'a' }, { id: 'b' }] } };
  const dispatch = json => {
    const { workspace, width, action } = JSON.parse(json);
    calls.push(JSON.parse(json));
    if (width < 10) return JSON.stringify({ error: 'too small' });
    if (action.type === 'activate') workspace.root.active = action.id;
    if (action.type === 'close') workspace.root.tabs[0].closed = true;
    if (action.type === 'move') workspace.root.id = 'other';
    const groups = width < 50 ? {} : { [workspace.root.id]: { x: 0, y: 0, width, height: 80 } };
    return JSON.stringify({ workspace, groups, hidden: width < 50 ? ['g'] : [] });
  };
  const host = createHost({ dispatch, workspace, width: 100, height: 80, mount, onError });
  return { host, calls };
}

test('lazy mount, hidden retention, move and cleanup by stable ID', () => {
  const mounted = [], frames = [], disposed = [];
  const { host, calls } = fixture(id => {
    mounted.push(id);
    return { update: frame => frames.push(frame), dispose: () => disposed.push(id) };
  });
  assert.deepEqual(mounted, ['a']);
  host.resize(30, 80);
  assert.equal(frames.at(-1).rect, null);
  host.resize(100, 80);
  assert.deepEqual(calls.at(-1).previous, ['g']);
  host.run({ type: 'move' });
  assert.equal(frames.at(-1).group, 'other');
  host.run({ type: 'activate', id: 'b' });
  assert.deepEqual(mounted, ['a', 'b']);
  assert.equal(frames.at(-2).rect, null);
  host.run({ type: 'close' });
  assert.deepEqual(disposed, ['a']);
  host.dispose();
  host.dispose();
  assert.deepEqual(disposed, ['a', 'b']);
  assert.throws(() => host.resize(50, 80), /disposed/);
});

test('preview, failed resize and external mutations do not affect the committed host', () => {
  let updates = 0;
  const { host, calls } = fixture(() => ({ update({ rect }) { updates++; rect.width = 0; }, dispose() {} }));
  host.snapshot().workspace.root.active = 'b';
  assert.equal(host.resize(1, 80).error, 'too small');
  host.run({ type: 'preview' });
  host.run({ type: 'previewTo' });
  assert.equal(calls.at(-1).width, 100);
  assert.equal(host.snapshot().workspace.root.active, 'a');
  assert.equal(host.snapshot().groups.g.width, 100);
  assert.equal(updates, 1);
});

test('renderer exceptions are isolated and failed mounts retry on the next solve', () => {
  const errors = [];
  let attempts = 0;
  const { host } = fixture(() => {
    if (++attempts === 1) throw new Error('mount');
    return { update() { throw new Error('update'); }, dispose() { throw new Error('dispose'); } };
  }, error => errors.push(error.message));
  host.resize(120, 80);
  host.dispose();
  assert.deepEqual(errors, ['mount', 'update', 'dispose']);
});

test('host skips unchanged frames, explicitly refreshes content and reports visibility transitions', () => {
  const changes = [], updates = [];
  const { host } = fixture(id => ({ visibilityChanged: visible => changes.push([id, visible]),
    update: () => updates.push(id), dispose() {} }));
  host.resize(100, 80);
  assert.deepEqual(updates, ['a']);
  host.refresh('a');
  host.resize(30, 80);
  host.resize(31, 80);
  host.resize(100, 80);
  assert.deepEqual(updates, ['a', 'a', 'a', 'a']);
  assert.deepEqual(changes, [['a', true], ['a', false], ['a', true]]);
});
