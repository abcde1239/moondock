// Build first with playground/build.ps1. Wall time includes the JS bridge, not the DOM.
import assert from 'node:assert/strict';
import { dispatch } from '../playground/engine.js';
import { createWorkspace } from '../packages/web/index.js';

for (const count of [10, 50, 100, 500, 1000, 5000]) {
  const dock = createWorkspace({ dispatch, width: 8192, height: 8192, historyLimit: 2 });
  const document = dock.snapshot();
  function tree(start, n, horizontal = true) {
    if (n === 1) {
      const id = `tab-${start}`;
      document.panels[id] = { component: 'text', title: id, data: null };
      return { type: 'group', id: `g${start}`, active: id, tabs: [{ id, width: 16, height: 12, closed: false }] };
    }
    const half = Math.floor(n / 2);
    return { type: 'split', id: `s${start + half}`, axis: horizontal ? 'horizontal' : 'vertical', ratio: 5000,
      first: tree(start, half, !horizontal), second: tree(start + half, n - half, !horizontal) };
  }
  document.layout.root = tree(0, count);
  const start = performance.now();
  dock.restore(document);
  const restored = performance.now() - start;
  const times = [];
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    dock.resize(8192 + (i % 2 ? 1 : 2), 8192);
    times.push(performance.now() - t);
  }
  assert.equal(Object.keys(dock.layout().groups).length, count);
  const t = performance.now();
  for (let i = 0; i < 10000; i++) assert.equal(dock.groupOf(`tab-${i % count}`), `g${i % count}`);
  console.log(`${count} panels: restore ${restored.toFixed(2)} ms, resize median ${times.sort((a,b) => a-b)[4].toFixed(2)} ms, 10k indexed lookups + assertions ${(performance.now() - t).toFixed(2)} ms`);
  dock.dispose();
}
