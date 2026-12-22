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
