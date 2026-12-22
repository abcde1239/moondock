///|
fn place_sized(
  tree : SizedTree,
  available : Rect,
  divider : Int32,
  out : LayoutSnapshot,
) -> Unit {
  let bounds = tree.bounds()
  let rect : Rect = {
    ..available,
    width: available.width.min(bounds.width.cap),
    height: available.height.min(bounds.height.cap),
  }
  match tree {
    SizedGroup(id, _) => out.groups[id] = rect
    SizedSplit(id, axis, ratio, _, first, second) => {
      let a = first.bounds().along(axis)
      let b = second.bounds().along(axis)
      let span = match axis {
        Horizontal => rect.width - divider
        Vertical => rect.height - divider
      }
      // All of this net span can be divided: excess over the combined capacity
      // was removed by clipping the parent. Enforce both children's intervals.
      let (extent, midpoint) = @sizing.allocate(span, ratio, a, b)
      let (left, right) : (Rect, Rect) = match axis {
        Horizontal =>
          (
            { ..rect, width: extent, },
            { ..rect, x: rect.x + extent + divider, width: span - extent, },
          )
        Vertical =>
          (
            { ..rect, height: extent, },
            { ..rect, y: rect.y + extent + divider, height: span - extent, },
          )
      }
      record_snapshot_divider(out, id, axis, rect, extent, divider, midpoint~)
      place_sized(first, left, divider, out)
      place_sized(second, right, divider, out)
    }
  }
}
