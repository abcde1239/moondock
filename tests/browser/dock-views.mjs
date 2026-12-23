import assert from 'node:assert/strict';

export function registerViews(smoke) {
  smoke('SDK zoom and rail preserve layout, support Escape, focus and restore', async page => {
    await page.goto(new URL('dist/examples/minimal/index.html', page.url()).href);
    await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/dist/web/engine.js');
      const container = document.createElement('div');
      container.id = 'views';
      container.style.cssText = 'position:fixed;inset:0;width:740px;height:450px;z-index:20';
      document.body.append(container);
      const dock = window.views = createDock({ container, dispatch });
      dock.registerPanel('file', { mount(node) { node.append(document.createElement('input')); } });
      dock.addPanel({ id: 'editor', component: 'file' });
      dock.execute({ type: 'splitGroup', id: 'test', target: 'main', component: 'file', splitId: 's', groupId: 'tools', zone: 'right' });
      window.original = dock.snapshot();
    });
    const root = page.locator('#views');
    const group = root.locator('[data-group="tools"]');
    await group.locator('.md-grip').dblclick();
    assert.equal(await root.locator('.md-group').count(), 1);
    assert.equal((await group.boundingBox()).width, 740);
    assert.equal(await page.evaluate(() => JSON.stringify(window.original) === JSON.stringify(window.views.snapshot())), true);
    await page.keyboard.press('Escape');
    assert.equal(await root.locator('.md-group').count(), 2);
    await page.evaluate(() => window.views.execute({ type: 'autoHide', id: 'tools', value: true }));
    assert.equal(await group.count(), 0);
    const rail = root.locator('[data-rail="tools"]');
    await rail.click();
    await group.locator('input').fill('draft');
    await root.locator('[data-panel="editor"] input').click({ position: { x: 5, y: 5 } });
    assert.equal(await group.count(), 0);
    assert.equal(await page.evaluate(() => window.views.focusPanel('test')), true);
    assert.equal(await group.locator('input').inputValue(), 'draft');
    await page.keyboard.press('Escape');
    assert.equal(await group.count(), 0);
    await page.evaluate(() => { const w = window.views; window.railDoc = w.snapshot(); w.undo(); });
    assert.equal(await rail.count(), 0);
    assert.equal(await group.count(), 1);
    await page.evaluate(() => window.views.restore(window.railDoc));
    assert.equal(await rail.count(), 1);
    await page.evaluate(() => window.views.dispose());
    assert.equal(await root.locator('.moondock').count(), 0);
  });
}
