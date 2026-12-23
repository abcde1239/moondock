import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import {
  addTab, bounds, byId, folded, noError, openTabManagement, panel, ready, sourceGroup, sourceTree, tab, tools,
} from './helpers.mjs';
import { registerTabActions } from './tab-actions.mjs';
import { registerLifecycle } from './panel-lifecycle.mjs';
import { registerViews } from './dock-views.mjs';
import { registerSdk } from './sdk.mjs';
import { registerWorkspaceTools } from './workspace-tools.mjs';
import { registerDockPolicy } from './dock-policy.mjs';
import { registerFloating } from './floating.mjs';
import { registerDockDrag } from './dock-drag.mjs';
import { registerTabStrip } from './tab-strip.mjs';

const root = fileURLToPath(new URL('../../playground/', import.meta.url));
const engine = process.env.MOONDOCK_ENGINE ?? resolve(root, 'engine.js');
const formats = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let browser;
let server;
let url;

before(async () => {
  // Fail before launching Chrome if there is no engine; never silently skip.
  const bridge = await readFile(engine);
  const publicRoot = await realpath(root);
  server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
      const format = formats[extname(relative)];
      if (!format) throw new Error('Not a playground asset');
      const folder = relative.startsWith('dist/web/') ? 'packages/web' : relative.startsWith('dist/examples/') ? 'examples' : null;
      const base = folder ? await realpath(resolve(publicRoot, '..', folder)) : publicRoot;
      const path = folder ? relative.split('/').slice(2).join('/') : relative;
      const file = (relative === 'engine.js' || relative === 'dist/web/engine.js') ? null : await realpath(resolve(base, path));
      if (file && !file.startsWith(base + sep)) throw new Error('Outside playground');
      const body = file ? await readFile(file) : bridge;
      response.writeHead(200, { 'Content-Type': `${format}; charset=utf-8`, 'Cache-Control': 'no-store' });
      response.end(body);
    } catch {
      if (!response.headersSent) response.writeHead(404);
      response.end();
    }
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', accept);
  });
  url = `http://127.0.0.1:${server.address().port}/`;
  const channel = process.env.MOONDOCK_BROWSER_CHANNEL?.trim();
  browser = await chromium.launch(channel ? { channel } : {});
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    if (server?.listening) await new Promise((accept, reject) => server.close((err) => err ? reject(err) : accept()));
  }
});

function smoke(name, run) {
  test(name, { timeout: 30000 }, async () => {
    const context = await browser.newContext({ viewport: { width: 1510, height: 1000 } });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(url);
      await ready(page);
      try {
        await run(page);
      } catch (error) {
        if (errors.length) throw new Error(`Uncaught page errors: ${errors.join('; ')}`, { cause: error });
        throw error;
      }
      assert.deepEqual(errors, [], 'no uncaught page errors');
    } finally {
      await context.close();
    }
  });
}

async function removeTab(page, id) {
  await byId(page, 'tab-choice').selectOption(id);
  await byId(page, 'remove-tab').click();
  await noError(page);
}

async function viewport(page, axis, size) {
  const input = byId(page, `viewport-${axis}`);
  await input.fill(String(size));
  await input.press('Tab');
  await noError(page);
  assert.equal(await input.inputValue(), String(size));
}

async function fixedWidth(page, id, width) {
  await tools(page, id);
  await byId(page, 'fixed-width').fill(String(width));
  await byId(page, 'apply-sizing').click();
  await noError(page);
}

async function centerDock(page, tabId, groupId, verifyPreview) {
  const from = tab(page, tabId);
  await from.scrollIntoViewIfNeeded();
  const [a, b] = await Promise.all([bounds(from), bounds(panel(page, groupId))]);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    if (verifyPreview) await verifyPreview();
  } finally {
    await page.mouse.up();
  }
  await byId(page, 'preview').waitFor({ state: 'hidden' });
}

smoke('responsive scene and closing a tab by its own control', async (page) => {
  for (const width of [320, 390, 768, 1510]) {
    await page.setViewportSize({ width, height: 1000 });
    // fitSurface adjusts the scene in a ResizeObserver after the viewport changes.
    await page.waitForFunction((size) => innerWidth === size &&
      document.documentElement.scrollWidth <= size + 1, width, { timeout: 3000 })
      .catch((error) => { throw new Error(`Horizontal overflow at ${width}px`, { cause: error }); });
    await tab(page, 'main.mbt').waitFor({ state: 'visible' });
  }
  const close = panel(page, 'explorer-group').locator('.tab-close[data-id="files"]');
  await close.hover();
  assert.match(await tab(page, 'files').evaluate((node) => getComputedStyle(node).boxShadow), /inset/);
  assert.doesNotMatch(await close.evaluate((node) => getComputedStyle(node).boxShadow), /inset/,
    'the close button must not inherit the active tab highlight');
  await close.click();
  await noError(page);
  assert.equal((await sourceTree(page)).root.first.tabs.find((entry) => entry.id === 'files').closed, true);
  await tab(page, 'files').waitFor({ state: 'hidden' });
  await byId(page, 'undo').click();
  await tab(page, 'files').waitFor({ state: 'visible' });
  assert.ok(await byId(page, 'undo').isDisabled(), 'one close click should produce exactly one transaction');
});

smoke('fixed inspector preset loads at 580 and restores at 633, not 632', async (page) => {
  const id = 'inspector-group';
  await fixedWidth(page, id, 200);
  await byId(page, 'compact').click();
  await viewport(page, 'width', 580);
  await folded(page, id).waitFor({ state: 'visible' });
  await byId(page, 'preset-name').fill('Fixed inspector');
  await byId(page, 'save-preset').click();
  await page.reload();
  await ready(page);
  await byId(page, 'saved-presets').selectOption('Fixed inspector');
  await byId(page, 'load-preset').click();
  assert.notEqual(await byId(page, 'preset-status').getAttribute('data-kind'), 'error');
  assert.equal(await byId(page, 'viewport-width').inputValue(), '580');
  assert.match(await byId(page, 'required').innerText(), /^617\s*×/);
  await folded(page, id).waitFor({ state: 'visible' });
  await viewport(page, 'width', 632);
  await folded(page, id).waitFor({ state: 'visible' });
  await viewport(page, 'width', 633);
  await folded(page, id).waitFor({ state: 'hidden' });
  await panel(page, id).waitFor({ state: 'visible' });
});

smoke('a pinned divider cannot change geometry, source ratio or undo history', async (page) => {
  await fixedWidth(page, 'explorer-group', 220);
  const divider = page.locator('#scene [role="separator"][data-id="root-split"]');
  await divider.scrollIntoViewIfNeeded();
  const before = await bounds(divider);
  const original = await sourceTree(page);
  await divider.press('ArrowRight'); // +12 logical pixels
  await noError(page);
  const after = await bounds(divider);
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(after[key] - before[key]) <= 1);
  assert.deepEqual(await sourceTree(page), original);
  await byId(page, 'undo').click();
  await tools(page, 'explorer-group');
  assert.equal(await byId(page, 'fixed-width').inputValue(), '');
  assert.ok(await byId(page, 'undo').isDisabled());
});

smoke('a fixed-width source at zero split ratio can center-dock; preview matches commit', async (page) => {
  const leaf = (id, tabId) => ({ type: 'group', id, active: tabId,
    tabs: [{ id: tabId, width: 0, height: 60, closed: false }] });
  const workspace = { schema: 1, root: { type: 'split', id: 'split', axis: 'horizontal', ratio: 0,
    first: leaf('source', 'moved'), second: leaf('anchor', 'stays') } };
  await byId(page, 'import-button').click();
  await byId(page, 'import-text').fill(JSON.stringify(workspace));
  await page.locator('#import-form button[type=submit]').click();
  await byId(page, 'import-dialog').waitFor({ state: 'hidden' });
  await fixedWidth(page, 'source', 150);
  let predicted;
  await centerDock(page, 'moved', 'anchor', async () => {
    predicted = await bounds(byId(page, 'preview'));
    assert.equal(await byId(page, 'preview-label').innerText(), '合并标签');
  });
  await noError(page);
  const actual = await bounds(panel(page, 'anchor'));
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - predicted[key]) <= 1, key);
  const merged = await sourceTree(page);
  assert.equal(merged.root.id, 'anchor');
  assert.equal(merged.root.active, 'moved');
  assert.deepEqual(merged.root.tabs.map(({ id }) => id), ['stays', 'moved']);
});

smoke('a rejected narrow dock preserves the source tree and redo branch', async (page) => {
  const original = await sourceTree(page);
  await byId(page, 'compact').click();
  await viewport(page, 'height', 360);
  await centerDock(page, 'workspace.mbt', 'terminal-group', () => bounds(byId(page, 'preview')));
  const docked = await sourceTree(page);
  assert.notDeepEqual(docked, original);
  await byId(page, 'undo').click();
  await byId(page, 'undo').click();
  assert.equal(await byId(page, 'viewport-height').inputValue(), '320');
  await centerDock(page, 'workspace.mbt', 'terminal-group');
  assert.equal(await byId(page, 'status').getAttribute('data-kind'), 'error');
  assert.deepEqual(await sourceTree(page), original);
  await byId(page, 'redo').click();
  assert.equal(await byId(page, 'viewport-height').inputValue(), '360');
  await byId(page, 'redo').click();
  assert.deepEqual(await sourceTree(page), docked);
});

smoke('locked keyboard reorder is ignored and overlay groups can return to the tree', async (page) => {
  const original = await sourceTree(page);
  await tools(page, 'editor-group');
  await byId(page, 'toggle-lock').click();
  await tab(page, 'main.mbt').press('Shift+ArrowRight');
  assert.deepEqual(await sourceTree(page), original);
  assert.ok(await byId(page, 'float-group').isDisabled());
  await byId(page, 'toggle-lock').click();
  await byId(page, 'rail-group').click();
  const rail = page.locator('.overlay-rail-button[data-group-id="editor-group"]');
  const drawer = page.locator('.overlay-drawer[data-group-id="editor-group"]');
  await rail.click();
  await drawer.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  assert.equal(await rail.getAttribute('aria-expanded'), 'false');
  await rail.click();
  await drawer.locator('.overlay-return').click();
  await panel(page, 'editor-group').waitFor({ state: 'visible' });
  await byId(page, 'float-group').click();
  const floating = page.locator('.overlay-float[data-group-id="editor-group"]');
  await floating.locator('.overlay-return').click();
  await panel(page, 'editor-group').waitFor({ state: 'visible' });
  assert.deepEqual(await sourceTree(page), original);
});

smoke('add activates a 120 × 80 tab; duplicate ID preserves the tree and remove can be undone', async (page) => {
  const id = 'smoke-added.mbt';
  const groupId = 'editor-group';
  const original = await sourceTree(page);
  const originalGroup = sourceGroup(original.root, groupId);
  assert.ok(originalGroup, 'development layout has an editor group');
  await openTabManagement(page);
  await addTab(page, id, groupId);
  await noError(page);
  await panel(page, groupId).locator(`.tab-select[data-id="${id}"][aria-pressed="true"]`).waitFor({ state: 'visible' });
  const added = await sourceTree(page);
  const editedGroup = sourceGroup(added.root, groupId);
  assert.equal(editedGroup?.active, id);
  assert.deepEqual(editedGroup.tabs, [...originalGroup.tabs, { id, width: 120, height: 80, closed: false }]);

  await addTab(page, id, 'terminal-group'); // IDs are unique across groups, not just within the target.
  assert.equal(await byId(page, 'status').getAttribute('data-kind'), 'error');
  const managementStatus = byId(page, 'tab-management-status');
  assert.equal(await managementStatus.getAttribute('data-kind'), 'error');
  assert.match(await managementStatus.innerText(), /ID 已存在/);
  assert.deepEqual(await sourceTree(page), added);

  await removeTab(page, id);
  await tab(page, id).waitFor({ state: 'detached' });
  assert.deepEqual(sourceGroup((await sourceTree(page)).root, groupId)?.tabs, originalGroup.tabs,
    'remove deletes the entry rather than closing it');
  await byId(page, 'undo').click();
  await tab(page, id).waitFor({ state: 'visible' });
  assert.deepEqual(await sourceTree(page), added);
  await byId(page, 'undo').click();
  assert.deepEqual(await sourceTree(page), original);
  assert.ok(await byId(page, 'undo').isDisabled(), 'the rejected add did not create an undo entry');
});

smoke('an imported empty tree creates main-group and returns to empty after removing its last tab', async (page) => {
  const empty = { schema: 1, root: null };
  const id = 'smoke-first.mbt';
  await byId(page, 'import-button').click();
  await byId(page, 'import-text').fill(JSON.stringify(empty));
  await page.locator('#import-form button[type=submit]').click();
  await byId(page, 'import-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(await sourceTree(page), empty);

  await openTabManagement(page);
  assert.equal(await byId(page, 'add-tab-group').inputValue(), 'main-group');
  await addTab(page, id);
  await noError(page);
  await panel(page, 'main-group').waitFor({ state: 'visible' });
  assert.equal(await tab(page, id).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await sourceTree(page), { schema: 1, root: {
    type: 'group', id: 'main-group', active: id, tabs: [{ id, width: 120, height: 80, closed: false }],
  } });

  await removeTab(page, id);
  await panel(page, 'main-group').waitFor({ state: 'detached' });
  assert.deepEqual(await sourceTree(page), empty);
});

smoke('an imported empty editor group retains its lock but can be unlocked and accept a tab', async (page) => {
  const groupId = 'editor-group';
  const lock = byId(page, 'toggle-lock');
  await tools(page, groupId);
  await lock.click();
  assert.equal(await lock.getAttribute('aria-pressed'), 'true');

  const workspace = { schema: 1, root: { type: 'group', id: groupId, tabs: [], active: null } };
  await byId(page, 'import-button').click();
  await byId(page, 'import-text').fill(JSON.stringify(workspace));
  await page.locator('#import-form button[type=submit]').click();
  await byId(page, 'import-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(await sourceTree(page), workspace);

  await tools(page, groupId);
  assert.equal(await lock.getAttribute('aria-pressed'), 'true', 'import retains the lock for the same group ID');
  await lock.click();
  await noError(page);
  assert.equal(await lock.getAttribute('aria-pressed'), 'false');

  const id = 'smoke-unlocked.mbt';
  await openTabManagement(page);
  await addTab(page, id, groupId);
  await noError(page);
  await panel(page, groupId).locator(`.tab-select[data-id="${id}"][aria-pressed="true"]`).waitFor({ state: 'visible' });
  assert.deepEqual((await sourceTree(page)).root, {
    ...workspace.root, active: id, tabs: [{ id, width: 120, height: 80, closed: false }],
  });
});

smoke('removing the last terminal tab at 400 × 320 selects the visible editor through undo and redo', async (page) => {
  const choice = byId(page, 'tab-choice');
  await byId(page, 'compact').click();
  await viewport(page, 'width', 400);
  assert.equal(await byId(page, 'viewport-height').inputValue(), '320');
  await folded(page, 'explorer-group').waitFor({ state: 'visible' });
  await tab(page, 'terminal').waitFor({ state: 'visible' });
  await openTabManagement(page);

  await removeTab(page, 'terminal');
  assert.equal(await choice.inputValue(), 'problems');
  const beforeLastRemoval = await sourceTree(page);
  assert.deepEqual(sourceGroup(beforeLastRemoval.root, 'terminal-group')?.tabs.map(({ id }) => id), ['problems']);

  async function assertEditorSelected() {
    await folded(page, 'explorer-group').waitFor({ state: 'visible' });
    await panel(page, 'terminal-group').waitFor({ state: 'detached' });
    assert.equal(await choice.inputValue(), 'main.mbt', 'select the visible editor, not folded files');
    assert.equal(await tab(page, 'main.mbt').getAttribute('aria-pressed'), 'true');
  }

  await removeTab(page, 'problems');
  await assertEditorSelected();
  const afterLastRemoval = await sourceTree(page);
  assert.equal(sourceGroup(afterLastRemoval.root, 'terminal-group'), undefined);

  await byId(page, 'undo').click();
  await noError(page);
  await tab(page, 'problems').waitFor({ state: 'visible' });
  assert.equal(await choice.inputValue(), 'problems');
  assert.deepEqual(await sourceTree(page), beforeLastRemoval);
  await byId(page, 'redo').click();
  await noError(page);
  await assertEditorSelected();
  assert.deepEqual(await sourceTree(page), afterLastRemoval);
});

smoke('the tab chooser distinguishes a custom 终端 from the built-in terminal tab', async (page) => {
  const custom = '终端';
  const groupId = 'terminal-group';
  await openTabManagement(page);
  await addTab(page, custom, groupId);
  await noError(page);

  const choice = byId(page, 'tab-choice');
  const builtInLabel = await choice.locator('option[value="terminal"]').evaluate((option) => option.label.trim());
  const customLabel = await choice.locator(`option[value="${custom}"]`).evaluate((option) => option.label.trim());
  assert.match(builtInLabel, /终端/);
  assert.match(customLabel, /终端/);
  assert.notEqual(builtInLabel, customLabel, 'visible option labels distinguish the two IDs in the same group');

  await removeTab(page, custom);
  await tab(page, 'terminal').waitFor({ state: 'visible' });
  assert.deepEqual(sourceGroup((await sourceTree(page)).root, groupId)?.tabs.map(({ id }) => id), ['terminal', 'problems']);
});

registerSdk(smoke);
registerTabActions(smoke);
registerLifecycle(smoke);
registerViews(smoke);

smoke('Quickstart: real container resize, two drafts, close and reopen', async page => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(new URL('dist/examples/minimal/index.html', page.url()).href);
  const draft = page.locator('#draft-welcome');
  await draft.fill('first draft');
  const original = await draft.elementHandle();
  const guide = page.locator('[data-panel="outline"]');
  assert.equal(await guide.count(), 0);
  await page.click('[data-tab="checklist"]');
  await page.fill('#draft-checklist', 'second draft');
  await page.setViewportSize({ width: 1024, height: 740 });
  await guide.waitFor();
  await page.click('[data-tab="welcome"]');
  assert.equal(await draft.inputValue(), 'first draft');
  assert.ok(await draft.evaluate((el, prev) => el === prev, original));
  await page.click('#toggle-width');
  await guide.waitFor({ state: 'detached' });
  await page.click('[data-group="main"] .md-close');
  assert.equal(await page.inputValue('#draft-checklist'), 'second draft');
  await page.click('#reopen-welcome');
  assert.equal(await draft.inputValue(), 'first draft');
  assert.ok(await draft.evaluate((el, prev) => el !== prev, original));
  await page.click('#toggle-width');
  await guide.waitFor();
  assert.ok(await page.locator('#error').isHidden());
});
registerWorkspaceTools(smoke);
registerTabStrip(smoke);
registerDockDrag(smoke);
registerFloating(smoke);
registerDockPolicy(smoke);

smoke('standalone host preserves edits, folds and disposes panels', async page => {
  await page.goto(new URL('host/index.html', url).href);
  const editor = page.locator('textarea');
  const files = page.locator('[data-panel="files"]');
  await editor.fill('draft <b>plain text</b>');
  const original = await editor.elementHandle();
  await page.click('[data-tab="preview"]');
  assert.equal(await page.locator('[data-panel="preview"]').innerText(), 'draft <b>plain text</b>');
  await page.click('[data-tab="notes"]');
  assert.ok(await original.evaluate(node => node === document.querySelector('textarea')));
  await page.setViewportSize({ width: 320, height: 600 });
  await files.waitFor({ state: 'hidden' });
  assert.equal(await files.count(), 1);
  await page.setViewportSize({ width: 800, height: 600 });
  await files.waitFor({ state: 'visible' });
  await page.click('#toggle');
  await files.waitFor({ state: 'detached' });
  await page.click('#toggle');
  await files.waitFor({ state: 'visible' });
  assert.equal(await editor.inputValue(), 'draft <b>plain text</b>');
});

smoke('floating window resizes from northwest, cancels and restores without changing its saved bounds', async page => {
  await tools(page, 'editor-group');
  await byId(page, 'float-group').click();
  const floating = page.locator('.overlay-float[data-group-id="editor-group"]');
  const rect = () => floating.evaluate(({ dataset: d }) => [+d.x, +d.y, +d.width, +d.height]);
  const start = await rect();
  const drag = async cancel => {
    const grip = floating.locator('[data-edge="nw"]');
    await grip.hover();
    const box = await grip.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + 31, box.y + 26, { steps: 4 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await drag(true);
  assert.deepEqual(await rect(), start);
  await drag(false);
  const resized = await rect();
  assert.ok(resized[0] > start[0] && resized[1] > start[1]);
  assert.equal(resized[0] + resized[2], start[0] + start[2]);
  assert.equal(resized[1] + resized[3], start[1] + start[3]);
  await floating.locator('.overlay-title').dblclick();
  assert.deepEqual(await rect(), [0, 0, 960, 490]);
  assert.equal(await floating.locator('.overlay-resize').count(), 0);
  await page.keyboard.press('Escape');
  assert.deepEqual(await rect(), resized);
  await floating.locator('.overlay-zoom').click();
  await floating.locator('.overlay-zoom').click();
  assert.deepEqual(await rect(), resized);
  await byId(page, 'undo').click();
  assert.deepEqual(await rect(), start);
  await byId(page, 'redo').click();
  assert.deepEqual(await rect(), resized);
});

smoke('maximizing a float hides siblings temporarily and respects a locked window', async page => {
  await tools(page, 'editor-group');
  await byId(page, 'float-group').click();
  await tools(page, 'inspector-group');
  await byId(page, 'float-group').click();
  await byId(page, 'toggle-lock').click();
  const inspector = page.locator('.overlay-float[data-group-id="inspector-group"]');
  const editor = page.locator('.overlay-float[data-group-id="editor-group"]');
  assert.equal(await inspector.locator('.overlay-edge').count(), 0);
  assert.ok(await inspector.locator('.overlay-return').isDisabled());
  await inspector.locator('.overlay-zoom').click();
  assert.ok(await editor.isHidden());
  await inspector.locator('.overlay-zoom').click();
  assert.ok(await editor.isVisible());
  await noError(page);
});
