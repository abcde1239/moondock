const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Project the stored rectangle without overwriting it when the viewport shrinks.
export function fit(rect, viewport) {
  const width = clamp(rect.width, 1, viewport.width);
  const height = clamp(rect.height, 1, viewport.height);
  return { x: clamp(rect.x, 0, viewport.width - width), y: clamp(rect.y, 0, viewport.height - height), width, height };
}

// Each moving edge is constrained against the opposite, stationary edge.
export function adjust(rect, dx, dy, kind, viewport) {
  if (kind === 'move') return fit({ ...rect, x: rect.x + dx, y: rect.y + dy }, viewport);
  const { x, y, width, height } = rect;
  const minWidth = Math.min(width, 120), minHeight = Math.min(height, 96);
  const left = kind.includes('w') ? clamp(x + dx, 0, x + width - minWidth) : x;
  const top = kind.includes('n') ? clamp(y + dy, 0, y + height - minHeight) : y;
  const right = kind.includes('e') ? clamp(x + width + dx, x + minWidth, viewport.width) : x + width;
  const bottom = kind.includes('s') ? clamp(y + height + dy, y + minHeight, viewport.height) : y + height;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Snap each axis independently. Keep the unsnapped pointer origin throughout a drag.
export function snap(rect, viewport, neighbors, distance = 8) {
  function nearest(start, extent, limit, key, size) {
    let best = start, gap = distance + 1;
    function consider(value) {
      const d = Math.abs(start - value);
      if (value >= 0 && value + extent <= limit && d < gap) { best = value; gap = d; }
    }
    consider(0);
    consider(limit - extent);
    for (const other of neighbors) {
      for (const edge of [other[key], other[key] + other[size]]) {
        consider(edge);
        consider(edge - extent);
      }
    }
    return best;
  }
  return { ...rect, x: nearest(rect.x, rect.width, viewport.width, 'x', 'width'),
    y: nearest(rect.y, rect.height, viewport.height, 'y', 'height') };
}

// Produce two independent floating windows. The trailing side owns any odd pixel.
export function splitFloat(rect, zone) {
  const horizontal = zone === 'left' || zone === 'right';
  const size = horizontal ? 'width' : 'height', start = horizontal ? 'x' : 'y';
  const half = Math.floor(rect[size] / 2);
  if (rect.width < 120 || rect.height < 96 || half < (horizontal ? 120 : 96)) return null;
  const first = { ...rect, [size]: half };
  const second = { ...rect, [start]: rect[start] + half, [size]: rect[size] - half };
  return zone === 'left' || zone === 'top' ? [first, second] : [second, first];
}
