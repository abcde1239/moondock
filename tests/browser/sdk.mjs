import assert from 'node:assert/strict';

export function registerSdk(smoke) {
  const open = (page, name) => page.goto(new URL(`dist/examples/${name}/`, page.url()).href + 'index.html');
  smoke('SDK minimal: split, keyboard resize, drag to merge and context close', async page => {
    await open(page, 'minimal');
    const divider = page.locator('.md-divider');
    const original = await divider.boundingBox();
    await divider.press('ArrowLeft');
    assert.ok((await divider.boundingBox()).x < original.x);
    const source = page.locator('[data-tab="outline"]'), target = page.locator('[data-panel="welcome"]');
    const a = await source.boundingBox(), b = await target.boundingBox();
    await page.mouse.move(a.x + 10,a.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2,b.y + b.height / 2,{ steps: 6 });
    await page.locator('.md-preview').waitFor();
    await page.mouse.up();
    assert.equal(await page.locator('.md-group').count(), 1);
    await source.click({ button: 'right' });
    await page.locator('.md-menu button').last().click();
    assert.equal(await source.count(), 0);
  });
  smoke('SDK editor: save an inactive draft, reload it and undo a new tab', async page => {
    await open(page,'editor');
    const editor = page.locator('textarea');
    await editor.fill('draft <script>');
    await page.locator('[data-tab="notes.md"]').click();
    await page.click('#save');
    await page.reload();
    await page.click('#load');
    await page.locator('[data-tab="main.mbt"]').click();
    assert.equal(await editor.inputValue(), 'draft <script>');
    await page.click('#new');
    assert.equal(await editor.inputValue(), '');
    await page.click('#undo');
    assert.equal(await editor.inputValue(), 'draft <script>');
  });
  smoke('SDK dashboard: dynamic panel, theme and float toggle', async page => {
    await open(page,'dashboard');
    await page.click('#new');
    await page.click('#theme');
    assert.equal(await page.locator('.moondock').getAttribute('data-theme'), 'dark');
    await page.locator('[data-group="main"] .md-float-toggle').click();
    assert.equal(await page.locator('.md-float').count(),1);
    await page.locator('.md-float .md-float-toggle').click();
    assert.equal(await page.locator('.md-float').count(),0);
  });
  smoke('SDK: late registration and replacement of a mounted panel', async page => {
    await open(page, 'minimal');
    const result = await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.createElement('div');
      container.style.cssText = 'width:600px;height:400px';
      document.body.append(container);
      const options = { container, dispatch };
      const first = createDock(options);
      const add = { type: 'add', id: 'a', component: 'text', data: 'old' };
      first.registerPanel('text', { mount() {} });
      first.addPanel(add);
      const saved = first.snapshot();
      first.dispose();
      const dock = createDock(options);
      dock.restore(saved);
      const calls = [container.querySelector('.md-panel').textContent];
      dock.registerPanel('text', { mount(node, { data }) {
        calls.push(data);
        node.textContent = data;
        return { dispose() { calls.push('dispose'); } };
      } });
      dock.batch([{ type: 'remove', id: 'a' }, { ...add, data: 'new' }]);
      calls.push(container.querySelector('.md-panel').textContent);
      dock.dispose();
      return calls;
    });
    assert.deepEqual(result, ['Unregistered panel: text', 'old', 'dispose', 'new', 'new', 'dispose']);
  });
}
