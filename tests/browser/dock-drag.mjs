import assert from 'node:assert/strict';
import { bounds, byId, panel, sourceGroup, sourceTree, tab, tabItem, noError, addTab, openTabManagement, openContext, contextAction } from './helpers.mjs';

const grip = (page, id) => panel(page, id).locator('.group-grip');
async function drag(page, source, target, dx, dy) {
  await source.scrollIntoViewIfNeeded();
  const start = await bounds(source), end = await bounds(target);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + dx * end.width, end.y + dy * end.height, { steps: 8 });
}

export function registerDockDrag(smoke) {
  smoke('group grip docks to the outer edge, preserving the complete group and undo', async page => {
    const before = await sourceTree(page);
    await drag(page, grip(page, 'terminal-group'), byId(page, 'surface'), .5, .995);
    await page.waitForFunction(() => !document.querySelector('#preview').hidden && document.querySelector('#preview').style.width === '100%');
    const preview = await bounds(byId(page, 'preview'));
    await page.mouse.up();
    await noError(page);
    const after = await sourceTree(page);
    assert.equal(after.root.axis, 'vertical');
    assert.deepEqual(after.root.second, sourceGroup(before.root, 'terminal-group'));
    assert.deepEqual(await bounds(panel(page, 'terminal-group')), preview);
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), before);
  });

  smoke('group center drag merges in order and Shift targets the parent split', async page => {
    const dest = panel(page, 'editor-group');
    await drag(page, grip(page, 'inspector-group'), dest, .5, .5);
    await page.mouse.up();
    await noError(page);
    const merged = await sourceTree(page);
    assert.equal(sourceGroup(merged.root, 'editor-group').active, 'inspector');
    assert.equal(sourceGroup(merged.root, 'inspector-group'), undefined);
    await byId(page, 'undo').click();
    await page.keyboard.down('Shift');
    await drag(page, grip(page, 'inspector-group'), dest, .88, .5);
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await noError(page);
    const tree = await sourceTree(page);
    assert.equal(tree.root.second.first.id, 'editor-split');
    assert.equal(tree.root.second.second.id, 'inspector-group');
    assert.notEqual(tree.root.second.id, 'main-split');
  });

  smoke('tab insertion marker supports cancellation, reorder and cross-group insertion', async page => {
    const before = await sourceTree(page);
    for (const cancel of [true, false]) {
      await drag(page, tab(page, 'workspace.mbt'), tabItem(page, 'main.mbt'), .18, .5);
      await byId(page, 'insert-marker').waitFor({ state: 'visible' });
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.ok(await byId(page, 'insert-marker').isHidden());
      if (cancel) assert.deepEqual(await sourceTree(page), before);
    }
    const ids = async () => sourceGroup((await sourceTree(page)).root, 'editor-group').tabs.map(t => t.id);
    assert.deepEqual(await ids(), ['workspace.mbt', 'main.mbt']);
    await drag(page, tab(page, 'terminal'), tabItem(page, 'main.mbt'), .2, .5);
    await page.mouse.up();
    assert.deepEqual(await ids(), ['workspace.mbt', 'terminal', 'main.mbt']);
  });

  smoke('insertion uses open positions even when pinned visual order differs and a slot is closed', async page => {
    await openTabManagement(page);
    await addTab(page, 'p', 'editor-group');
    await addTab(page, 'q', 'editor-group');
    await openContext(page, 'p');
    await contextAction(page, 'pin').click();
    await tabItem(page, 'workspace.mbt').locator('.tab-close').click();
    const before = await sourceTree(page);
    await drag(page, tab(page, 'q'), tabItem(page, 'main.mbt'), .15, .5);
    await page.mouse.up();
    await noError(page);
    const group = sourceGroup((await sourceTree(page)).root, 'editor-group');
    assert.deepEqual(group.tabs.map(t => t.id), ['q', 'workspace.mbt', 'main.mbt', 'p']);
    assert.ok(group.tabs[1].closed);
    const visual = await panel(page, 'editor-group').locator('.tab-item').evaluateAll(items => items.map(i => i.dataset.tabId));
    assert.deepEqual(visual, ['p', 'q', 'main.mbt']);
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), before);
  });

  smoke('stationary drag scrolls an overflowing tab lane and blur cancels without editing', async page => {
    await openTabManagement(page);
    for (let i = 0; i < 6; i++) await addTab(page, `long-name-${i}.mbt`, 'editor-group');
    const before = await sourceTree(page);
    const lane = panel(page, 'editor-group').locator('.tab-lane');
    await lane.evaluate(el => { el.scrollLeft = 0; });
    await drag(page, tab(page, 'terminal'), lane, .99, .5);
    await page.waitForFunction(() => document.querySelector('[data-group-id="editor-group"] .tab-lane').scrollLeft > 70);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    assert.ok(await byId(page, 'insert-marker').isHidden());
    assert.deepEqual(await sourceTree(page), before);
  });
}
