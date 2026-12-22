///|
pub(all) enum DockZone {
  Left
  Right
  Top
  Bottom
  Center
}

///|
pub(all) struct DockRequest {
  tab_id : String
  target_group : String
  zone : DockZone
  // (split ID, group ID) for edge docking; absent for center docking.
  new_ids : (String, String)?
}

///|
pub struct DockPlan {
  priv candidate : Workspace
  priv tab_rect : Rect
}

///|
/// Return the moved tab's rectangle in the candidate layout.
pub fn DockPlan::rect(self : DockPlan) -> Rect {
  self.tab_rect
}

///|
/// Return the already solved candidate without solving or copying again.
pub fn DockPlan::commit(self : DockPlan) -> Workspace {
  self.candidate
}

///|
fn validate_dock_ids(
  root : Node,
  split_id : String,
  group_id : String,
) -> Result[Unit, WorkspaceError] {
  // Check the original tree, even IDs that would disappear on removal.
  for id in [split_id, group_id] {
    if validate_new_workspace_id(root, id) is Err(error) {
      return Err(error)
    }
  }
  if split_id == group_id {
    return Err(DuplicateId(group_id))
  }
  Ok(())
}

///|
fn visible_dock_rect(rects : Map[String, Rect], active : String) -> Rect? {
  guard rects.get(active) is Some(rect) && rect.width > 0 && rect.height > 0 else {
    return None
  }
  Some(rect)
}

///|
// Edit the original tree; the optional geometry only restricts addressable endpoints.
fn Workspace::dock_candidate(
  self : Workspace,
  request : DockRequest,
  visible_rects? : Map[String, Rect],
  ratio~ : Int32 = 5000,
) -> Result[Workspace, WorkspaceError] {
  let { tab_id, target_group, zone, new_ids, } = request
  guard self.root is Some(root) &&
    locate_workspace_tab(root, tab_id) is Some(source) else {
    return Err(UnknownTab(tab_id))
  }
  let tab = source.tabs[source.index]
  if tab.closed {
    return Err(ClosedTab(tab_id))
  }
  let (target, target_tabs, target_active) = match
    locate_workspace_node(root, target_group) {
    Some(Group(_, _, None)) => return Err(HiddenGroup(target_group))
    Some(Group(_, tabs, Some(active)) as group) => (group, tabs, active)
    Some(Split(_, _, _, _, _)) => return Err(NotGroup(target_group))
    None => return Err(UnknownNode(target_group))
  }
  if visible_rects is Some(rects) {
    // Rectangles belong to active tabs; an inactive open tab can also be moved.
    guard source.active is Some(active) &&
      visible_dock_rect(rects, active) is Some(_) else {
      return Err(HiddenGroup(source.group_id))
    }
    if visible_dock_rect(rects, target_active) is None {
      return Err(HiddenGroup(target_group))
    }
  }
  let edge = dock_edge(zone)
  let source_after = group_after_tab_removal(source)
  let same_group = source.group_id == target_group
  if same_group {
    guard edge is Some(_) && source_after is Some(Group(_, _, Some(_))) else {
      return Err(InvalidDock)
    }
  }
  let placement = match (edge, new_ids) {
    (None, None) => None
    (Some((axis, before)), Some((split_id, group_id))) => {
      if validate_dock_ids(root, split_id, group_id) is Err(error) {
        return Err(error)
      }
      Some((axis, before, split_id, group_id))
    }
    _ => return Err(InvalidDock)
  }
  let target_after = match placement {
    None => {
      let tabs = target_tabs.copy()
      tabs.push(tab)
      Group(target_group, tabs, Some(tab_id))
    }
    Some((axis, before, split_id, group_id)) => {
      let group = Group(group_id, [tab], Some(tab_id))
      let anchor = if same_group {
        guard source_after is Some(remaining) else { return Err(InvalidDock) }
        remaining
      } else {
        target
      }
      make_edge_split(split_id, axis, before, ratio, group, anchor)
    }
  }
  guard edit_workspace_group_pair(
      root,
      source.group_id,
      source_after,
      target_group,
      target_after,
    )
    is Replaced(updated) else {
    return Err(InvalidDock)
  }
  let candidate = Workspace::{ root: Some(updated), }
  // Validate the final tree: removing an empty source can promote the target.
  if candidate.validate() is Err(error) {
    return Err(error)
  }
  Ok(candidate)
}

///|
/// Move an open tab in a candidate workspace and solve it without changing self.
pub fn Workspace::preview_dock(
  self : Workspace,
  request : DockRequest,
  size : Size,
  divider~ : Int32,
) -> Result[DockPlan, WorkspaceError] {
  let candidate = match self.dock_candidate(request) {
    Ok(candidate) => candidate
    Err(error) => return Err(error)
  }
  let rects = match candidate.solve(size, divider~) {
    Ok(value) => value
    Err(error) => return Err(error)
  }
  guard rects.get(request.tab_id) is Some(tab_rect) else {
    return Err(InvalidDock)
  }
  Ok(DockPlan::{ candidate, tab_rect, })
}

///|
/// Move an open tab between visible groups without editing the current workspace.
/// Apply the same policy to the original and the candidate. A successful plan
/// commits the full candidate tree; its rectangle is from the returned view.
pub fn Workspace::preview_adaptive_dock(
  self : Workspace,
  request : DockRequest,
  size : Size,
  divider~ : Int32,
  priorities~ : Map[String, Int32],
  previous~ : Array[String],
  margin~ : Int32,
  manual~ : Array[String] = [],
  rules~ : Map[String, GroupSizing] = {},
) -> Result[(DockPlan, Adapted), WorkspaceError] {
  let source = match
    self.adapt(size, divider~, priorities~, previous~, margin~, manual~, rules~) {
    Ok(view) => view
    Err(error) => return Err(error)
  }
  let candidate = match
    self.dock_candidate(request, visible_rects=source.rects) {
    Ok(candidate) => candidate
    Err(error) => return Err(error)
  }
  let adapted = match
    candidate.adapt(
      size,
      divider~,
      priorities~,
      previous~,
      margin~,
      manual~,
      rules~,
    ) {
    Ok(view) => view
    Err(error) => return Err(error)
  }
  guard adapted.visible.root is Some(root) &&
    locate_workspace_node(root, request.target_group)
    is Some(Group(_, _, Some(active))) &&
    visible_dock_rect(adapted.rects, active) is Some(_) else {
    return Err(HiddenGroup(request.target_group))
  }
  // Docking activates the moved tab in its destination group.
  guard visible_dock_rect(adapted.rects, request.tab_id) is Some(tab_rect) else {
    let destination = match request.new_ids {
      Some((_, group_id)) => group_id
      None => request.target_group
    }
    return Err(HiddenGroup(destination))
  }
  Ok((DockPlan::{ candidate, tab_rect, }, adapted))
}
