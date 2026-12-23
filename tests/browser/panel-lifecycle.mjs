import assert from 'node:assert/strict';

export function registerLifecycle(smoke) {
  function lifecycle(name, check) {
    smoke(`SDK lifecycle: ${name}`, async page => {
      await page.goto(new URL('dist/examples/minimal/index.html', page.url()).href);
      await page.evaluate(async () => {
        const { createDock } = await import('/dist/web/index.js');
        const { dispatch } = await import('/engine.js');
        const container = document.createElement('div');
        container.style.cssText = 'position:fixed;left:24px;top:24px;width:720px;height:460px;z-index:100';
        document.body.append(container);
        const calls = [], errors = [], blocked = new Set();
        const dock = createDock({ container, dispatch, onError: error => errors.push(String(error)) });
        dock.registerPanel('file', { mount(node, { id, data }) {
          const field = document.createElement('input');
          field.value = data ?? '';
          node.append(field);
          calls.push(['mount', id]);
          return {
            save: () => field.value,
            beforeClose() {
              calls.push(['beforeClose', id]);
              return !blocked.has(id);
            },
            onFocus: () => calls.push(['focus', id]),
            onBlur: () => calls.push(['blur', id]),
            onMove: frame => calls.push(['move', id, structuredClone(frame)]),
            onResize: frame => calls.push(['resize', id, structuredClone(frame)]),
            onRestore: () => calls.push(['restore', id, field.value]),
            dispose: () => calls.push(['dispose', id]),
          };
        } });
        const tab = id => container.querySelector(`.md-tab[data-tab="${id}"]`);
        const panel = id => container.querySelector(`.md-panel[data-panel="${id}"]`);
        const add = (id, options) => dock.addPanel({ id, component: 'file', ...options });
        const split = () => dock.execute({ type: 'splitGroup', target: 'main', zone: 'right',
          id: 'b', component: 'file', groupId: 'tools', splitId: 's', ratio: 4000 });
        window.lifecycleDock = { dock, container, calls, errors, blocked, tab, panel, add, split };
      });
      let errors;
      try {
        await check(page);
      } finally {
        errors = await page.evaluate(() => {
          const { dock, container, errors } = window.lifecycleDock;
          dock.dispose();
          container.remove();
          delete window.lifecycleDock;
          return errors;
        });
      }
      assert.deepEqual(errors, [], 'no SDK errors');
    });
  }

  lifecycle('beforeClose veto preserves panels, the whole batch and both history stacks', async page => {
    const result = await page.evaluate(() => {
      const { dock, calls, blocked, tab, panel, add, split } = window.lifecycleDock;
      add('a'); split();
      const earlier = dock.snapshot();
      dock.execute({ type: 'ratio', id: 's', ratio: 5500 });
      const baseline = dock.snapshot();
      dock.execute({ type: 'ratio', id: 's', ratio: 6500 });
      const later = dock.snapshot();
      dock.undo(); // Leave an entry on each history stack before trying to close.
      blocked.add('a');
      const a = panel('a'), b = panel('b');
      const events = [];
      const stop = dock.subscribe(event => events.push(event.type));
      const close = id => ({ type: 'close', id });
      const attempts = [
        () => dock.execute(close('a')),
        () => dock.batch([close('b'), close('a')]),
        () => dock.execute({ type: 'closeMany', ids: ['b', 'a'] }),
      ].map(attempt => {
        calls.length = 0;
        const returned = attempt();
        return { returned, snapshot: dock.snapshot(),
          kept: !!a && !!b && a === panel('a') && b === panel('b') && !!tab('a') && !!tab('b'),
          veto: calls.some(([type, id]) => type === 'beforeClose' && id === 'a'),
          lifetimes: calls.filter(([type]) => type === 'mount' || type === 'dispose') };
      });
      stop();
      const undo = dock.undo(), afterUndo = dock.snapshot();
      const redo = dock.redo(), afterRedo = dock.snapshot();
      const redoAgain = dock.redo(), afterRedoAgain = dock.snapshot();
      blocked.delete('a');
      const allowed = dock.execute(close('a'));
      return { attempts, events, earlier, baseline, later, undo, afterUndo,
        redo, afterRedo, redoAgain, afterRedoAgain, allowed, closed: !tab('a') && !panel('a') };
    });
    for (const attempt of result.attempts) {
      assert.deepEqual(attempt, { returned: false, snapshot: result.baseline, kept: true, veto: true, lifetimes: [] });
    }
    assert.deepEqual(result.events, [], 'a veto does not publish events');
    assert.deepEqual([result.undo, result.redo, result.redoAgain], [true, true, true]);
    assert.deepEqual(result.afterUndo, result.earlier);
    assert.deepEqual(result.afterRedo, result.baseline);
    assert.deepEqual(result.afterRedoAgain, result.later);
    assert.equal(result.allowed, true);
    assert.equal(result.closed, true);
  });

  lifecycle('undoing a rename keeps newer drafts and restore respects a veto for the same ID', async page => {
    const result = await page.evaluate(() => {
      const { dock, blocked, panel, add } = window.lifecycleDock;
      add('a', { data: 'v1' });
      const saved = dock.snapshot(), input = panel('a').querySelector('input');
      dock.updatePanel('a', { title: 'Renamed' });
      input.value = 'v2';
      dock.undo();
      const undo = dock.snapshot().panels.a;
      input.value = 'v3';
      dock.redo();
      blocked.add('a');
      const restored = dock.restore(saved);
      return [undo.title, undo.data, dock.getPanel('a').title, dock.snapshot().panels.a.data,
        input === panel('a').querySelector('input'), restored];
    });
    assert.deepEqual(result, ['a', 'v2', 'Renamed', 'v3', true, false]);
  });

  lifecycle('focusPanel activates an inactive tab and delivers focus and blur', async page => {
    const result = await page.evaluate(() => {
      const { dock, calls, tab, panel, add, split } = window.lifecycleDock;
      add('a'); split(); add('other', { group: 'tools' });
      const focused = id => tab(id) === document.activeElement || !!panel(id)?.contains(document.activeElement);
      // Keep A mounted and visible when B activates, so blur comes from an actual focus transfer.
      dock.focusPanel('a');
      const startedOnA = focused('a');
      const before = tab('b').getAttribute('aria-pressed');
      calls.length = 0;
      dock.focusPanel('b');
      return { startedOnA, before, after: tab('b').getAttribute('aria-pressed'),
        focusedB: focused('b'), visibleB: !!panel('b'),
        focus: calls.filter(([type]) => type === 'focus'), blur: calls.filter(([type]) => type === 'blur') };
    });
    assert.deepEqual(result, { startedOnA: true, before: 'false', after: 'true', focusedB: true, visibleB: true,
      focus: [['focus', 'b']], blur: [['blur', 'a']] });
  });

  lifecycle('onMove and onResize receive the committed panel frame', async page => {
    const result = await page.evaluate(() => {
      const { dock, calls, panel, add, split } = window.lifecycleDock;
      add('a'); add('other'); split();
      dock.execute({ type: 'activate', id: 'a' });
      const body = panel('a');
      const frames = type => calls.filter(([kind, id]) => kind === type && id === 'a').map(([, , frame]) => frame);
      calls.length = 0;
      const moved = dock.execute({ type: 'move', id: 'a', target: 'tools', index: 1 });
      const moveFrames = frames('move'), movedRect = dock.layout().groups.tools;
      calls.length = 0;
      const resized = dock.execute({ type: 'ratio', id: 's', ratio: 5500 });
      return { moved, resized, moveFrames, movedRect, resizeFrames: frames('resize'), rect: dock.layout().groups.tools,
        group: panel('a')?.closest('[data-group]')?.dataset.group, sameBody: !!body && panel('a') === body };
    });
    assert.equal(result.moved, true);
    assert.equal(result.resized, true);
    assert.equal(result.group, 'tools');
    assert.equal(result.sameBody, true);
    assert.notEqual(result.rect.width, result.movedRect.width);
    assert.deepEqual(result.moveFrames, [{ id: 'a', group: 'tools', floating: false, rect: result.movedRect }]);
    assert.deepEqual(result.resizeFrames, [{ id: 'a', group: 'tools', floating: false, rect: result.rect }]);
  });

  lifecycle('onRestore fires for a real restore, not mount, undo, redo or a no-op', async page => {
    const result = await page.evaluate(() => {
      const { dock, calls, panel, add } = window.lifecycleDock;
      add('a', { data: 'saved draft' });
      const saved = dock.snapshot();
      panel('a').querySelector('input').value = 'later draft';
      dock.execute({ type: 'theme', value: 'light' });
      const undo = dock.undo(), redo = dock.redo();
      const restores = () => calls.filter(([type]) => type === 'restore');
      const before = restores();
      const restored = dock.restore(saved);
      const value = panel('a').querySelector('input').value;
      const afterRestore = restores();
      const unchanged = dock.restore(saved);
      return { undo, redo, before, restored, value, afterRestore, unchanged, afterNoop: restores() };
    });
    assert.deepEqual(result, { undo: true, redo: true, before: [], restored: true, value: 'saved draft',
      afterRestore: [['restore', 'a', 'saved draft']], unchanged: false, afterNoop: [['restore', 'a', 'saved draft']] });
  });

  lifecycle('updatePanel renders title, icon and dirty state without remounting', async page => {
    const result = await page.evaluate(() => {
      const { dock, calls, tab, panel, add } = window.lifecycleDock;
      add('a', { title: 'Original' });
      const body = panel('a'), field = body.querySelector('input');
      field.value = 'unsaved draft';
      const original = tab('a').textContent;
      const updated = dock.updatePanel('a', { title: 'Renamed', dirty: true, icon: '◆' });
      const label = tab('a').textContent, dirty = tab('a').outerHTML;
      // Toggle only dirty so the DOM comparison doesn't depend on a specific marker class or glyph.
      const cleaned = dock.updatePanel('a', { dirty: false });
      const clean = tab('a').outerHTML;
      const currentField = panel('a').querySelector('input');
      return { original, updated, label, cleaned, markerChanged: dirty !== clean,
        sameBody: panel('a') === body, sameField: currentField === field, value: currentField.value,
        lifetime: calls.filter(([type]) => type === 'mount' || type === 'dispose') };
    });
    assert.equal(result.original, 'Original');
    assert.equal(result.updated, true);
    assert.match(result.label, /Renamed/);
    assert.match(result.label, /◆/);
    assert.equal(result.cleaned, true);
    assert.equal(result.markerChanged, true, 'dirty state changes the rendered tab');
    assert.equal(result.sameBody, true);
    assert.equal(result.sameField, true);
    assert.equal(result.value, 'unsaved draft');
    assert.deepEqual(result.lifetime, [['mount', 'a']]);
  });
}
