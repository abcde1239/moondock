import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../playground/src/client.js';
import { preset } from '../playground/src/fixtures.js';
import { indexWorkspace, presetData } from '../playground/src/model.js';
import { createSession } from '../playground/src/session.js';
import { tabMeta } from '../playground/src/metadata.js';

const rect = { x: 0, y: 0, width: 200, height: 100 };
const size = { width: 200, height: 100 };
const editor = 'editor-group';
const inspector = 'inspector-group';
const terminal = 'terminal-group';
const main = 'main.mbt';

// Mechanical transport double, not a second layout implementation. Each case can script a response.
function response({ workspace, manual }, { hidden = [], ...extra } = {}) {
  const groups = Object.fromEntries([...indexWorkspace(workspace).groups.keys()]
    .filter((id) => !manual.includes(id) && !hidden.includes(id)).map((id) => [id, rect]));
  return { workspace, groups, dividers: {}, required: size, minimum: size, hidden, restoration: {}, ...extra };
}

function harness() {
  const calls = [], changes = [];
  let next;
  const request = createClient((wire) => {
    const input = JSON.parse(wire);
    calls.push(input);
    const reply = next ?? response;
    next = undefined;
    return JSON.stringify(reply(input));
  });
  const session = createSession({ request, onChange(state, type) {
    assert.strictEqual(state, session.getState(), 'subscriber sees the committed snapshot');
    changes.push({ state, type });
  } });
  const send = (type, fields) => session.dispatch({ type, ...fields });
  const run = (type, fields) => {
    const result = send(type, fields);
    assert.equal(result.error, undefined);
    return session.getState();
  };
  return {
    calls, changes, send, run, preview: session.preview, state: session.getState, subscribe: session.subscribe,
    reply: (fn) => { next = fn; },
    viewport: (width) => run('viewport', { width, height: 490 }),
  };
}

function history({ canUndo, canRedo }) {
  return [canUndo, canRedo];
}

test('initialization, selection, commit and history publish once with coherent flags', () => {
  const h = harness();
  assert.equal(h.state().layout, null);
  const initial = h.run('initialize');
  assert.deepEqual(history(initial), [false, false]);
  assert.equal(initial.selected, main);
  assert.strictEqual(initial.workspace, initial.layout.workspace);
  h.run('select', { id: 'workspace.mbt' });
  assert.equal(h.calls.length, 1);
  assert.deepEqual(history(h.state()), [false, false]);
  h.viewport(900);
  h.run('select', { id: 'terminal' });
  const undone = h.run('undo');
  assert.deepEqual(history(undone), [false, true]);
  assert.equal(undone.width, 960);
  assert.equal(undone.selected, 'workspace.mbt');
  const redone = h.run('redo');
  assert.deepEqual(history(redone), [true, false]);
  assert.equal(redone.width, 900);
  assert.equal(redone.selected, 'terminal');
  assert.deepEqual(h.changes.map(({ type }) => type), ['initialize', 'select', 'viewport', 'select', 'undo', 'redo']);
});

test('preview, unavailable commands and a pinned divider preserve redo', () => {
  const h = harness();
  h.run('initialize');
  h.viewport(900);
  const before = h.run('undo');
  const notices = h.changes.length;
  h.reply((input) => {
    input.workspace.root.ratio = 42;
    return response(input, { preview: rect });
  });
  const preview = h.preview({ type: 'preview', id: main, x: 1, y: 2 });
  assert.equal(preview.workspace.root.ratio, 42);
  assert.deepEqual(preview.preview, rect);
  assert.strictEqual(h.state(), before);
  assert.equal(h.changes.length, notices);
  assert.match(h.preview({ type: 'solve' }).error, /不支持/);
  assert.strictEqual(h.run('drag', { id: 'root-split', delta: 0 }), before);
  const unchanged = h.run('drag', { id: 'root-split', delta: 10 });
  assert.deepEqual(unchanged.workspace, before.workspace);
  assert.deepEqual(history(unchanged), [false, true]);
  h.viewport(920);
  assert.deepEqual(history(h.state()), [true, false]);
});

test('a divider preview does not move the source tree; committing it records exactly one edit', () => {
  const h = harness();
  const before = h.run('initialize');
  const action = { type: 'drag', id: 'root-split', delta: 30 };
  const resized = (input) => {
    input.workspace.root.ratio += 100;
    return response(input);
  };
  h.reply(resized);
  const preview = h.preview(action);
  assert.strictEqual(h.state(), before);
  assert.equal(h.changes.length, 1);
  h.reply(resized);
  const after = h.run(action.type, action);
  assert.deepEqual(after.workspace, preview.workspace);
  assert.deepEqual(h.calls.at(-1), h.calls.at(-2));
  assert.equal(h.changes.length, 2);
  assert.deepEqual(history(after), [true, false]);
  const restored = h.run('undo');
  assert.deepEqual(restored.workspace, before.workspace);
  assert.deepEqual(history(restored), [false, true]);
});

test('bridge errors, exceptions and malformed responses leave the entire transaction untouched', () => {
  const h = harness();
  h.run('initialize');
  h.viewport(900);
  const before = h.run('undo');
  const count = h.changes.length;
  const issues = [
    [() => ({ error: 'NotEnoughSpace' }), /NotEnoughSpace/],
    [() => { throw new Error('transport failure'); }, /transport failure/],
    [(input) => ({ ...response(input), required: null }), /协议/],
    [(input) => ({ ...response(input), workspace: { schema: 1, root: {} } }), /节点/],
  ];
  for (const [reply, error] of issues) {
    h.reply(reply);
    assert.match(h.send('viewport', { width: 915, height: 490 }).error, error);
    assert.strictEqual(h.state(), before);
  }
  h.reply(() => ({ error: 'cannot redo' }));
  assert.match(h.send('redo').error, /cannot redo/);
  assert.strictEqual(h.state(), before);
  assert.equal(h.changes.length, count);
  const redone = h.run('redo');
  assert.equal(redone.width, 900);
  h.reply(() => ({ error: 'cannot undo' }));
  assert.match(h.send('undo').error, /cannot undo/);
  assert.strictEqual(h.state(), redone);
  assert.equal(h.run('undo').width, 960);
});

test('undo and redo are bounded to the most recent 50 edits', () => {
  const h = harness();
  h.run('initialize');
  for (let width = 1000; width <= 1054; width++) h.viewport(width);
  for (let width = 1053; width >= 1004; width--) assert.equal(h.run('undo').width, width);
  assert.deepEqual(history(h.state()), [false, true]);
  const oldest = h.state();
  assert.strictEqual(h.run('undo'), oldest);
  for (let width = 1005; width <= 1054; width++) assert.equal(h.run('redo').width, width);
  assert.deepEqual(history(h.state()), [true, false]);
});

test('maximizing is transient, blocks docking, and exits on manual hide, undo and preset load', () => {
  const h = harness();
  const initial = h.run('initialize');
  const maximized = h.run('maximize');
  assert.strictEqual(maximized.workspace, initial.workspace);
  assert.strictEqual(maximized.layout, initial.layout);
  assert.deepEqual(history(maximized), [false, false]);
  assert.equal(maximized.maximizedGroup, editor);
  assert.strictEqual(h.run('dock', { id: main, x: 0, y: 0 }), maximized);
  assert.strictEqual(h.run('drag', { id: 'root-split', delta: 4 }), maximized);
  assert.equal(h.run('manual', { id: editor }).maximizedGroup, null);
  assert.equal(h.run('undo').maximizedGroup, null);
  h.run('maximize');
  assert.equal(h.run('load', { saved: presetData(initial) }).maximizedGroup, null);
});

test('explicit policy edits reset hysteresis; named presets omit session-only data and restore policies', () => {
  const h = harness();
  h.reply((input) => response(input, { hidden: [inspector] }));
  h.run('initialize');
  h.run('priority', { id: inspector, value: 100 });
  assert.deepEqual(h.calls.at(-1).previous, []);
  h.reply((input) => response(input, { hidden: [inspector] }));
  h.viewport(800);
  h.run('priority', { id: inspector, value: null });
  assert.deepEqual(h.calls.at(-1).previous, []);
  assert.equal(Object.hasOwn(h.state().priorities, inspector), false);
  h.run('manual', { id: terminal });
  h.run('overlayMode', { id: inspector, mode: 'float' });
  h.run('sizing', { id: editor, rule: { fixedWidth: 325 } });
  h.run('lock', { id: editor });
  const saved = presetData(h.state());
  assert.deepEqual(Object.keys(saved).sort(), ['height', 'locked', 'manual', 'overlays', 'preset', 'priorities', 'sizing', 'width', 'workspace']);
  const reset = h.run('reset');
  assert.deepEqual([reset.manual, reset.sizing, reset.locked, reset.overlays], [[], {}, [], {}]);
  assert.deepEqual(presetData(h.run('load', { saved })), saved);
  const legacy = h.run('load', { saved: { workspace: saved.workspace, width: saved.width, height: saved.height, preset: 'debug' } });
  assert.deepEqual(legacy.priorities, preset('debug').priorities);
  assert.deepEqual([legacy.manual, legacy.sizing, legacy.locked, legacy.overlays], [[], {}, [], {}]);
});

test('overlay/manual are exclusive, previews use the same wire policy, and lock guards do not reach the client', () => {
  const h = harness();
  h.run('initialize');
  h.run('manual', { id: inspector });
  const floated = h.run('overlay', { id: inspector, rect: { ...rect, mode: 'float' } });
  assert.deepEqual(floated.manual, []);
  assert.deepEqual(h.calls.at(-1).manual, [inspector]);
  h.run('lock', { id: editor });
  const locked = h.state(), count = h.calls.length;
  assert.deepEqual([...locked.lockedSplits], ['editor-split', 'main-split', 'root-split']);
  h.run('close', { id: main });
  h.run('reorder', { id: main, offset: 1 });
  h.run('minimum', size);
  h.run('dock', { id: main, x: 0, y: 0 });
  h.run('drag', { id: 'root-split', delta: 25 });
  h.run('manual', { id: editor });
  h.run('sizing', { id: editor, rule: { maxWidth: 300 } });
  assert.match(h.send('overlayMode', { id: editor, mode: 'rail' }).error, /已锁定/);
  assert.strictEqual(h.state(), locked);
  assert.equal(h.calls.length, count);
  h.run('activate', { id: main });
  assert.deepEqual(h.calls.at(-1).action, { type: 'activate', id: main });
  h.preview({ type: 'preview', id: 'terminal', x: 0, y: 0 });
  assert.deepEqual(h.calls.at(-1).manual, [inspector]);
  assert.deepEqual(h.calls.at(-1).locked, [editor]);
  h.run('manual', { id: inspector });
  assert.deepEqual(h.state().overlays, {});
  assert.deepEqual(h.state().manual, [inspector]);
});

test('special group IDs survive matching policies; replaced or pruned groups lose their policies', () => {
  const h = harness();
  h.run('initialize');
  const workspace = structuredClone(h.state().workspace);
  workspace.root.second.second.id = '__proto__';
  h.run('import', { workspace });
  h.run('priority', { id: '__proto__', value: 8 });
  h.run('sizing', { id: '__proto__', rule: { maxWidth: 370 } });
  h.run('overlayMode', { id: '__proto__', mode: 'rail' });
  h.run('lock', { id: '__proto__' });
  h.run('manual', { id: terminal });
  assert.equal(Object.hasOwn(h.state().overlays, '__proto__'), true);
  assert.deepEqual(h.calls.at(-1).manual, [terminal, '__proto__']);
  h.run('import', { workspace });
  assert.equal(h.state().priorities['__proto__'], 8);
  assert.equal(h.state().sizing['__proto__'].maxWidth, 370);
  assert.equal(h.state().overlays['__proto__'].mode, 'rail');
  assert.deepEqual(h.state().locked, ['__proto__']);
  h.reply((input) => response({ ...input, workspace: { schema: 1, root: input.workspace.root.first } }));
  const pruned = h.run('dock', { id: 'files', x: 0, y: 0 });
  assert.deepEqual([...pruned.index.groups.keys()], ['explorer-group']);
  assert.deepEqual(pruned.priorities, { 'explorer-group': 45 });
  assert.deepEqual([pruned.manual, pruned.sizing, pruned.locked, pruned.overlays], [[], {}, [], {}]);
});

test('HiddenGroup translations are scoped to docking and keep the engine diagnostic', () => {
  const h = harness();
  h.run('initialize');
  const before = h.state();
  const diagnostic = 'HiddenGroup("editor-group")';
  for (const type of ['preview', 'dock', 'activate']) {
    h.reply(() => ({ error: diagnostic }));
    const action = { type, id: main, x: 10, y: 12 };
    const { error } = type === 'preview' ? h.preview(action) : h.send(type, action);
    if (type === 'activate') assert.equal(error, diagnostic);
    else assert.equal(error, `停靠后面板组不可见，请放大视口或调整折叠策略。 · ${diagnostic}`);
    assert.strictEqual(h.state(), before);
  }
});


const makeTab = (id, width = 0, height = 0, closed = false) => ({ id, width, height, closed });

function makeGroup(id, tabs, active = tabs.find((item) => !item.closed)?.id ?? null) {
  return { type: 'group', id, tabs, active };
}

function interleavedTabs() {
  const h = harness();
  h.run('initialize');
  h.run('load', { saved: {
    ...presetData(h.state()),
    workspace: { schema: 1, root: makeGroup(editor, [
      makeTab('u'), makeTab('a'), makeTab('closed', 0, 0, true), makeTab('v'), makeTab('b'),
    ], 'a') },
    metadata: { a: { pinned: true }, b: { pinned: true }, closed: { pinned: true } },
  } });
  return h;
}

test('cycle follows pinned-first display order, wraps, and emits activation under the cycle action', () => {
  const h = interleavedTabs();
  h.run('metadata', { id: 'b', patch: { movable: false } });
  const original = h.state().workspace.root.tabs;
  const events = [];
  h.subscribe((event) => events.push(event));
  for (const [id, offset, next] of [
    ['a', 1, 'b'], ['b', 1, 'u'], ['u', 1, 'v'], ['v', 1, 'a'],
    ['a', -1, 'v'], ['v', -1, 'u'], ['u', -1, 'b'],
  ]) {
    h.reply((input) => {
      assert.deepEqual(input.action, { type: 'activate', id: next });
      input.workspace.root.active = next;
      return response(input);
    });
    assert.deepEqual(h.send('cycle', { id, offset }), { focusTab: next });
    assert.equal(h.state().selected, next);
    assert.deepEqual(h.state().workspace.root.tabs, original);
    assert.deepEqual(events.splice(0).filter(({ type }) => type === 'activated'), [
      { type: 'activated', action: 'cycle', group: editor, previous: id, id: next },
    ]);
  }
});

test('reorder sends the same-pinned neighbor’s original open index, not its physical slot', () => {
  for (const [id, offset, index, physicalIndex, order] of [
    ['a', 1, 3, 4, ['u', 'v', 'closed', 'b', 'a']],
    ['b', -1, 1, 1, ['u', 'b', 'closed', 'a', 'v']],
    ['u', 1, 2, 3, ['a', 'v', 'closed', 'u', 'b']],
    ['v', -1, 0, 0, ['v', 'u', 'closed', 'a', 'b']],
  ]) {
    const h = interleavedTabs();
    const before = h.state();
    const events = [];
    h.subscribe((event) => events.push(event));
    const fromIndex = before.workspace.root.tabs.findIndex((tab) => tab.id === id);
    h.reply((input) => {
      assert.deepEqual(input.action, { type: 'reorder', id, index });
      const { root } = input.workspace;
      root.tabs = order.map((tabId) => root.tabs.find((tab) => tab.id === tabId));
      return response(input);
    });
    const reordered = h.run('reorder', { id, offset });
    assert.deepEqual(reordered.workspace.root.tabs.map((tab) => tab.id), order);
    assert.deepEqual(events.find((event) => event.type === 'moved' && event.id === id), {
      type: 'moved', action: 'reorder', id, source: editor, target: editor, fromIndex, index: physicalIndex,
    });
    assert.deepEqual(h.run('undo').workspace, before.workspace);
    assert.deepEqual(h.run('redo').workspace, reordered.workspace);
  }
});

test('reorder no-ops preserve redo; direct move forwards the explicit open index', () => {
  const h = interleavedTabs();
  h.run('metadata', { id: 'a', patch: { movable: false } });
  h.viewport(900);
  const before = h.run('undo');
  const calls = h.calls.length, changes = h.changes.length;
  const events = [];
  h.subscribe((event) => events.push(event));
  for (const [id, offset] of [['u', -1], ['v', 1], ['b', 1], ['a', 1], ['closed', -1], ['u', 0], ['u', 2]]) {
    assert.strictEqual(h.run('reorder', { id, offset }), before);
  }
  assert.equal(h.calls.length, calls);
  assert.equal(h.changes.length, changes);
  assert.deepEqual(events, []);
  assert.equal(h.run('redo').width, 900);

  const action = { type: 'move', id: 'b', target: editor, index: 0 };
  h.reply((input) => {
    assert.deepEqual(input.action, action);
    return { error: 'bridge reached' };
  });
  assert.deepEqual(h.send('move', action), { error: 'bridge reached' });
});

test('lock rejects metadata patches on both open and closed tabs without consuming redo', () => {
  const h = interleavedTabs();
  h.run('lock', { id: editor });
  h.viewport(900);
  const before = h.run('undo');
  const calls = h.calls.length, changes = h.changes.length;
  const events = [];
  h.subscribe((event) => events.push(event));
  for (const id of ['a', 'closed']) {
    assert.match(h.send('metadata', { id, patch: { pinned: false, movable: false } }).error, /已锁定/);
    assert.strictEqual(h.state(), before);
  }
  assert.equal(h.calls.length, calls);
  assert.equal(h.changes.length, changes);
  assert.deepEqual(events, []);
  assert.equal(h.run('redo').width, 900);
  h.run('lock', { id: editor });
  const edited = h.run('metadata', { id: 'a', patch: { pinned: false } });
  assert.equal(tabMeta(edited, 'a').pinned, false);
});

test('add forwards the command verbatim, then selects the new active tab and exits maximized mode', () => {
  const h = harness();
  const before = h.run('initialize');
  h.run('maximize');
  const action = { type: 'add', group: editor, id: ' 新标签 ', width: 0, height: 125 };
  h.reply((input) => {
    assert.deepEqual(input.action, action);
    assert.deepEqual(input.workspace, before.workspace, 'only the bridge edits the source tree');
    const target = indexWorkspace(input.workspace).groups.get(editor);
    target.tabs.push(makeTab(action.id, action.width, action.height));
    target.active = action.id;
    return response(input);
  });
  const after = h.run('add', action);
  assert.equal(after.selected, action.id);
  assert.equal(after.maximizedGroup, null);
  assert.equal(after.index.groups.get(editor).active, action.id);
  assert.deepEqual(after.index.groups.get(editor).tabs.map((item) => item.id), [main, 'workspace.mbt', action.id]);
  assert.deepEqual(history(after), [true, false]);
  assert.deepEqual(h.changes.map(({ type }) => type), ['initialize', 'maximize', 'add']);
  assert.equal(h.run('undo').selected, main);
  assert.deepEqual(h.state().workspace, before.workspace);
  assert.equal(h.run('redo').selected, action.id);
  assert.deepEqual(h.state().workspace, after.workspace);
});

test('add to an empty workspace uses the supplied IDs and is undoable as the first edit', () => {
  const h = harness();
  const action = { type: 'add', group: '__proto__', id: 'constructor', width: 2147483647, height: 0 };
  const group = makeGroup(action.group, [makeTab(action.id, action.width, action.height)]);
  h.reply((input) => {
    assert.deepEqual(input.action, action);
    assert.equal(input.workspace.root, null);
    return response({ ...input, workspace: { schema: 1, root: group } });
  });
  const after = h.run('add', action);
  assert.deepEqual(after.workspace.root, group);
  assert.equal(after.selected, action.id);
  const undone = h.run('undo');
  assert.equal(undone.workspace.root, null);
  assert.equal(undone.selected, null);
  assert.deepEqual(history(undone), [false, true]);
  assert.deepEqual(h.run('redo').workspace.root, group);
  assert.equal(h.state().selected, action.id);
});

test('remove targets closed and open tabs and favors the bridge-selected active sibling', () => {
  const h = harness();
  const workspace = preset('develop').workspace;
  const target = indexWorkspace(workspace).groups.get(terminal);
  target.tabs.push(makeTab('已关闭', 0, 0, true));
  h.run('import', { workspace });
  h.run('select', { id: main });
  h.run('maximize');
  for (const [id, active] of [['已关闭', 'terminal'], ['terminal', 'problems']]) {
    h.reply((input) => {
      assert.deepEqual(input.action, { type: 'remove', id });
      assert.ok(indexWorkspace(input.workspace).tabs.has(id));
      const target = indexWorkspace(input.workspace).groups.get(terminal);
      target.tabs = target.tabs.filter((item) => item.id !== id);
      target.active = active;
      return response(input);
    });
    const state = h.run('remove', { id });
    assert.equal(state.index.tabs.has(id), false);
    assert.equal(state.selected, active);
    assert.equal(state.maximizedGroup, null);
  }
  assert.deepEqual(h.changes.slice(-2).map(({ type }) => type), ['remove', 'remove']);
  assert.equal(h.run('undo').selected, 'terminal');
  assert.ok(h.state().index.tabs.has('terminal'));
  assert.equal(h.run('redo').selected, 'problems');
  assert.equal(h.state().index.tabs.has('terminal'), false);
});

test('remove prunes via the bridge, drops only the pruned policy, and can restore a final empty tree', () => {
  for (const mode of ['manual', 'overlays']) {
    const h = harness();
    const first = makeGroup('__proto__', [makeTab('a')]);
    const second = makeGroup('survivor', [makeTab('b')]);
    const workspace = { schema: 1, root: { type: 'split', id: 'split', axis: 'horizontal', ratio: 5000, first, second } };
    const saved = {
      workspace, width: 960, height: 490, preset: 'develop',
      priorities: { ['__proto__']: 10, survivor: 20 }, sizing: { ['__proto__']: { maxWidth: 250 } },
      ...(mode === 'manual' ? { manual: ['__proto__'] } : { overlays: { ['__proto__']: { ...rect, mode: 'rail' } } }),
    };
    h.run('load', { saved });
    const before = h.run('select', { id: 'a' });
    h.reply((input) => {
      assert.deepEqual(input.action, { type: 'remove', id: 'a' });
      assert.deepEqual(input.manual, ['__proto__']);
      return response({ ...input, workspace: { schema: 1, root: second } });
    });
    const pruned = h.run('remove', { id: 'a' });
    assert.deepEqual(pruned.workspace.root, second);
    assert.equal(pruned.index.splits.size, 0);
    assert.deepEqual([pruned.priorities, pruned.manual, pruned.sizing, pruned.overlays], [{ survivor: 20 }, [], {}, {}]);
    assert.equal(pruned.selected, 'b');
    h.reply((input) => {
      assert.deepEqual(input.action, { type: 'remove', id: 'b' });
      assert.deepEqual(input.manual, []);
      return response({ ...input, workspace: { schema: 1, root: null } });
    });
    const empty = h.run('remove', { id: 'b' });
    assert.equal(empty.workspace.root, null);
    assert.equal(empty.selected, null);
    assert.deepEqual(empty.priorities, {});
    assert.deepEqual(presetData(h.run('undo')), presetData(pruned));
    assert.deepEqual(presetData(h.run('undo')), presetData(before));
    assert.equal(h.state().selected, 'a');
    assert.equal(h.run('redo').selected, 'b');
    assert.equal(h.run('redo').workspace.root, null);
  }
});

test('invalid, locked and bridge-rejected edits leave selection, maximization and redo unchanged', () => {
  const h = harness();
  const workspace = preset('develop').workspace;
  indexWorkspace(workspace).groups.get(editor).tabs.push(makeTab('closed in locked group', 0, 0, true));
  h.run('import', { workspace });
  h.run('select', { id: main });
  h.run('lock', { id: editor });
  h.viewport(900);
  h.run('undo');
  const before = h.run('maximize');
  assert.deepEqual(history(before), [true, true]);
  const good = { group: terminal, id: 'new', width: 0, height: 1 };
  const callCount = h.calls.length, changeCount = h.changes.length;
  for (const patch of [{ group: '' }, { group: false }, { group: 'unknown' }, { id: '' }, { id: 2 },
    { id: main }, { id: editor }, { id: 'root-split' }, { width: -1 }, { width: 1.5 },
    { width: 2147483648 }, { height: '1' }, { height: undefined }]) {
    assert.ok(h.send('add', { ...good, ...patch }).error);
  }
  for (const id of ['', null, 'unknown', editor]) assert.ok(h.send('remove', { id }).error);
  assert.match(h.send('add', { ...good, group: editor }).error, /锁定/);
  for (const id of [main, 'closed in locked group']) assert.match(h.send('remove', { id }).error, /锁定/);
  assert.equal(h.calls.length, callCount);
  for (const [type, fields] of [['add', good], ['remove', { id: 'terminal' }]]) {
    h.reply(() => ({ error: 'bridge refused' }));
    assert.deepEqual(h.send(type, fields), { error: 'bridge refused' });
    assert.strictEqual(h.state(), before);
  }
  assert.equal(h.changes.length, changeCount);
  assert.equal(h.run('redo').width, 900);
});


test('a closed-only group loaded as locked can be unlocked but not locked again', () => {
  const h = harness();
  const workspace = preset('develop').workspace;
  const group = indexWorkspace(workspace).groups.get(terminal);
  group.active = null;
  for (const tab of group.tabs) tab.closed = true;
  const before = h.run('load', { saved: { workspace, width: 960, height: 490, preset: 'develop', locked: [terminal] } });
  assert.ok(before.lockedSplits.size > 0);
  const unlocked = h.run('lock', { id: terminal });
  assert.deepEqual(unlocked.locked, []);
  assert.deepEqual([...unlocked.lockedSplits], []);
  assert.deepEqual(h.calls.at(-1).locked, []);
  const count = h.calls.length;
  assert.strictEqual(h.run('lock', { id: terminal }), unlocked);
  assert.equal(h.calls.length, count);
  assert.deepEqual(h.run('undo').locked, [terminal]);
  assert.deepEqual(h.run('redo').locked, []);
});

test('remove at 400×320 prefers a positive visible active tab, then falls back to the source tree', () => {
  const explorer = 'explorer-group';
  for (const projection of ['folded', 'zero-area', 'all-hidden']) {
    const h = harness();
    h.run('initialize');
    const narrow = (input) => {
      assert.deepEqual([input.width, input.height], [400, 320]);
      const hidden = projection === 'zero-area' ? [inspector] : [explorer, inspector];
      const view = response(input, { hidden });
      if (projection === 'zero-area') view.groups[explorer] = { ...rect, width: 0 };
      if (projection === 'all-hidden') delete view.groups[editor];
      return view;
    };
    h.reply(narrow);
    h.run('viewport', { width: 400, height: 320 });
    h.run('select', { id: 'terminal' });
    h.reply((input) => {
      const group = indexWorkspace(input.workspace).groups.get(terminal);
      group.tabs.shift();
      group.active = 'problems';
      return narrow(input);
    });
    assert.equal(h.run('remove', { id: 'terminal' }).selected, 'problems');
    h.reply((input) => {
      const editorSplit = input.workspace.root.second.first;
      input.workspace.root.second.first = editorSplit.first;
      return narrow(input);
    });
    const selected = projection === 'all-hidden' ? 'files' : main;
    assert.equal(h.run('remove', { id: 'problems' }).selected, selected, projection);
    h.reply(narrow);
    assert.equal(h.run('undo').selected, 'problems');
    h.reply(narrow);
    assert.equal(h.run('redo').selected, selected);
  }
});


test('seven editing commands use the bridge action contract and exit maximization on a committed edit', () => {
  const wrap = (workspace, { zone, ratio, splitId, groupId }, newTab) => {
    const target = workspace.root.first;
    const group = makeGroup(groupId, [newTab]);
    const near = zone === 'left' || zone === 'top';
    workspace.root.first = { type: 'split', id: splitId, axis: zone === 'left' ? 'horizontal' : 'vertical',
      ratio, first: near ? group : target, second: near ? target : group };
  };
  const trials = [
    [{ type: 'move', id: main, target: terminal, index: 1 }, (workspace, action) => {
      const groups = indexWorkspace(workspace).groups;
      const source = groups.get(editor), target = groups.get(terminal);
      target.tabs.splice(action.index, 0, source.tabs.shift());
      source.active = 'workspace.mbt';
      target.active = main;
    }, main],
    [{ type: 'splitTab', id: main, target: 'explorer-group', zone: 'left', splitId: 'new-split', groupId: 'new-group', ratio: 3400 }, (workspace, action) => {
      const source = indexWorkspace(workspace).groups.get(editor);
      wrap(workspace, action, source.tabs.shift());
      source.active = 'workspace.mbt';
    }, main],
    [{ type: 'splitGroup', target: 'explorer-group', zone: 'top', splitId: 'new-split', groupId: 'new-group', id: 'fresh', width: 40, height: 50, ratio: 6400 }, (workspace, action) => {
      wrap(workspace, action, makeTab(action.id, action.width, action.height));
    }, 'fresh'],
    [{ type: 'merge', source: terminal, target: editor }, (workspace) => {
      const inner = workspace.root.second.first;
      inner.first.tabs.push(...inner.second.tabs);
      workspace.root.second.first = inner.first;
    }, 'terminal'],
    [{ type: 'ratio', id: 'root-split', ratio: 3500 }, (workspace, action) => { workspace.root.ratio = action.ratio; }, main],
    [{ type: 'equalize' }, (workspace) => { workspace.root.ratio = 5000; }, main],
    [{ type: 'closeMany', ids: [main, 'workspace.mbt'] }, (workspace) => {
      const target = indexWorkspace(workspace).groups.get(editor);
      for (const tab of target.tabs) tab.closed = true;
      target.active = null;
    }, 'files'],
  ];
  for (const [action, edit, expected] of trials) {
    const h = harness();
    const original = h.run('initialize');
    const maximized = h.run('maximize');
    h.reply((input) => {
      assert.deepEqual(input.action, action);
      return { error: 'bridge rejected' };
    });
    assert.deepEqual(h.send(action.type, action), { error: 'bridge rejected' });
    assert.strictEqual(h.state(), maximized);
    h.reply((input) => {
      assert.deepEqual(input.action, action);
      edit(input.workspace, input.action);
      return response(input);
    });
    const next = h.run(action.type, action);
    assert.equal(next.selected, expected, action.type);
    assert.equal(next.maximizedGroup, null);
    assert.deepEqual(h.run('undo').workspace, original.workspace);
    assert.deepEqual(h.run('redo').workspace, next.workspace);
    assert.equal(h.state().selected, expected);
  }
});

test('metadata defaults, safe special keys, atomic patch, and history/preset pruning', () => {
  const h = harness();
  const workspace = { schema: 1, root: makeGroup('group', [makeTab('__proto__'), makeTab('constructor')]) };
  h.run('import', { workspace });
  const defaults = { title: '', icon: '', data: null, dirty: false, pinned: false,
    groupMovable: true, acceptsDrop: true, zones: ['left', 'right', 'top', 'bottom', 'center'], blockedTargets: [],
    closable: true, movable: true, splittable: true };
  assert.deepEqual(tabMeta(h.state(), '__proto__'), defaults);
  const settings = { title: '<b>literal</b>', icon: '◈', dirty: true, data: { ['__proto__']: { values: [null, 3, false] } } };
  const calls = h.calls.length;
  const edited = h.run('metadata', { id: '__proto__', patch: settings });
  assert.equal(h.calls.length, calls, 'host-only edits do not solve layout');
  assert.deepEqual(edited.workspace, workspace);
  assert.ok(Object.hasOwn(edited.metadata, '__proto__'));
  assert.deepEqual(tabMeta(edited, '__proto__'), { ...defaults, ...settings });
  settings.data.__proto__.values[1] = 9;
  assert.equal(tabMeta(edited, '__proto__').data.__proto__.values[1], 3);
  assert.equal(Object.getPrototypeOf(edited.metadata), Object.prototype);
  assert.deepEqual(tabMeta(h.run('undo'), '__proto__'), defaults);
  assert.deepEqual(tabMeta(h.run('redo'), '__proto__'), tabMeta(edited, '__proto__'));
  const saved = JSON.parse(JSON.stringify(presetData(h.state())));
  saved.metadata.stale = { title: 'old' };
  h.run('reset');
  assert.deepEqual(h.state().metadata, {});
  const restored = h.run('load', { saved });
  assert.deepEqual(restored.metadata, edited.metadata);
  h.reply((input) => {
    input.workspace.root.tabs[0].closed = true;
    input.workspace.root.active = 'constructor';
    return response(input);
  });
  assert.deepEqual(h.run('close', { id: '__proto__' }).metadata, edited.metadata);
  h.reply((input) => {
    input.workspace.root.tabs.shift();
    return response(input);
  });
  assert.deepEqual(h.run('remove', { id: '__proto__' }).metadata, {});
  assert.deepEqual(h.run('undo').metadata, edited.metadata);
  assert.deepEqual(h.run('redo').metadata, {});
  const { metadata: _metadata, ...legacy } = saved;
  assert.deepEqual(tabMeta(h.run('load', { saved: legacy }), '__proto__'), defaults);
});

test('pinned and non-closable tabs fail single close, remove and the whole closeMany transaction', () => {
  const h = harness();
  const workspace = preset('develop').workspace;
  indexWorkspace(workspace).groups.get(terminal).tabs[1].closed = true;
  h.run('import', { workspace });
  h.run('metadata', { id: 'problems', patch: { pinned: true } });
  h.run('metadata', { id: main, patch: { closable: false } });
  const before = h.state(), calls = h.calls.length;
  for (const id of ['problems', main]) {
    assert.ok(h.send('close', { id }).error);
    assert.ok(h.send('remove', { id }).error);
    assert.ok(h.send('closeMany', { ids: ['files', id] }).error);
  }
  assert.ok(h.send('close', { id: { toJSON: () => main } }).error);
  assert.strictEqual(h.state(), before);
  assert.equal(h.calls.length, calls);
  h.reply((input) => {
    assert.deepEqual(input.action, { type: 'closeMany', ids: ['files'] });
    return response(input);
  });
  // The bridge receives the same IDs we validated, not a custom JSON replacement.
  assert.strictEqual(h.run('closeMany', { ids: Object.assign(['files'], { toJSON: () => [main] }) }), before);
});

test('failed or semantically unchanged metadata patches preserve redo and do not emit events', () => {
  const h = harness();
  h.run('initialize');
  h.run('metadata', { id: main, patch: { data: { a: [1, 2], b: null } } });
  h.viewport(900);
  const before = h.run('undo');
  const events = [];
  const unsubscribe = h.subscribe((event) => events.push(event));
  const cycle = {}; cycle.self = cycle;
  const getter = Object.defineProperty({}, 'title', { enumerable: true, get() { assert.fail('getter must not run'); } });
  const budget = Array.from({ length: 20 }).reduce((child) => [child, child], null);
  const patches = [null, [], { title: 3 }, { icon: false }, { pinned: 'true' }, { unknown: 1 }, { ['__proto__']: {} },
    { data: undefined }, { data: new Date() }, { data: NaN }, { data: [1, , 3] }, { data: { handler() {} } },
    { data: { list: 12n } }, { data: cycle }, { data: budget }, getter];
  for (const patch of patches) assert.match(h.send('metadata', { id: main, patch }).error, /标签元数据/);
  assert.ok(h.send('metadata', { id: 'missing', patch: {} }).error);
  assert.strictEqual(h.run('metadata', { id: main, patch: { data: { b: null, a: [1, 2] } } }), before);
  assert.deepEqual(events, []);
  unsubscribe();
  assert.equal(h.run('redo').width, 900);
  assert.deepEqual(events, []);
});

test('subscribers see precise committed differences, are isolated, and preview/rejected/no-op actions are silent', () => {
  const h = harness();
  h.run('initialize');
  const received = [];
  h.subscribe(() => { throw new Error('observer failed'); });
  const stop = h.subscribe((event, state) => received.push([event, state]));
  function take(action) {
    return received.splice(0).map(([event, state]) => {
      assert.equal(event.action, action);
      assert.strictEqual(state, h.state());
      return event;
    });
  }
  h.reply((input) => {
    indexWorkspace(input.workspace).groups.get(editor).active = 'workspace.mbt';
    return response(input);
  });
  h.run('activate', { id: 'workspace.mbt' });
  assert.deepEqual(take('activate'), [
    { type: 'activated', action: 'activate', id: 'workspace.mbt', group: editor, previous: main },
    { type: 'selection', action: 'activate', id: 'workspace.mbt', previous: main },
  ]);
  h.run('activate', { id: 'workspace.mbt' });
  h.preview({ type: 'drag', id: 'root-split', delta: 5 });
  h.reply(() => ({ error: 'refused' }));
  assert.ok(h.send('ratio', { id: 'root-split', ratio: 4000 }).error);
  h.run('move', { id: main, target: terminal, index: 0 }); // bridge echoes source: no edit
  assert.deepEqual(received, []);
  const before = h.state();
  h.reply((input) => {
    const groups = indexWorkspace(input.workspace).groups;
    const source = groups.get(editor), target = groups.get(terminal);
    target.tabs.unshift(source.tabs.shift());
    target.active = main;
    return response(input);
  });
  h.run('move', { id: main, target: terminal, index: 0 });
  const events = take('move');
  assert.deepEqual(events.filter(({ type }) => type === 'moved'), [
    { type: 'moved', action: 'move', id: main, source: editor, target: terminal, fromIndex: 0, index: 0 },
  ]);
  assert.equal(events.at(-1).type, 'layout');
  assert.deepEqual(h.run('undo').workspace, before.workspace);
  assert.ok(take('undo').some(({ type, source }) => type === 'moved' && source === terminal));
  h.reply((input) => {
    input.workspace.root.ratio = 6300;
    return response(input);
  });
  h.run('ratio', { id: 'root-split', ratio: 6300 });
  assert.deepEqual(take('ratio'), [
    { type: 'resized', action: 'ratio', kind: 'split', id: 'root-split', previous: 2050, next: 6300 },
    { type: 'layout', action: 'ratio' },
  ]);
  h.reply((input) => {
    const group = indexWorkspace(input.workspace).groups.get(terminal);
    for (const item of group.tabs) item.closed = true;
    group.active = null;
    return response(input);
  });
  h.run('closeMany', { ids: ['terminal', 'problems'] });
  assert.deepEqual(take('closeMany').filter(({ type }) => type === 'closed').map(({ id }) => id), ['terminal', 'problems']);
  h.run('metadata', { id: main, patch: { title: 'Display' } });
  assert.deepEqual(take('metadata'), [{ type: 'metadata', action: 'metadata', id: main }]);
  stop();
  h.viewport(700);
  assert.deepEqual(received, []);
});


test('reentrant event edits are queued after the current batch and cancellation is per subscription', () => {
  const h = harness();
  h.run('initialize');
  h.subscribe((event) => {
    if (event.type === 'activated') h.run('metadata', { id: main, patch: { dirty: true } });
  });
  const events = [];
  const collect = (event, state) => events.push([event.type, tabMeta(state, main).dirty]);
  const stop = h.subscribe(collect);
  h.subscribe(collect);
  stop();
  h.reply((input) => {
    indexWorkspace(input.workspace).groups.get(editor).active = 'workspace.mbt';
    return response(input);
  });
  h.run('activate', { id: 'workspace.mbt' });
  assert.deepEqual(events, [['activated', false], ['selection', false], ['metadata', true]]);
});

test('divider policies are reversible, survive preset restore, and disappear with pruned splits', () => {
  const h = harness();
  h.run('initialize');
  const id = 'editor-split';
  const saved = presetData(h.run('toggleDividerLock', { id }));
  assert.deepEqual(saved.dividerLocks, [id]);
  assert.deepEqual(h.calls.at(-1).dividerLocks, [id]);
  assert.equal(h.run('undo').lockedSplits.has(id), false);
  assert.equal(h.run('redo').lockedSplits.has(id), true);
  assert.deepEqual(h.run('reset').dividerLocks, []);
  assert.ok(h.run('load', { saved }).lockedSplits.has(id));
  const empty = h.run('import', { workspace: { schema: 1, root: null } });
  assert.deepEqual(empty.dividerLocks, []);
  assert.ok(h.run('undo').lockedSplits.has(id));
});

test('docking permissions validate and copy arrays, and never forward business data', () => {
  const h = harness();
  h.run('initialize');
  const zones = ['left', 'center'];
  const patch = { zones, blockedTargets: [terminal], acceptsDrop: false, groupMovable: false, data: 'private' };
  h.run('metadata', { id: main, patch });
  zones.push('right');
  h.viewport(900);
  const wire = h.calls.at(-1).permissions[main];
  assert.deepEqual(wire.zones, ['left', 'center']);
  assert.equal(wire.acceptsDrop, false);
  assert.equal(wire.groupMovable, false);
  assert.deepEqual(wire.blockedTargets, [terminal]);
  assert.ok(!Object.hasOwn(wire, 'data'));
  const before = h.state();
  for (const invalid of [{ zones: ['unknown'] }, { blockedTargets: [null] }, { acceptsDrop: 1 }]) {
    assert.ok(h.send('metadata', { id: main, patch: invalid }).error);
    assert.equal(h.state(), before);
  }
});

test('float geometry and transient maximize reuse the projection and preserve history', () => {
  const h = harness();
  h.run('initialize');
  const initial = h.run('overlayMode', { id: editor, mode: 'float' });
  const count = h.calls.length;
  const events = [];
  h.subscribe(event => events.push(event));
  const moved = h.run('overlay', { id: editor, rect: { ...rect, mode: 'float' } });
  assert.strictEqual(moved.layout, initial.layout);
  assert.strictEqual(moved.index, initial.index);
  assert.ok(events.some(e => e.type === 'resized' && e.kind === 'overlay'));
  const zoom = h.run('maximizeFloat', { id: editor });
  assert.equal(zoom.maximizedFloat, editor);
  assert.deepEqual(presetData(zoom), presetData(moved));
  assert.equal(h.calls.length, count);
  const undone = h.run('undo');
  assert.equal(undone.maximizedFloat, null);
  assert.deepEqual(undone.overlays, initial.overlays);
  h.run('maximizeFloat', { id: editor });
  assert.deepEqual(h.run('redo').overlays, moved.overlays);
  h.run('maximizeFloat', { id: editor });
  assert.equal(h.run('overlayMode', { id: editor, mode: 'rail' }).maximizedFloat, null);
});
