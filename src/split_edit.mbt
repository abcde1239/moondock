///|
fn dock_edge(zone : DockZone) -> (Axis, Bool)? {
  match zone {
    Left => Some((Horizontal, true))
    Right => Some((Horizontal, false))
    Top => Some((Vertical, true))
    Bottom => Some((Vertical, false))
    Center => None
  }
}

///|
fn make_edge_split(
  id : String,
  axis : Axis,
  before : Bool,
  ratio : Int32,
  group : Node,
  anchor : Node,
) -> Node {
  if before {
    Split(id, axis, ratio, group, anchor)
  } else {
    Split(id, axis, ratio, anchor, group)
  }
}

///|
/// Dock an existing open tab at a group's edge without solving a viewport.
/// The ratio is the first child's share in basis points, even if it is the anchor.
pub fn Workspace::split_tab(
  self : Workspace,
  id : String,
  target : String,
  zone : DockZone,
  split_id : String,
  group_id : String,
  ratio : Int32,
) -> Result[Workspace, WorkspaceError] {
  if ratio < 0 || ratio > 10000 {
    return Err(Geometry(InvalidRatio(ratio)))
  }
  if zone is Center {
    return Err(InvalidDock)
  }
  self.dock_candidate(
    {
      tab_id: id,
      target_group: target,
      zone,
      new_ids: Some((split_id, group_id)),
    },
    ratio~,
  )
}

///|
/// Create a group with one new open tab beside an existing group.
/// The ratio is the first child's share in basis points.
pub fn Workspace::split_group(
  self : Workspace,
  target : String,
  zone : DockZone,
  split_id : String,
  group_id : String,
  id : String,
  minimum : Size,
  ratio : Int32,
) -> Result[Workspace, WorkspaceError] {
  if ratio < 0 || ratio > 10000 {
    return Err(Geometry(InvalidRatio(ratio)))
  }
  guard dock_edge(zone) is Some((axis, before)) else { return Err(InvalidDock) }
  guard self.root is Some(root) else { return Err(UnknownNode(target)) }
  let (tabs, active) = match workspace_group_tabs(root, target) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  if validate_dock_ids(root, split_id, group_id) is Err(error) {
    return Err(error)
  }
  if validate_new_workspace_id(root, id) is Err(error) {
    return Err(error)
  }
  if id == split_id || id == group_id {
    return Err(DuplicateId(id))
  }
  if validate_tab_minimum(minimum) is Err(error) {
    return Err(error)
  }
  let group = Group(group_id, [{ id, minimum, closed: false, }], Some(id))
  let split = make_edge_split(
    split_id,
    axis,
    before,
    ratio,
    group,
    Group(target, tabs, active),
  )
  let candidate = Workspace::{ root: Some(replace_node(root, target, split)), }
  match candidate.validate() {
    Ok(_) => Ok(candidate)
    Err(error) => Err(error)
  }
}

///|
fn equalize_workspace_node(node : Node) -> Node? {
  match node {
    Group(_, _, _) => None
    Split(id, axis, ratio, first, second) => {
      let left = equalize_workspace_node(first)
      let right = equalize_workspace_node(second)
      if ratio == 5000 && left is None && right is None {
        return None
      }
      Some(
        Split(id, axis, 5000, left.unwrap_or(first), right.unwrap_or(second)),
      )
    }
  }
}

///|
/// Reset every original split to a 50/50 preference, including hidden splits.
pub fn Workspace::equalize(
  self : Workspace,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) &&
    equalize_workspace_node(root) is Some(updated) else {
    return Ok(self)
  }
  Ok(Workspace::{ root: Some(updated), })
}

///|
/// Reset only the requested split and its descendants, including hidden ones.
pub fn Workspace::equalize_subtree(
  self : Workspace,
  id : String,
) -> Result[Workspace, WorkspaceError] {
  self.edit_split(id, equalize_workspace_node)
}

///|
priv enum SplitEdit {
  Missing
  GroupTarget
  Same
  Updated(Node)
}

///|
// Resolve and rewrite in one traversal. A matching no-op stops the search
// without rebuilding ancestors. Only a changed path allocates new splits.
fn Workspace::edit_split(
  self : Workspace,
  id : String,
  edit : (Node) -> Node?,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownNode(id)) }
  fn visit(node : Node) -> SplitEdit {
    match node {
      Group(key, _, _) => if key == id { GroupTarget } else { Missing }
      Split(key, axis, ratio, a, b) => {
        if key == id {
          return match edit(node) {
            Some(next) => Updated(next)
            None => Same
          }
        }
        match visit(a) {
          Updated(left) => Updated(Split(key, axis, ratio, left, b))
          Missing =>
            match visit(b) {
              Updated(right) => Updated(Split(key, axis, ratio, a, right))
              result => result
            }
          result => result
        }
      }
    }
  }
  match visit(root) {
    Missing => Err(UnknownNode(id))
    GroupTarget => Err(NotSplit(id))
    Same => Ok(self)
    Updated(next) => Ok(Workspace::{ root: Some(next), })
  }
}
