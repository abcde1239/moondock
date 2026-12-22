import assert from 'node:assert/strict';
import { bounds, byId, noError, panel, sourceTree, tab } from './helpers.mjs';

async function drag(page, source, target, u, v, modifier = '') {
  const a = await bounds(source), b = await bounds(target);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * u, b.y + b.height * v, { steps: 6 });
  await byId(page, 'preview').waitFor({ state: 'visible', timeout: 1600 }).catch(async () => {
    throw new Error(await byId(page, 'status').innerText());
  });
  const rect = await bounds(byId(page, 'preview'));
  await page.mouse.up();
  if (modifier) await page.keyboard.up(modifier);
  await noError(page);
  return rect;
}

export function registerFloating(smoke) {
  smoke('float drag detaches one tab, inserts another, reorders and docks the group back', async page => {
    const before = await sourceTree(page);
    const surface = byId(page, 'surface');
    const predicted = await drag(page, tab(page, 'workspace.mbt'), surface, .65, .25, 'Alt');
    const floating = page.locator('.overlay-float');
    assert.deepEqual(await bounds(floating), predicted);
    await byId(page, 'undo').click();
    assert.deepEqual(await sourceTree(page), before);
    await byId(page, 'redo').click();
    await drag(page, tab(page, 'main.mbt'), floating, .5, .5);
    const tabs = floating.locator('.overlay-tab');
    assert.equal(await tabs.count(), 2);
    await drag(page, tabs.last(), tabs.first(), .1, .5);
    assert.equal(await tabs.first().getAttribute('data-id'), 'main.mbt');
    await drag(page, floating.locator('.group-grip'), surface, .004, .5);
    assert.equal(await floating.count(), 0);
    assert.ok(await tab(page, 'main.mbt').isVisible());
    await byId(page, 'undo').click();
    assert.equal(await tabs.count(), 2);
  });

  smoke('float drag splits a floating group into windows, merges and returns one tab', async page => {
    const surface = byId(page, 'surface');
    await drag(page, panel(page, 'editor-group').locator('.group-grip'), surface, .6, .28, 'Alt');
    const first = page.locator('.overlay-float[data-group-id="editor-group"]');
    const second = page.locator('.overlay-float[data-group-id="float-group-1"]');
    await drag(page, first.locator('[data-id="workspace.mbt"].overlay-tab'), first, .95, .55);
    const a = await bounds(first), b = await bounds(second);
    assert.ok(Math.abs(a.x + a.width - b.x) < 1);
    await drag(page, second.locator('.group-grip'), first, .5, .5);
    assert.equal(await second.count(), 0);
    await drag(page, first.locator('.overlay-tab[data-id="workspace.mbt"]'), panel(page, 'explorer-group'), .5, .5);
    assert.ok(await tab(page, 'workspace.mbt').isVisible());
    assert.equal(await first.locator('.overlay-tab').count(), 1);
  });

  smoke('floating cancellation preserves history and title controls change only stacking', async page => {
    const surface = byId(page, 'surface');
    const before = await sourceTree(page);
    const start = await bounds(tab(page, 'main.mbt'));
    await page.mouse.move(start.x + 10, start.y + 10);
    await page.keyboard.down('Alt');
    await page.mouse.down();
    await page.mouse.move(start.x + 80, start.y + 130, { steps: 4 });
    await byId(page, 'preview').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Alt');
    assert.equal(await page.locator('.overlay-float').count(), 0);
    assert.deepEqual(await sourceTree(page), before);
    await drag(page, tab(page, 'workspace.mbt'), surface, .25, .3, 'Alt');
    await drag(page, tab(page, 'inspector'), surface, .8, .35, 'Alt');
    const first = page.locator('.overlay-float').first();
    const title = first.locator('.overlay-title');
    const box = await bounds(first);
    await title.press('Control+ArrowUp');
    assert.equal(await first.evaluate(el => el.style.zIndex), '2');
    await title.press('Control+ArrowDown');
    assert.equal(await first.evaluate(el => el.style.zIndex), '1');
    assert.deepEqual(await bounds(first), box);
  });

  smoke('host transfer moves an editable panel between workspaces without losing text', async page => {
    await page.goto(new URL('host/index.html', page.url()).href);
    await page.locator('main textarea').fill('draft');
    await page.click('#transfer');
    assert.equal(await page.locator('#secondary textarea').inputValue(), 'draft');
    await page.locator('#secondary textarea').fill('edited away');
    await page.click('#transfer');
    assert.equal(await page.locator('main textarea').inputValue(), 'edited away');
    assert.equal(await page.locator('#secondary textarea').count(), 0);
  });
}
