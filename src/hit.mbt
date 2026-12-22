///|
pub(all) enum Hit {
  Divider(String)
  Target(String, DockZone)
}

///|
priv enum SnapshotNode {
  GroupNode
  HiddenSplitNode
  // Axis, occupied subtree bounds, divider, and optional preferred midpoint.
  VisibleSplitNode(Axis, Rect, Rect, Int32?)
}

///|
pub struct LayoutSnapshot {
  groups : Map[String, Rect]
  dividers : Map[String, Rect]
  priv nodes : Map[String, SnapshotNode]
}

///|
fn empty_snapshot() -> LayoutSnapshot {
  { groups: Map([]), dividers: Map([]), nodes: Map([]), }
}

///|
fn record_snapshot_divider(
  out : LayoutSnapshot,
  id : String,
  axis : Axis,
  bounds : Rect,
  extent : Int32,
  divider : Int32,
  midpoint~ : Int32? = None,
) -> Unit {
  let bar : Rect = match axis {
    Horizontal => { ..bounds, x: bounds.x + extent, width: divider, }
    Vertical => { ..bounds, y: bounds.y + extent, height: divider, }
  }
  out.dividers[id] = bar
  out.nodes[id] = VisibleSplitNode(axis, bounds, bar, midpoint)
}

///|
// Fold solved leaf rectangles over the original IDs in one pass. A split
// with just one visible child contributes no divider, but keeps its identity.
fn collect_snapshot(
  node : Node,
  solved : Map[String, Rect],
  divider : Int32,
  out : LayoutSnapshot,
) -> Rect? {
  match node {
    Group(id, _, active) => {
      out.nodes[id] = GroupNode
      guard active is Some(tab) && solved.get(tab) is Some(rect) else {
        return None
      }
      out.groups[id] = rect
      Some(rect)
    }
    Split(id, axis, _, first, second) => {
      let a = collect_snapshot(first, solved, divider, out)
      let b = collect_snapshot(second, solved, divider, out)
      match (a, b) {
        (Some(a), Some(b)) => {
          let (bounds, extent) : (Rect, Int32) = match axis {
            Horizontal =>
              ({ ..a, width: a.width + divider + b.width, }, a.width)
            Vertical =>
              ({ ..a, height: a.height + divider + b.height, }, a.height)
          }
          record_snapshot_divider(out, id, axis, bounds, extent, divider)
          Some(bounds)
        }
        (Some(rect), None) | (None, Some(rect)) => {
          out.nodes[id] = HiddenSplitNode
          Some(rect)
        }
        (None, None) => {
          out.nodes[id] = HiddenSplitNode
          None
        }
      }
    }
  }
}

///|
/// Solve once and report geometry by group and split ID, without editing the tree.
pub fn Workspace::snapshot(
  self : Workspace,
  size : Size,
  divider~ : Int32,
) -> Result[LayoutSnapshot, WorkspaceError] {
  self
  .solve(size, divider~)
  .map(solved => {
    let out = empty_snapshot()
    if self.root is Some(root) {
      ignore(collect_snapshot(root, solved, divider, out))
    }
    out
  })
}

///|
fn snapshot_contains(rect : Rect, x : Int32, y : Int32) -> Bool {
  rect.x <= x &&
  x < rect.x + rect.width &&
  rect.y <= y &&
  y < rect.y + rect.height
}

///|
fn snapshot_zone(rect : Rect, x : Int32, y : Int32) -> DockZone {
  let dx = (x - rect.x).to_int64()
  let dy = (y - rect.y).to_int64()
  let w = rect.width.to_int64()
  let h = rect.height.to_int64()
  let right = w - dx
  let bottom = h - dy
  // Quarter bands are half-open in coordinate order. Compare pixel distances
  // only among eligible edges; ties prefer Left, Right, Top, then Bottom.
  let mut zone = Center
  let mut nearest = 2147483648L
  if dx * 4L < w {
    zone = Left
    nearest = dx
  }
  if right * 4L <= w && right < nearest {
    zone = Right
    nearest = right
  }
  if dy * 4L < h && dy < nearest {
    zone = Top
    nearest = dy
  }
  if bottom * 4L <= h && bottom < nearest {
    zone = Bottom
  }
  zone
}

///|
/// Rectangles include the top/left edges but exclude the bottom/right edges.
pub fn LayoutSnapshot::hit(self : LayoutSnapshot, x : Int32, y : Int32) -> Hit? {
  for id, rect in self.dividers {
    if snapshot_contains(rect, x, y) {
      return Some(Divider(id))
    }
  }
  for id, rect in self.groups {
    if snapshot_contains(rect, x, y) {
      return Some(Target(id, snapshot_zone(rect, x, y)))
    }
  }
  None
}

///|
/// Convert a signed drag delta along the split axis into a clamped preference.
/// Use the original snapshot for each update in the same drag gesture, then
/// apply the preference to the original workspace via `resize_ratio`.
pub fn LayoutSnapshot::drag_ratio(
  self : LayoutSnapshot,
  split_id : String,
  delta : Int32,
) -> Result[Int32, WorkspaceError] {
  match self.nodes.get(split_id) {
    None => Err(UnknownNode(split_id))
    Some(GroupNode) => Err(NotSplit(split_id))
    Some(HiddenSplitNode) => Err(HiddenSplit(split_id))
    Some(VisibleSplitNode(axis, bounds, bar, midpoint)) => {
      let (first, span) = match axis {
        Horizontal => (bar.x - bounds.x, bounds.width - bar.width)
        Vertical => (bar.y - bounds.y, bounds.height - bar.height)
      }
      if span == 0 {
        return Err(ZeroSpan(split_id))
      }
      let px = (first.to_int64() + delta.to_int64())
        .max(0L)
        .min(span.to_int64())
        .to_int()
      Ok(@sizing.ratio_for_extent(span, px, midpoint~))
    }
  }
}
