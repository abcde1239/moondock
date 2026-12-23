import assert from 'node:assert/strict';

async function fixture(page, { ids = ['a', 'b', 'c'], permissions = {}, width = 480, height = 280, group = 'main' } = {}) {
  // The playground does not load the SDK CSS. Start from the real SDK host.
  await page.goto(new URL('dist/examples/minimal/index.html', page.url()).href);
  await page.evaluate(async ({ ids, permissions, width, height, group }) => {
    const { createDock } = await import('/dist/web/index.js');
    const { dispatch } = await import('/engine.js');
    const host = document.createElement('div');
    host.id = 'tabFixture-tabs';
    host.style.cssText = `position:fixed;inset:16px auto auto 16px;z-index:20;width:${width}px;height:${height}px`;
    const business = document.createElement('input');
    business.id = 'tabFixture-outside';
    host.append(business);
    business.style.cssText = 'position:absolute;left:100%;top:0';
    document.body.append(host);
    const dock = createDock({ container: host, dispatch, onError: error => globalThis.tabFixture.errors.push(error.message) });
    globalThis.tabFixture = { dock, group, errors: [] };
    dock.registerPanel('tabFixture', { mount(node) {
      const input = document.createElement('input');
      node.append(input);
    } });
    dock.batch(ids.map(id => ({ type: 'add', id, group, title: `Long document ${id}`, component: 'tabFixture', width: 24, height: 24 })));
    if (Object.keys(permissions).length) dock.execute({ type: 'policies', value: { permissions } });
  }, { ids, permissions, width, height, group });
  const root = page.locator('#tabFixture-tabs > .moondock');
  const menu = root.locator(':scope > .md-menu');
  const tab = id => root.locator(`.md-tab[data-tab="${id}"]`);
  const action = name => menu.getByRole('menuitem', { name, exact: true });
  const source = () => page.evaluate(() => {
    const node = tabFixture.dock.snapshot().layout.root;
    return node.tabs.map(t => [t.id, t.closed]);
  });
  const visual = () => root.locator('.md-tab-strip > .md-tab').evaluateAll(nodes => nodes.map(node => node.dataset.tab));
  return { root, menu, tab, action, source, visual };
}

export function registerTabActions(smoke) {
  smoke('SDK sorts pinned tabs visually and reorders only permitted tabs by open index', async page => {
    const { root, tab, source, visual } = await fixture(page, {
      ids: ['a', 'gap', 'b', 'p', 'c'], permissions: { p: { pinned: true } },
    });
    await page.evaluate(() => tabFixture.dock.execute({ type: 'close', id: 'gap' }));
    assert.deepEqual(await visual(), ['p', 'a', 'b', 'c']);
    await tab('c').press('Shift+ArrowLeft');
    assert.deepEqual(await source(), [['a', false], ['gap', true], ['c', false], ['b', false], ['p', false]]);
    assert.deepEqual(await visual(), ['p', 'a', 'c', 'b']);
    assert.equal(await tab('c').evaluate(el => document.activeElement === el), true);
    await tab('p').press('Shift+ArrowRight');
    assert.deepEqual(await visual(), ['p', 'a', 'c', 'b']);
    await tab('p').press('ArrowRight');
    assert.equal(await tab('a').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => tabFixture.dock.execute({ type: 'policies', value: { locked: [tabFixture.group] } }));
    await tab('a').press('Shift+ArrowRight');
    assert.deepEqual(await visual(), ['p', 'a', 'c', 'b']);
    assert.equal(await root.locator('.md-tab[aria-pressed="true"]').getAttribute('data-tab'), 'a');
    assert.deepEqual(await page.evaluate(() => tabFixture.errors), []);
  });

  smoke('SDK keyboard and pointer menus close eligible scopes and respect locks', async page => {
    const { tab, menu, action, source } = await fixture(page, {
      ids: ['a', 'b', 'c', 'p'], permissions: { p: { pinned: true }, b: { closable: false } },
    });
    await tab('a').press('Shift+F10');
    assert.equal(await menu.getByRole('menuitem').last().textContent(), 'Close');
    assert.equal(await action('Close Others').isEnabled(), false);
    assert.equal(await action('Close to the Right').isEnabled(), false);
    await page.keyboard.press('End');
    assert.equal(await action('Close').evaluate(el => document.activeElement === el), true);
    await page.keyboard.press('Escape');
    assert.equal(await menu.count(), 0);
    assert.equal(await tab('a').evaluate(el => document.activeElement === el), true);

    await tab('p').click({ button: 'middle' });
    await tab('b').click({ button: 'middle' });
    assert.deepEqual(await source(), [['a', false], ['b', false], ['c', false], ['p', false]]);
    await tab('a').click({ button: 'middle' });
    assert.deepEqual(await source(), [['a', true], ['b', false], ['c', false], ['p', false]]);
    await page.evaluate(() => tabFixture.dock.execute({ type: 'policies', value: { locked: [tabFixture.group] } }));
    await tab('c').click({ button: 'right' });
    assert.equal(await action('Float / dock').isEnabled(), false);
    assert.equal(await action('Auto hide').isEnabled(), false);
    assert.equal(await action('Close').isEnabled(), false);
    assert.equal(await action('Close All').isEnabled(), false);
    await page.keyboard.press('Escape');
    await tab('c').click({ button: 'middle' });
    assert.deepEqual(await source(), [['a', true], ['b', false], ['c', false], ['p', false]]);
    await page.evaluate(() => tabFixture.dock.execute({ type: 'policies', value: { locked: [], permissions: {} } }));
    await tab('b').press('Shift+F10');
    await action('Close to the Right').click();
    assert.deepEqual(await source(), [['a', true], ['b', false], ['c', true], ['p', true]]);
    await page.evaluate(() => tabFixture.dock.undo());
    await tab('c').press('Shift+F10');
    await action('Close Others').click();
    assert.deepEqual(await source(), [['a', true], ['b', true], ['c', false], ['p', true]]);
    await tab('c').press('Shift+F10');
    await action('Close All').click();
    assert.ok((await source()).every(([, closed]) => closed));
    assert.deepEqual(await page.evaluate(() => tabFixture.errors), []);
  });

  smoke('SDK closes visually right-hand tabs without targeting a pinned sibling', async page => {
    const { tab, action, source } = await fixture(page, {
      ids: ['a', 'b', 'p', 'c'], permissions: { p: { pinned: true } },
    });
    await tab('b').press('Shift+F10');
    await action('Close to the Right').click();
    assert.deepEqual(await source(), [['a', false], ['b', false], ['p', false], ['c', true]]);
  });

  smoke('SDK overflow fits narrow bars and scrolls within a short workspace', async page => {
    const { root, tab, menu } = await fixture(page, { ids: ['a', 'b', 'c', 'd', 'e', 'f'], width: 120, height: 110 });
    const more = root.getByRole('button', { name: 'More tabs' });
    await more.click();
    const rects = await root.evaluate(node => {
      const box = el => { const { x, y, right, bottom } = el.getBoundingClientRect(); return { x, y, right, bottom }; };
      return {
        root: box(node), menu: box(node.querySelector('.md-menu')),
        controls: [...node.querySelectorAll('.md-tabs > button')].map(box),
        scrolls: node.querySelector('.md-menu').scrollHeight > node.querySelector('.md-menu').clientHeight,
      };
    });
    for (const box of [...rects.controls, rects.menu]) {
      assert.ok(box.x >= rects.root.x && box.right <= rects.root.right + 1);
      assert.ok(box.y >= rects.root.y && box.bottom <= rects.root.bottom + 1, JSON.stringify({ box, root: rects.root }));
    }
    assert.ok(rects.scrolls);
    for (const control of rects.controls) assert.ok(rects.menu.y >= control.bottom, 'overflow leaves the header clickable');
    assert.equal(await more.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await menu.count(), 0);
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(await more.evaluate(el => document.activeElement === el), true);
    await more.press('Enter');
    await page.locator('#tabFixture-outside').focus();
    assert.equal(await menu.count(), 0);
    assert.equal(await page.locator('#tabFixture-outside').evaluate(el => document.activeElement === el), true);
    await more.click();
    await more.click();
    assert.equal(await menu.count(), 0);
    await more.click();
    await menu.getByRole('menuitemradio', { name: 'Long document b' }).click();
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    assert.equal(await tab('b').getAttribute('aria-pressed'), 'true');
    assert.equal(await tab('b').evaluate(el => document.activeElement === el), true);
  });

  smoke('SDK undo and redo stay on dock controls, preserving business input', async page => {
    const { root, tab, source } = await fixture(page);
    await tab('a').press('Shift+ArrowRight');
    const reordered = [['b', false], ['a', false], ['c', false]];
    const initial = [['a', false], ['b', false], ['c', false]];
    assert.deepEqual(await source(), reordered);
    for (const input of [root.locator('.md-panel input'), page.locator('#tabFixture-outside')]) {
      await input.fill('');
      await input.pressSequentially('draft');
      await input.press('Control+z');
      assert.equal(await input.inputValue(), '');
      assert.deepEqual(await source(), reordered);
      await input.press('Shift+F10');
      assert.equal(await root.locator('.md-menu').count(), 0);
    }
    await tab('a').press('Control+z');
    assert.deepEqual(await source(), initial);
    await tab('a').press('Control+Shift+z');
    assert.deepEqual(await source(), reordered);
    await tab('a').press('Meta+z');
    assert.deepEqual(await source(), initial);
    await tab('a').press('Control+y');
    assert.deepEqual(await source(), reordered);
  });

  smoke('SDK tab menu maximizes, restores and toggles auto hide through the group API', async page => {
    const { root, action, tab } = await fixture(page, { group: 'constructor' });
    await tab('a').press('Shift+F10');
    await action('Maximize').click();
    assert.equal(await page.evaluate(() => tabFixture.dock.maximizedGroup()), 'constructor');
    await tab('a').press('Shift+F10');
    await action('Restore').click();
    assert.equal(await page.evaluate(() => tabFixture.dock.maximizedGroup()), null);
    await tab('a').press('Shift+F10');
    await action('Auto hide').click();
    assert.equal(await page.evaluate(() => {
      const { floating } = tabFixture.dock.snapshot();
      return Object.hasOwn(floating, 'constructor') && floating.constructor.mode;
    }), 'rail');
    assert.equal(await root.locator('.md-menu').count(), 0);
    await root.locator('[data-rail="constructor"]').click();
    await tab('a').press('Shift+F10');
    await action('Dock').click();
    assert.equal(await page.evaluate(() => Object.hasOwn(tabFixture.dock.snapshot().floating, 'constructor')), false);
    assert.deepEqual(await page.evaluate(() => tabFixture.errors), []);
  });
}
