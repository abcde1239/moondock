import assert from 'node:assert/strict';
import test from 'node:test';
import { adjust, fit, snap, splitFloat } from '../playground/src/float-geometry.js';

const viewport = { width: 960, height: 490 };
const rect = { x: 200, y: 80, width: 420, height: 300 };

test('eight resize directions keep opposite edges fixed and respect viewport and minimums', () => {
  for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
    for (const dx of [-2000, -12, 0, 12, 2000]) for (const dy of [-2000, -12, 0, 12, 2000]) {
      const { x, y, width, height } = adjust(rect, dx, dy, edge, viewport);
      assert.ok(x >= 0 && y >= 0 && width >= 120 && height >= 96);
      assert.ok(x + width <= viewport.width && y + height <= viewport.height);
      if (!edge.includes('w')) assert.equal(x, rect.x);
      if (!edge.includes('n')) assert.equal(y, rect.y);
      if (!edge.includes('s')) assert.equal(y + height, rect.y + rect.height);
      if (!edge.includes('e')) assert.equal(x + width, rect.x + rect.width);
      if (dx === 12 && dy === 12) {
        assert.equal(width, rect.width + (edge.includes('w') ? -12 : edge.includes('e') ? 12 : 0));
        assert.equal(height, rect.height + (edge.includes('n') ? -12 : edge.includes('s') ? 12 : 0));
      }
    }
  }
});

test('a tiny viewport does not mutate the saved rectangle or jump on resize', () => {
  const tiny = { width: 65, height: 42 };
  const actual = fit(rect, tiny);
  assert.deepEqual(actual, { x: 0, y: 0, ...tiny });
  assert.deepEqual(adjust(actual, 300, 300, 'nw', tiny), actual);
  assert.deepEqual(fit(rect, viewport), rect);
});

test('snap chooses the nearest legal alignment per axis and split conserves odd pixels', () => {
  const near = snap({ ...rect, x: 6, y: 72 }, viewport, [rect]);
  assert.deepEqual([near.x, near.y], [0, 80]);
  assert.equal(snap({ ...rect, x: 531 }, viewport, []).x, 531);
  const [right, left] = splitFloat({ ...rect, width: 421 }, 'right');
  assert.equal(left.x + left.width, right.x);
  assert.equal(left.width + right.width, 421);
  assert.equal(splitFloat({ ...rect, height: 191 }, 'top'), null);
});
