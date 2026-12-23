import assert from 'node:assert/strict';

export function registerSdk(smoke) {
  const open = (page, name) => page.goto(new URL(`dist/examples/${name}/`, page.url()).href + 'index.html');
  smoke('SDK registers a prototype mount with its original receiver', async page => {
    await open(page, 'minimal');
    const text = await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.createElement('div');
      container.style.cssText = 'width:400px;height:240px';
      document.body.append(container);
      const dock = createDock({ container, dispatch });
      class Note {
        #title = 'Draft';
        mount(node) { node.textContent = this.#title; }
      }
      dock.registerPanel('note', new Note());
      dock.addPanel({ id: 'draft', component: 'note' });
      const value = container.querySelector('.md-panel').textContent;
      dock.dispose();
      container.remove();
      return value;
    });
    assert.equal(text, 'Draft');
  });
  smoke('SDK isolates controls in nested workspaces', async page => {
    await open(page, 'minimal');
    await page.locator('[data-panel="welcome"]').waitFor();
    await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.querySelector('[data-panel="welcome"]');
      container.replaceChildren();
      const inner = createDock({ container, dispatch });
      inner.registerPanel('note', { mount() {} });
      inner.addPanel({ id: 'inner', component: 'note' });
    });
    await page.locator('[data-panel="welcome"] .md-close').click();
    assert.equal(await page.locator('[data-panel="welcome"] .md-empty').count(), 1);
    assert.equal(await page.locator('[data-tab="welcome"]').count(), 1);
  });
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
  async function gestureDock(page) {
    await open(page, 'minimal');
    await page.evaluate(async () => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.createElement('div');
      container.id = 'gesture-dock';
      container.style.cssText = 'position:fixed;left:24px;top:24px;width:700px;height:500px;z-index:100';
      document.body.append(container);
      const dock = createDock({ container, dispatch });
      dock.registerPanel('note', { mount() {} });
      dock.batch([{ type: 'add', id: 'a', component: 'note' },
        { type: 'splitGroup', target: 'main', zone: 'right', id: 'b', component: 'note',
          groupId: 'tools', splitId: 'outer', ratio: 4000 },
        { type: 'splitGroup', target: 'tools', zone: 'bottom', id: 'c', component: 'note',
          groupId: 'logs', splitId: 'inner', ratio: 6500 }]);
      const actions = [];
      dock.subscribe(event => { if (event.type === 'transactionCommitted') actions.push(event.action); });
      window.gestureDock = { dock, actions };
    });
    return page.locator('#gesture-dock');
  }
  smoke('SDK resizes floating groups in all eight directions with one undoable commit', async page => {
    const container = await gestureDock(page);
    const start = { x: 100, y: 80, width: 300, height: 220 };
    await page.evaluate(rect => window.gestureDock.dock.execute({ type: 'float', id: 'main', rect }), start);
    const group = container.locator('[data-group="main"]'), marker = container.locator('.md-preview');
    const rectOf = locator => locator.evaluate(el => Object.fromEntries(
      [['x', 'left'], ['y', 'top'], ['width', 'width'], ['height', 'height']].map(([key, prop]) => [key, parseFloat(el.style[prop])])));
    const saved = () => page.evaluate(() => window.gestureDock.dock.snapshot().floating.main);
    const stored = rect => ({ ...rect, mode: 'float' });
    const begin = async (edge, dx, dy, options) => {
      const { x, y, width, height } = await group.locator(`[data-resize-edge="${edge}"]`).boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, options);
    };
    assert.equal(await group.locator('[data-resize-edge]').count(), 8);
    for (const [edge, [x, y, width, height]] of Object.entries({
      n: [100, 100, 300, 200], ne: [100, 100, 330, 200], e: [100, 80, 330, 220],
      se: [100, 80, 330, 240], s: [100, 80, 300, 240], sw: [130, 80, 270, 240],
      w: [130, 80, 270, 220], nw: [130, 100, 270, 200],
    })) {
      const expected = { x, y, width, height };
      await page.evaluate(() => { window.gestureDock.actions.length = 0; });
      await begin(edge, 30, 20);
      await marker.waitFor();
      assert.deepEqual(await rectOf(marker), expected, edge);
      assert.deepEqual(await rectOf(group), start, edge);
      assert.deepEqual(await saved(), stored(start), edge);
      await page.mouse.up();
      assert.equal(await marker.count(), 0);
      assert.deepEqual(await rectOf(group), expected, edge);
      assert.deepEqual(await saved(), stored(expected), edge);
      assert.deepEqual(await page.evaluate(() => window.gestureDock.actions), ['float']);
      await page.evaluate(() => window.gestureDock.dock.undo());
      assert.deepEqual(await saved(), stored(start), edge);
    }
    await begin('nw', 280, 200);
    await marker.waitFor();
    assert.deepEqual(await rectOf(marker), { x: 280, y: 204, width: 120, height: 96 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await marker.count(), 0);
    assert.deepEqual(await saved(), stored(start));
    await begin('se', 420, 250); // First move goes outside the dock; capture keeps the gesture active.
    await marker.waitFor();
    assert.deepEqual(await rectOf(marker), { x: 100, y: 80, width: 600, height: 420 });
    await page.mouse.up();
    assert.deepEqual(await saved(), stored({ x: 100, y: 80, width: 600, height: 420 }));
    await group.locator('.md-float-toggle').click();
    assert.equal(await group.locator('[data-resize-edge]').count(), 0);
  });
  smoke('SDK double-click resets only the selected unlocked divider and supports undo', async page => {
    const container = await gestureDock(page);
    const outer = container.locator('[data-split="outer"]'), inner = container.locator('[data-split="inner"]');
    const snapshot = () => page.evaluate(() => window.gestureDock.dock.snapshot().layout);
    const start = await snapshot(), before = await inner.boundingBox();
    await inner.dblclick();
    assert.ok((await inner.boundingBox()).y < before.y);
    assert.deepEqual(await snapshot(), { ...start, root: { ...start.root, second: { ...start.root.second, ratio: 5000 } } });
    assert.equal(await inner.evaluate(el => el === document.activeElement), true);
    await inner.dblclick(); // Already at 50%, so no extra history entry.
    assert.deepEqual(await page.evaluate(() => window.gestureDock.actions), ['ratio']);
    await page.evaluate(() => window.gestureDock.dock.undo());
    assert.deepEqual(await snapshot(), start);
    await page.evaluate(() => window.gestureDock.dock.execute({ type: 'policies', value: { dividerLocks: ['outer'] } }));
    await outer.dblclick();
    assert.deepEqual(await snapshot(), start);
    assert.deepEqual(await page.evaluate(() => window.gestureDock.actions), ['ratio', 'undo', 'policies']);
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
