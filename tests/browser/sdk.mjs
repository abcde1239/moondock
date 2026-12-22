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
  smoke('SDK narrow header: fixed controls, scrolling tabs, keyboard focus and drag at 120px', async page => {
    await open(page, 'minimal');
    await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.createElement('div');
      container.id = 'narrow-dock';
      container.style.cssText = 'position:fixed;inset:0 auto auto 0;width:120px;height:450px;z-index:100';
      document.body.append(container);
      const dock = createDock({ container, dispatch });
      dock.registerPanel('file', { mount() {} });
      dock.batch(['a', 'b', 'c'].map(id => ({ type: 'add', id, component: 'file', title: `${id} very long panel title` })));
      dock.execute({ type: 'activate', id: 'c' });
    });
    const group = page.locator('#narrow-dock .md-group');
    const grip = group.locator('.md-grip'), toggle = group.locator('.md-float-toggle'), close = group.locator('.md-close');
    const assertHeader = async () => assert.equal(await group.evaluate(box => {
      const g = box.getBoundingClientRect();
      return g.width === 120 && ['.md-grip', '.md-float-toggle', '.md-close'].every(selector => {
        const control = box.querySelector(selector), r = control.getBoundingClientRect();
        return r.width > 0 && r.left >= g.left && r.right <= g.right &&
          control.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
    }), true, 'all header controls are visible and hit-testable at 120px');
    const active = group.locator('.md-tab[aria-pressed=true]');
    const strip = group.locator('.md-tab-strip');
    const assertActive = async id => {
      assert.equal(await active.getAttribute('data-tab'), id);
      assert.equal(await active.evaluate(tab => {
        const a = tab.getBoundingClientRect(), s = tab.parentElement.getBoundingClientRect();
        return a.left >= s.left - 1 && a.right <= s.right + 1;
      }), true, 'the active tab fits inside the scrolled strip');
    };
    await assertHeader();
    await assertActive('c');
    const initial = await strip.evaluate(el => el.scrollLeft);
    assert.ok(initial > 0);
    await strip.hover();
    await page.mouse.wheel(-200, 0);
    await page.waitForFunction(start => document.querySelector('#narrow-dock .md-tab-strip').scrollLeft < start, initial);
    await assertHeader();
    await group.locator('[data-tab="a"]').click();
    await assertActive('a');
    assert.equal(await active.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('ArrowLeft');
    await assertActive('c');
    assert.equal(await active.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Tab');
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
    await toggle.click();
    await assertHeader();
    assert.equal(await group.evaluate(el => el.classList.contains('md-float')), true);
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
    const handle = await grip.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 90, { steps: 6 });
    await page.locator('#narrow-dock .md-preview').waitFor();
    await page.mouse.up();
    assert.ok((await grip.boundingBox()).y > handle.y + 40);
    await toggle.click();
    assert.equal(await group.evaluate(el => el.classList.contains('md-float')), false);
    await close.click();
    assert.equal(await group.locator('[data-tab="c"]').count(), 0);
    await assertActive('b');
    assert.equal(await close.evaluate(el => el === document.activeElement), true);

    const setWidth = async width => {
      await page.locator('#narrow-dock').evaluate((el, size) => { el.style.width = `${size}px`; }, width);
      await page.waitForFunction(size => document.querySelector('#narrow-dock .md-group').offsetWidth === size, width);
    };
    await setWidth(600);
    await active.press('Shift+Tab');
    await setWidth(120);
    const inactive = group.locator('[data-tab="a"]');
    assert.equal(await inactive.evaluate(tab => {
      const a = tab.getBoundingClientRect(), s = tab.parentElement.getBoundingClientRect();
      return document.activeElement === tab && a.left >= s.left - 1 && a.right <= s.right + 1;
    }), true, 'resizing keeps an inactive keyboard-focused tab visible');
    await page.keyboard.press('ArrowRight');
    await assertActive('b');
    assert.equal(await active.evaluate(el => el === document.activeElement), true);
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
  smoke('SDK resize reuses focused divider and theme changes preserve mounted editors', async page => {
    await open(page, 'minimal');
    const result = await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.createElement('div');
      container.style.cssText = 'width:600px;height:400px';
      document.body.append(container);
      const dock = createDock({ container, dispatch });
      dock.registerPanel('file', { mount(node, { data }) {
        const field = document.createElement('input');
        field.value = data ?? '';
        node.append(field);
        return { save: () => field.value };
      } });
      dock.batch([{ type: 'add', id: 'a', component: 'file' },
        { type: 'splitGroup', target: 'main', zone: 'right', id: 'b', component: 'file', groupId: 'tools', splitId: 's' }]);
      const d = container.querySelector('.md-divider'), field = container.querySelector('input');
      const tab = container.querySelector('.md-tab');
      d.focus();
      dock.resize(650, 400);
      const focused = document.activeElement === d;
      field.value = 'before';
      dock.execute({ type: 'theme', value: 'light' });
      const retained = field === container.querySelector('input') && tab === container.querySelector('.md-tab');
      field.value = 'after';
      dock.undo();
      const previous = container.querySelector('input').value;
      dock.redo();
      const next = container.querySelector('input').value;
      dock.dispose();
      return { focused, retained, previous, next };
    });
    assert.deepEqual(result, { focused: true, retained: true, previous: 'before', next: 'after' });
  });
}
