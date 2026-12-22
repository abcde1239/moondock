// Run after playground/build.ps1. Measures the full string-in/string-out bridge.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { dispatch } = await import(process.argv[2] ? pathToFileURL(process.argv[2]) : '../playground/engine.js');
function tree(start, count, horizontal = true) {
  if (count === 1) {
    const id = `t${start}`;
    return { type: 'group', id: `g${start}`, active: id, tabs: [{ id, width: 64, height: 48, closed: false }] };
  }
  const half = count / 2;
  return { type: 'split', id: `s${start + half}`, ratio: 5000, axis: horizontal ? 'horizontal' : 'vertical',
    first: tree(start, half, !horizontal), second: tree(start + half, half, !horizontal) };
}
for (const count of [8, 64, 256]) {
  const workspace = { schema: 1, root: tree(0, count) };
  for (const action of [{ type: 'solve' }, { type: 'previewTo', sourceKind: 'group', id: 'g0',
    placement: 'root', zone: 'left', ratio: 5000 }]) {
    const input = JSON.stringify({ workspace, action, width: 4096, height: 4096, divider: 4, priorities: {}, previous: [] });
    const result = JSON.parse(dispatch(input));
    assert.equal(result.error, undefined);
    assert.deepEqual(result.workspace, workspace);
    assert.equal(Object.keys(result.groups).length, count);
    if (action.type === 'previewTo') assert.ok(result.preview.width > 0);
    const iterations = Math.max(5, 1024 / count);
    for (let i = 0; i < 25; i++) dispatch(input);
    const samples = Array.from({ length: 9 }, () => {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) dispatch(input);
      return (performance.now() - start) / iterations;
    }).sort((a, b) => a - b);
    console.log(`${action.type} ${count} groups: ${samples[4].toFixed(3)} ms/op (median)`);
  }
}
