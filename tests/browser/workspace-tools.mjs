import assert from 'node:assert/strict';
import {
  bounds, byId, choose, contextAction, eventRows, folded, noError, openContext, openDisclosure,
  panel, ready, sourceGroup, sourceTree, tab, tabItem,
} from './helpers.mjs';

// Discover generated group IDs from the exported source tree, not internal session state.
const editorId = 'editor-group';
const terminalId = 'terminal-group';
const explorerId = 'explorer-group';
const inspectorId = 'inspector-group';
const divider = (page, id) => page.locator(`#scene [role="separator"][data-id="${id}"]`);

async function fill(page, fields) {
  for (const [id, value] of Object.entries(fields)) await byId(page, id).fill(String(value));
}

function* nodes(root) {
  if (!root) return;
  yield root;
  if (root.type === 'split') {
    yield* nodes(root.first);
    yield* nodes(root.second);
  }
}

function owner({ root }, id) {
  const group = [...nodes(root)].find((node) => node.type === 'group' && node.tabs.some((entry) => entry.id === id));
  assert.ok(group, `exported source tree contains tab ${id}`);
  return group;
}

async function setRatio(page, id, ratio) {
  await choose(page, { 'ratio-split': id });
  await fill(page, { 'ratio-value': ratio });
  await byId(page, 'apply-ratio').click();
  await noError(page);
}

export function registerWorkspaceTools(smoke) {
  smoke('whole-group edge preview leaves the tree intact and one undo restores it', async page => {
    await openDisclosure(page, 'workspace-tools');
    await choose(page, { 'tab-choice': 'terminal', 'dock-edge': 'bottom' });
    const initial = await sourceTree(page);
    await byId(page, 'preview-edge').click();
    assert.match(await byId(page, 'edge-result').innerText(), /960 × 242 px/);
    assert.deepEqual(await sourceTree(page), initial);
    await byId(page, 'commit-edge').click();
    await noError(page);
    const moved = await sourceTree(page);
    assert.equal(moved.root.axis, 'vertical');
    assert.deepEqual(moved.root.second, owner(initial, 'terminal'));
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), initial);
  });

  smoke('workspace controls create, split, merge and move stable tab IDs, with undo and redo', async (page) => {
    const scratch = 'smoke-scratch.mbt';
    const moving = 'workspace.mbt';
    await openDisclosure(page, 'workspace-tools');
    await openDisclosure(page, 'workspace-events');

    await choose(page, { 'split-target': terminalId, 'split-zone': 'top' });
    await fill(page, { 'split-ratio': 4200, 'split-group-tab-id': scratch });
    await byId(page, 'split-group').click();
    await noError(page);
    const created = await sourceTree(page);
    const scratchGroup = owner(created, scratch);
    assert.equal(scratchGroup.active, scratch);
    assert.deepEqual(scratchGroup.tabs, [{ id: scratch, closed: false, width: 120, height: 80 }]);
    const creationSplit = [...nodes(created.root)].find((node) => node.first?.id === scratchGroup.id);
    assert.ok(creationSplit, 'the new group is the first (top) child');
    assert.equal(creationSplit.second.id, terminalId);
    assert.equal(creationSplit.axis, 'vertical');
    assert.equal(creationSplit.ratio, 4200);
    await panel(page, scratchGroup.id).locator(`.tab-select[data-id="${scratch}"]`).waitFor({ state: 'visible' });

    await choose(page, { 'tab-choice': moving, 'split-target': explorerId, 'split-zone': 'bottom' });
    await fill(page, { 'split-ratio': 5600 });
    await byId(page, 'split-tab').click();
    await noError(page);
    const separated = await sourceTree(page);
    const separatedGroup = owner(separated, moving);
    assert.notEqual(separatedGroup.id, editorId);
    assert.equal(separatedGroup.active, moving);
    assert.deepEqual(separatedGroup.tabs, [{ id: moving, width: 260, height: 165, closed: false }]);
    const separationSplit = [...nodes(separated.root)].find((node) => node.second?.id === separatedGroup.id);
    assert.ok(separationSplit, 'the moved tab forms the second (bottom) child');
    assert.equal(separationSplit.first.id, explorerId);
    assert.equal(separationSplit.ratio, 5600);
    assert.deepEqual(sourceGroup(separated.root, editorId).tabs.map(({ id }) => id), ['main.mbt']);

    await choose(page, { 'merge-source': separatedGroup.id, 'merge-target': terminalId });
    await byId(page, 'merge-groups').click();
    await noError(page);
    const merged = await sourceTree(page);
    assert.equal(sourceGroup(merged.root, separatedGroup.id), undefined, 'the source group was pruned');
    assert.equal(owner(merged, moving).id, terminalId);
    assert.equal(owner(merged, moving).active, 'terminal', 'merge preserves the target active tab');
    assert.deepEqual(owner(merged, moving).tabs.map(({ id }) => id), ['terminal', 'problems', moving]);

    await choose(page, { 'tab-choice': scratch, 'move-target': terminalId });
    await fill(page, { 'move-index': 1 });
    await byId(page, 'move-tab').click();
    await noError(page);
    const moved = await sourceTree(page);
    assert.equal(sourceGroup(moved.root, scratchGroup.id), undefined, 'moving the only tab prunes its source');
    assert.equal(owner(moved, scratch).id, terminalId);
    assert.equal(owner(moved, scratch).active, scratch);
    assert.deepEqual(owner(moved, scratch).tabs.map(({ id }) => id), ['terminal', scratch, 'problems', moving]);
    assert.equal(await tab(page, scratch).getAttribute('aria-pressed'), 'true');
    await eventRows(page).filter({ hasText: scratch }).and(page.locator('[data-event-type="moved"][data-action="move"]')).first()
      .waitFor({ state: 'visible' });

    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), merged);
    // A duplicate ID is rejected before any state/event changes, preserving redo.
    const eventsBefore = await eventRows(page).allTextContents();
    await fill(page, { 'split-group-tab-id': scratch });
    await byId(page, 'split-group').click();
    assert.equal(await byId(page, 'workspace-tools-status').getAttribute('data-kind'), 'error');
    assert.deepEqual(await sourceTree(page), merged);
    assert.deepEqual(await eventRows(page).allTextContents(), eventsBefore);
    await byId(page, 'redo').click();
    assert.deepEqual(await sourceTree(page), moved);
  });

  smoke('apply ratio, equalize and double-click divider edit the source ratios as separate transactions', async (page) => {
    await openDisclosure(page, 'workspace-tools');
    const rootId = 'root-split';
    const rootDivider = divider(page, rootId);
    const original = await sourceTree(page);
    const beforeWidth = (await bounds(panel(page, explorerId))).width;

    await setRatio(page, rootId, 3700);
    const adjusted = await sourceTree(page);
    assert.deepEqual(adjusted, { ...original, root: { ...original.root, ratio: 3700 } });
    assert.ok((await bounds(panel(page, explorerId))).width > beforeWidth + 1,
      'increasing the first-side ratio increases the Explorer width');

    await rootDivider.dblclick();
    await noError(page);
    const reset = await sourceTree(page);
    assert.deepEqual(reset, { ...adjusted, root: { ...adjusted.root, ratio: 5000 } });
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), adjusted, 'one undo reverses the double-click');

    await byId(page, 'equalize').click();
    await noError(page);
    const equalized = await sourceTree(page);
    const splitRatios = (tree) => [...nodes(tree.root)].filter(({ type }) => type === 'split').map(({ id, ratio }) => [id, ratio]);
    assert.deepEqual(splitRatios(equalized), splitRatios(adjusted).map(([id]) => [id, 5000]));
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), adjusted, 'the whole equalize is one undo step');
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), original);
    assert.ok(await byId(page, 'undo').isDisabled());
  });

  smoke('named preset reload restores edited tab metadata, permissions and group policy without changing schema 1', async (page) => {
    const id = 'main.mbt';
    const title = 'Smoke custom editor';
    const icon = '★';
    const data = { resource: 'smoke://editor', flags: ['regression', 1] };
    const preset = 'Smoke policy and metadata';
    const original = await sourceTree(page);
    await choose(page, { 'tab-choice': id, 'policy-group': inspectorId });
    await openDisclosure(page, 'tab-metadata');
    await fill(page, { 'meta-title': title, 'meta-icon': icon, 'meta-data': JSON.stringify(data) });
    await byId(page, 'meta-dirty').check();
    for (const flag of ['closable', 'movable', 'splittable']) await byId(page, `meta-${flag}`).uncheck();
    await byId(page, 'apply-metadata').click();
    await noError(page);
    assert.equal(await tabItem(page, id).locator('.tab-title').innerText(), title);
    assert.equal(await tabItem(page, id).locator('.tab-icon').innerText(), icon);
    await tabItem(page, id).locator('.tab-dirty').waitFor({ state: 'visible' });

    await byId(page, 'policy-protected').check();
    await byId(page, 'apply-policy').click();
    await noError(page);
    await byId(page, 'compact').click();
    await panel(page, inspectorId).waitFor({ state: 'visible' });
    assert.equal(await folded(page, inspectorId).count(), 0, 'protected inspector is not auto-folded');
    assert.deepEqual(await sourceTree(page), original, 'metadata and adaptive policy do not change the schema 1 export');
    await fill(page, { 'preset-name': preset });
    await byId(page, 'save-preset').click();
    assert.notEqual(await byId(page, 'preset-status').getAttribute('data-kind'), 'error');

    await page.reload();
    await ready(page);
    assert.notEqual(await tabItem(page, id).locator('.tab-title').innerText(), title, 'fresh state starts without the preset');
    await choose(page, { 'saved-presets': preset });
    await byId(page, 'load-preset').click();
    assert.notEqual(await byId(page, 'preset-status').getAttribute('data-kind'), 'error');
    await choose(page, { 'tab-choice': id, 'policy-group': inspectorId });
    await openDisclosure(page, 'tab-metadata');
    assert.equal(await byId(page, 'meta-title').inputValue(), title);
    assert.equal(await byId(page, 'meta-icon').inputValue(), icon);
    assert.deepEqual(JSON.parse(await byId(page, 'meta-data').inputValue()), data);
    assert.ok(await byId(page, 'meta-dirty').isChecked());
    assert.ok(await byId(page, 'policy-protected').isChecked());
    assert.equal(await byId(page, 'viewport-width').inputValue(), '438');
    await panel(page, inspectorId).waitFor({ state: 'visible' });
    await openDisclosure(page, 'workspace-tools');
    await choose(page, { 'move-target': terminalId, 'split-target': terminalId });
    for (const flag of ['closable', 'movable', 'splittable']) assert.ok(!await byId(page, `meta-${flag}`).isChecked());
    assert.ok(await byId(page, 'move-tab').isDisabled(), 'movable=false blocks the direct move');
    await byId(page, 'meta-movable').check();
    await byId(page, 'apply-metadata').click();
    assert.ok(await byId(page, 'move-tab').isEnabled(), 're-enabling movable allows the direct move');
    assert.ok(await byId(page, 'split-tab').isDisabled(), 'splittable=false independently blocks splitting the tab out');
    await openContext(page, id);
    assert.ok(await contextAction(page, 'close').isDisabled(), 'closable=false also applies to the context menu');
    await page.keyboard.press('Escape');
    assert.deepEqual(await sourceTree(page), original);
  });
}
