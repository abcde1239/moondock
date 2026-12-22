// Build first with playground/build.ps1. Wall time includes the JS bridge, not the DOM.
import assert from 'node:assert/strict';
import { dispatch } from '../playground/engine.js';
import { createWorkspace } from '../packages/web/index.js';

function median(run, iterations = 9) {
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    run(i);
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[Math.floor(iterations / 2)].toFixed(4);
}

// Optional isolated retention probe: node --expose-gc scripts/bench-sdk.mjs --heap
const heap = process.argv.includes('--heap');
if (heap && !global.gc) throw new Error('Run Node with --expose-gc for --heap');
for (const count of heap ? [1000] : [10, 50, 100, 500, 1000, 5000]) {
  const dock = createWorkspace({ dispatch, width: 8192, height: 8192, historyLimit: heap ? 32 : 2 });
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
  if (heap) {
    const retained = () => { global.gc(); return process.memoryUsage().heapUsed; };
    const edit = i => dock.execute({ type: 'ratio', id: `s${count / 2}`, ratio: 5100 + i });
    for (let i = 0; i < 4; i++) edit(i);
    const startHeap = retained();
    for (let i = 4; i < 28; i++) edit(i);
    const delta = retained() - startHeap;
    console.log(`1000 groups, 24 additional ratio edits: ${(delta / 1048576).toFixed(2)} MiB retained JS heap delta`);
    assert.ok(dock.undo());
    dock.dispose();
    continue;
  }
  const resize = median(i => dock.resize(8193 + i, 8192));
  assert.equal(Object.keys(dock.layout().groups).length, count);
  const theme = median(i => dock.execute({ type: 'theme', value: i % 2 ? 'dark' : 'light' }));
  const history = median(() => { assert.ok(dock.undo()); assert.ok(dock.redo()); });
  const ratio = median(i => dock.execute({ type: 'ratio', id: `s${Math.floor(count / 2)}`, ratio: 5100 + i }));
  const editHistory = median(() => { assert.ok(dock.undo()); assert.ok(dock.redo()); });
  const t = performance.now();
  for (let i = 0; i < 10000; i++) assert.equal(dock.groupOf(`tab-${i % count}`), `g${i % count}`);
  const lookup = (performance.now() - t).toFixed(2);
  console.log(`${count} groups (ms): restore ${restored.toFixed(2)}, resize ${resize}, theme ${theme}, theme undo+redo ${history}, ratio ${ratio}, ratio undo+redo ${editHistory}, 10k lookups ${lookup}`);
  dock.dispose();
  if (count <= 500) {
    document.policies.priorities = Object.fromEntries(Array.from({ length: count }, (_, i) => [`g${i}`, i]));
    const small = createWorkspace({ dispatch, width: 120, height: 90 });
    small.restore(document);
    const hidden = small.layout().hidden.length;
    const fold = median(i => small.resize(121 + i, 90), 5);
    console.log(`  ${hidden} initially hidden, adaptive resize ${fold} ms`);
    small.dispose();
  }
}
