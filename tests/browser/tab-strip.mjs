import assert from 'node:assert/strict';
import {
  addTab, bounds, byId, choose, contextAction, contextMenu, eventRows, noError, openContext,
  openDisclosure, openTabManagement, panel, sourceGroup, sourceTree, tab, tabItem, tools,
} from './helpers.mjs';

const editorId = 'editor-group';

async function importWorkspace(page, workspace) {
  await byId(page, 'import-button').click();
  await byId(page, 'import-text').fill(JSON.stringify(workspace));
  await page.locator('#import-form button[type=submit]').click();
  await byId(page, 'import-dialog').waitFor({ state: 'hidden' });
}

const afterPaint = (page) => page.evaluate(() => new Promise((done) =>
  requestAnimationFrame(() => requestAnimationFrame(done))));

async function assertNoHorizontalOverflow(page, width) {
  if (page.viewportSize()?.width !== width) await page.setViewportSize({ width, height: 1000 });
  // Allow the scene's ResizeObserver and its queued style/layout work to run.
  await afterPaint(page);
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    root: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.ok(metrics.root <= metrics.viewport + 1 && metrics.body <= metrics.viewport + 1,
    `page overflows at ${width}px: ${JSON.stringify(metrics)}`);
}

async function tabCenterInLane(locator) {
  return locator.evaluate((button) => {
    const lane = button.closest('.tab-lane').getBoundingClientRect();
    const { left, right } = button.getBoundingClientRect();
    const center = (left + right) / 2;
    return center >= lane.left && center <= lane.right;
  });
}

async function editorSourceOrder(page) {
  return sourceGroup((await sourceTree(page)).root, editorId).tabs.map(({ id }) => id);
}

async function editorVisualOrder(page) {
  return panel(page, editorId).locator('.tab-item').evaluateAll((items) => items.map((item) => item.dataset.tabId));
}

async function editorWithPin(page) {
  const main = 'main.mbt';
  const pinned = 'workspace.mbt';
  const third = 'smoke-third.mbt';
  await openTabManagement(page);
  await addTab(page, third, editorId);
  assert.deepEqual(await editorSourceOrder(page), [main, pinned, third]);
  await openContext(page, pinned);
  await contextAction(page, 'pin').click();
  assert.deepEqual(await editorVisualOrder(page), [pinned, main, third]);
  assert.deepEqual(await editorSourceOrder(page), [main, pinned, third], 'pinning changes display, not the saved order');
  return { main, pinned, third };
}

export function registerTabStrip(smoke) {
  smoke('right-click pin, close others and close all respect tab permissions and batch undo', async (page) => {
    const keep = 'main.mbt';
    const pinned = 'workspace.mbt';
    const notClosable = 'guard.mbt';
    const ordinary = ['one.mbt', 'two.mbt'];
    await openTabManagement(page);
    for (const id of [notClosable, ...ordinary]) await addTab(page, id, editorId);
    await openDisclosure(page, 'tab-metadata');
    await choose(page, { 'tab-choice': notClosable });
    await byId(page, 'meta-closable').uncheck();
    await byId(page, 'apply-metadata').click();

    await openContext(page, pinned);
    await contextAction(page, 'pin').click();
    await contextMenu(page).waitFor({ state: 'hidden' });
    await tabItem(page, pinned).locator('.tab-title').waitFor({ state: 'visible' });
    assert.notEqual(await tabItem(page, pinned).getAttribute('data-pinned'), null);

    await tab(page, keep).click();
    const before = await sourceTree(page);
    await tab(page, keep).press('Shift+F10');
    await contextMenu(page).waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await contextMenu(page).waitFor({ state: 'hidden' });
    assert.ok(await tab(page, keep).evaluate((element) => element === document.activeElement), 'Escape restores tab focus');
    await openContext(page, keep);
    await contextAction(page, 'close-others').click();
    await contextMenu(page).waitFor({ state: 'hidden' });
    await noError(page);
    const openInEditor = ({ root }) => sourceGroup(root, editorId).tabs.filter(({ closed }) => !closed).map(({ id }) => id);
    const closedOthers = await sourceTree(page);
    assert.deepEqual(openInEditor(closedOthers), [keep, pinned, notClosable]);
    for (const id of ordinary) await tab(page, id).waitFor({ state: 'hidden' });
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), before, 'one undo reopens all tabs closed by the batch');
    assert.notEqual(await tabItem(page, pinned).getAttribute('data-pinned'), null, 'batch undo does not undo the earlier pin');
    await byId(page, 'redo').click();
    assert.deepEqual(await sourceTree(page), closedOthers);

    await openContext(page, keep);
    await contextAction(page, 'close-all').click();
    await contextMenu(page).waitFor({ state: 'hidden' });
    assert.deepEqual(openInEditor(await sourceTree(page)), [pinned, notClosable]);
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), closedOthers);

    // Restore the open candidates first so disabled actions prove the lock, not
    // merely the absence of closable tabs.
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), before);
    await tools(page, editorId);
    await byId(page, 'toggle-lock').click();
    await openContext(page, keep);
    assert.ok(await contextAction(page, 'close-others').isDisabled());
    assert.ok(await contextAction(page, 'close-all').isDisabled());
    await page.keyboard.press('Escape');
  });

  smoke('a locked editor can reopen a closed tab but cannot pin it from the context menu', async (page) => {
    const id = 'workspace.mbt';
    const reopen = byId(page, 'closed-tabs').getByRole('button', { name: `重开 ${id}`, exact: true });
    const close = panel(page, editorId).locator(`.tab-close[data-id="${id}"]`);
    await close.click();
    await noError(page);
    await tab(page, id).waitFor({ state: 'hidden' });
    const closed = sourceGroup((await sourceTree(page)).root, editorId);
    assert.equal(closed.tabs.find((item) => item.id === id).closed, true);

    await tools(page, editorId);
    await byId(page, 'toggle-lock').click();
    assert.equal(await byId(page, 'toggle-lock').getAttribute('aria-pressed'), 'true');
    await reopen.click();
    await noError(page);
    assert.equal(await byId(page, 'toggle-lock').getAttribute('aria-pressed'), 'true', 'reopening does not unlock the group');
    assert.equal(await tab(page, id).getAttribute('aria-pressed'), 'true');
    await reopen.waitFor({ state: 'hidden' });
    const reopened = sourceGroup((await sourceTree(page)).root, editorId);
    assert.deepEqual(reopened, { ...closed, active: id,
      tabs: closed.tabs.map((item) => item.id === id ? { ...item, closed: false } : item),
    });

    await openContext(page, id);
    assert.ok(await contextAction(page, 'pin').isDisabled(), 'the lock blocks pinning from the context menu');
    await page.keyboard.press('Enter');
    assert.equal(await tabItem(page, id).getAttribute('data-pinned'), null);
    await page.keyboard.press('Escape');
    await contextMenu(page).waitFor({ state: 'hidden' });
    assert.ok(await tab(page, id).evaluate((element) => element === document.activeElement));
  });

  smoke('right arrow from a pinned tab activates the next tab in pinned-first display order', async (page) => {
    const { main, pinned, third } = await editorWithPin(page);
    await tab(page, pinned).click();
    assert.equal(await tab(page, pinned).getAttribute('aria-pressed'), 'true');
    await tab(page, pinned).press('ArrowRight');
    assert.equal(await tab(page, main).getAttribute('aria-pressed'), 'true', 'the next visible tab after the pin is main.mbt');
    assert.ok(await tab(page, main).evaluate((element) => element === document.activeElement));
    assert.deepEqual(await editorSourceOrder(page), [main, pinned, third]);
  });

  smoke('moving an ordinary tab right crosses the pinned source slot and swaps the ordinary tabs', async (page) => {
    const { main, pinned, third } = await editorWithPin(page);
    await tab(page, main).click();
    await byId(page, 'tab-right').click();
    await noError(page);
    assert.deepEqual(await editorVisualOrder(page), [pinned, third, main], 'right move swaps the two ordinary tabs in the strip');
    assert.equal((await editorSourceOrder(page)).at(-1), main, 'main moves across the pinned slot in source order');
    assert.equal(await tab(page, main).getAttribute('aria-pressed'), 'true');
    await byId(page, 'undo').click();
    assert.deepEqual(await editorSourceOrder(page), [main, pinned, third]);
    assert.deepEqual(await editorVisualOrder(page), [pinned, main, third], 'undo restores order without undoing the pin');
  });

  smoke('overflow menu activates a clipped tab and reports the activation without narrow-page overflow', async (page) => {
    const id = 'smoke-overflow-group';
    const ids = Array.from({ length: 12 }, (_, i) => `smoke-overflow-tab-${String(i + 1).padStart(2, '0')}.mbt`);
    const last = ids.at(-1);
    await importWorkspace(page, { schema: 1, root: { type: 'group', id, active: ids[0],
      tabs: ids.map((tabId) => ({ id: tabId, width: 120, height: 80, closed: false })),
    } });
    await byId(page, 'compact').click();
    await openDisclosure(page, 'tab-metadata');
    await openDisclosure(page, 'workspace-tools');
    await openDisclosure(page, 'workspace-events');
    const overflow = panel(page, id).locator('.tab-overflow');
    const menu = page.locator('.tab-overflow-menu[role="menu"]');
    await assertNoHorizontalOverflow(page, 320);
    assert.equal(await tabCenterInLane(tab(page, last)), false, 'the last tab is initially clipped');
    await overflow.click();
    await menu.waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(page, 320);
    const menuBox = await bounds(menu);
    assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 321, 'the open menu fits the narrow viewport');
    await menu.locator(`.tab-overflow-option[data-tab-id="${last}"]`).click();
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await tab(page, last).getAttribute('aria-pressed'), 'true');
    assert.ok(await tabCenterInLane(tab(page, last)), 'activation scrolls the selected tab into the strip');
    const events = eventRows(page).and(page.locator('[data-event-type="activated"][data-action="activate"]')).filter({ hasText: last });
    await events.first().waitFor({ state: 'visible' });
    assert.equal(await events.count(), 1, 'one user choice produces one activation event for the tab');
    assert.equal((await sourceTree(page)).root.active, last);
    for (const width of [320, 390, 768]) await assertNoHorizontalOverflow(page, width);
  });
}
