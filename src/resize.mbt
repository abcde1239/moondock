///|
fn workspace_resize_target(
  self : Workspace,
  split_id : String,
) -> Result[(Node, Axis, Node, Node), WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownNode(split_id)) }
  match locate_workspace_node(root, split_id) {
    Some(Split(_, axis, _, first, second)) => Ok((root, axis, first, second))
    Some(Group(_, _, _)) => Err(NotSplit(split_id))
    None => Err(UnknownNode(split_id))
  }
}

///|
/// Update a split preference in basis points, including splits that are hidden.
pub fn Workspace::resize_ratio(
  self : Workspace,
  split_id : String,
  bp : Int32,
) -> Result[Workspace, WorkspaceError] {
  if bp < 0 || bp > 10000 {
    return Err(Geometry(InvalidRatio(bp)))
  }
  let (root, axis, first, second) = match
    workspace_resize_target(self, split_id) {
    Ok(target) => target
    Err(error) => return Err(error)
  }
  let updated = replace_node(
    root,
    split_id,
    Split(split_id, axis, bp, first, second),
  )
  Ok(Workspace::{ root: Some(updated), })
}

///|
// After projection, the first visible leaf touches the top and left edges
// of its subtree, and the last touches the bottom and right edges.
fn workspace_edge_tab(node : Node, last~ : Bool) -> String? {
  match node {
    Group(_, _, active) => active
    Split(_, _, _, first, second) => {
      let (near, far) = if last { (second, first) } else { (first, second) }
      match workspace_edge_tab(near, last~) {
        Some(id) => Some(id)
        None => workspace_edge_tab(far, last~)
      }
    }
  }
}

///|
/// Set the first child's preferred pixel extent in the current solved layout.
/// Placement still applies minimum sizes and basis-point quantization.
pub fn Workspace::resize_pixels(
  self : Workspace,
  split_id : String,
  first_px : Int32,
  size : Size,
  divider~ : Int32,
) -> Result[Workspace, WorkspaceError] {
  let (root, axis, first, second) = match
    workspace_resize_target(self, split_id) {
    Ok(target) => target
    Err(error) => return Err(error)
  }
  guard workspace_edge_tab(first, last=false) is Some(first_id) &&
    workspace_edge_tab(second, last=true) is Some(last_id) else {
    return Err(HiddenSplit(split_id))
  }
  let rects = match self.solve(size, divider~) {
    Ok(value) => value
    Err(error) => return Err(error)
  }
  guard rects.get(first_id) is Some(a) && rects.get(last_id) is Some(b) else {
    return Err(HiddenSplit(split_id))
  }
  let span = match axis {
    Horizontal => b.x + b.width - a.x - divider
    Vertical => b.y + b.height - a.y - divider
  }
  if span == 0 {
    return Err(ZeroSpan(split_id))
  }
  if first_px < 0 || first_px > span {
    return Err(InvalidPixels(first_px))
  }
  let bp = @sizing.ratio_for_extent(span, first_px)
  let updated = replace_node(
    root,
    split_id,
    Split(split_id, axis, bp, first, second),
  )
  Ok(Workspace::{ root: Some(updated), })
}
