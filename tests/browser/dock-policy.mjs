import assert from 'node:assert/strict';
import { bounds, byId, choose, noError, openDisclosure, panel, ready, sourceTree, tab } from './helpers.mjs';

const divider = (page, id) => page.locator(`#scene .divider[data-id="${id}"]`);
const selectSplit = (page, id) => choose(page, { 'ratio-split': id });

export function registerDockPolicy(smoke) {
  smoke('subtree equalization and independent divider locks survive undo, redo and reload', async page => {
    const before = await sourceTree(page);
    await openDisclosure(page, 'workspace-tools');
    await selectSplit(page, 'editor-split');
    await byId(page, 'lock-divider').click();
    assert.ok(await byId(page, 'equalize').isDisabled());
    assert.equal(await divider(page, 'editor-split').getAttribute('aria-disabled'), 'true');
    await selectSplit(page, 'main-split');
    await byId(page, 'equalize-subtree').click();
    assert.deepEqual(await sourceTree(page), before);
    await byId(page, 'preset-name').fill('divider-lock');
    await byId(page, 'save-preset').click();
    await page.reload();
    await ready(page);
    await choose(page, { 'saved-presets': 'divider-lock' });
    await byId(page, 'load-preset').click();
    await openDisclosure(page, 'workspace-tools');
    await selectSplit(page, 'editor-split');
    assert.ok(await byId(page, 'apply-ratio').isDisabled());
    await byId(page, 'lock-divider').click();
    await selectSplit(page, 'main-split');
    await byId(page, 'equalize-subtree').click();
    await noError(page);
    const after = await sourceTree(page);
    assert.equal(after.root.ratio, before.root.ratio);
    assert.equal(after.root.second.ratio, 5000);
    assert.equal(after.root.second.first.ratio, 5000);
    for (let i = 0; i < 3; i++) {
      await byId(page, 'undo').click();
      assert.deepEqual(await sourceTree(page), before);
      await byId(page, 'redo').click();
      assert.deepEqual(await sourceTree(page), after);
    }
  });

  smoke('direction and group policies reject both drag and explicit tools without changing layout', async page => {
    const before = await sourceTree(page);
    await openDisclosure(page, 'tab-metadata');
    await byId(page, 'zone-bottom').uncheck();
    await byId(page, 'meta-groupMovable').uncheck();
    await byId(page, 'blocked-targets').fill('terminal-group');
    await byId(page, 'apply-metadata').click();
    assert.equal(await panel(page, 'editor-group').locator('.group-grip').count(), 0);
    await openDisclosure(page, 'workspace-tools');
    await choose(page, { 'move-target': 'terminal-group' });
    await byId(page, 'move-tab').click();
    assert.equal(await byId(page, 'workspace-tools-status').getAttribute('data-kind'), 'error');
    await tab(page, 'main.mbt').scrollIntoViewIfNeeded();
    const a = await bounds(tab(page, 'main.mbt')), b = await bounds(byId(page, 'surface'));
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 3, { steps: 5 });
    await page.mouse.up();
    assert.match(await byId(page, 'status').innerText(), /cannot dock bottom/);
    assert.deepEqual(await sourceTree(page), before);
  });

  smoke('divider drag snaps to configured step and double click can reset a subtree or do nothing', async page => {
    await openDisclosure(page, 'workspace-tools');
    await byId(page, 'drag-step').fill('20');
    const bar = divider(page, 'root-split');
    await bar.scrollIntoViewIfNeeded();
    const before = await bounds(bar);
    const surface = await bounds(byId(page, 'surface'));
    const x = before.x + before.width / 2, y = before.y + before.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 27 * surface.width / 960, y, { steps: 4 });
    await page.mouse.up();
    assert.ok(Math.abs((await bounds(bar)).x - before.x - 20 * surface.width / 960) < 1);
    const moved = await sourceTree(page);
    await choose(page, { 'divider-double': 'none' });
    await bar.dblclick();
    assert.deepEqual(await sourceTree(page), moved);
    await choose(page, { 'divider-double': 'equalizeSubtree' });
    await bar.dblclick();
    const tree = await sourceTree(page);
    assert.equal(tree.root.ratio, 5000);
    assert.equal(tree.root.second.first.ratio, 5000);
  });
}
