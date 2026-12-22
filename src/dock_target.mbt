///|
/// A whole group keeps its ID and all slots when moved to an edge.
pub(all) enum DockSource {
  FromTab(String)
  FromGroup(String)
}

///|
/// Insert uses the final open-tab index. Edge ratios describe the first child.
pub(all) enum DockTarget {
  InsertAt(String, Int32)
  RootEdge(DockZone, String, Int32)
  NodeEdge(String, DockZone, String, Int32)
}

///|
fn has_active_group(node : Node) -> Bool {
  match node {
    Group(_, _, active) => active is Some(_)
    Split(_, _, _, a, b) => has_active_group(a) || has_active_group(b)
  }
}

///|
// Detach within the anchor first: pruning can remove the anchor split itself.
fn attach_edge(
  root : Node,
  anchor_id : String?,
  source_id : String,
  replacement : WorkspaceEdit,
  moved : Node,
  zone : DockZone,
  split : String,
  ratio : Int32,
) -> Result[Workspace, WorkspaceError] {
  guard dock_edge(zone) is Some((axis, before)) else { return Err(InvalidDock) }
  if ratio < 0 || ratio > 10000 {
    return Err(Geometry(InvalidRatio(ratio)))
  }
  if validate_new_workspace_id(root, split) is Err(e) {
    return Err(e)
  }
  let anchor = match anchor_id {
    None => root
    Some(id) =>
      match locate_workspace_node(root, id) {
        None => return Err(UnknownNode(id))
        Some(node) => node
      }
  }
  let (base, remaining) = match
    edit_workspace_node(anchor, source_id, replacement) {
    Removed => return Err(InvalidDock)
    Replaced(rest) => (root, rest)
    Unchanged => {
      guard edit_workspace_node(root, source_id, replacement) is Replaced(rest) else {
        return Err(InvalidDock)
      }
      (rest, anchor)
    }
  }
  if !has_active_group(remaining) {
    return Err(InvalidDock)
  }
  let edge = make_edge_split(split, axis, before, ratio, moved, remaining)
  let updated = match anchor_id {
    None => edge
    Some(id) => replace_node(base, id, edge)
  }
  let candidate = Workspace::{ root: Some(updated), }
  if candidate.validate() is Err(e) {
    return Err(e)
  }
  Ok(candidate)
}

///|
/// Place a tab or group without solving. Supply group_id only for a tab at an edge.
pub fn Workspace::dock_to(
  self : Workspace,
  source : DockSource,
  target : DockTarget,
  group_id? : String,
) -> Result[Workspace, WorkspaceError] {
  if target is InsertAt(id, index) {
    if group_id is Some(_) {
      return Err(InvalidDock)
    }
    match source {
      FromTab(tab) => return self.move_tab(tab, id, index)
      FromGroup(group) => {
        if group == id {
          return Err(InvalidDock)
        }
        guard self.root is Some(root) else { return Err(UnknownNode(group)) }
        let (slots, active) = match workspace_group_tabs(root, group) {
          Err(e) => return Err(e)
          Ok(value) => value
        }
        if active is None {
          return Err(HiddenGroup(group))
        }
        let (tabs, _) = match workspace_group_tabs(root, id) {
          Err(e) => return Err(e)
          Ok(value) => value
        }
        guard open_insertion_slot(tabs, index) is Some(slot) else {
          return Err(InvalidTabIndex(index))
        }
        let merged = Array::makei(tabs.length() + slots.length(), fn(i) {
          if i < slot {
            tabs[i]
          } else if i < slot + slots.length() {
            slots[i - slot]
          } else {
            tabs[i - slots.length()]
          }
        })
        guard edit_workspace_group_pair(
            root,
            group,
            None,
            id,
            Group(id, merged, active),
          )
          is Replaced(updated) else {
          return Err(InvalidDock)
        }
        return Ok(Workspace::{ root: Some(updated), })
      }
    }
  }
  let (anchor, zone, split, ratio) = match target {
    RootEdge(zone, split, ratio) => (None, zone, split, ratio)
    NodeEdge(id, zone, split, ratio) => (Some(id), zone, split, ratio)
    InsertAt(_, _) => return Err(InvalidDock)
  }
  guard self.root is Some(root) else { return Err(InvalidDock) }
  match source {
    FromGroup(id) => {
      if group_id is Some(_) {
        return Err(InvalidDock)
      }
      let group = match locate_workspace_node(root, id) {
        None => return Err(UnknownNode(id))
        Some(Split(_, _, _, _, _)) => return Err(NotGroup(id))
        Some(Group(_, _, None)) => return Err(HiddenGroup(id))
        Some(node) => node
      }
      attach_edge(root, anchor, id, Removed, group, zone, split, ratio)
    }
    FromTab(id) => {
      guard group_id is Some(new_group) else { return Err(InvalidDock) }
      guard locate_workspace_tab(root, id) is Some(found) else {
        return Err(UnknownTab(id))
      }
      let tab = found.tabs[found.index]
      if tab.closed {
        return Err(ClosedTab(id))
      }
      if validate_new_workspace_id(root, new_group) is Err(e) {
        return Err(e)
      }
      let replacement = match group_after_tab_removal(found) {
        None => Removed
        Some(node) => Replaced(node)
      }
      attach_edge(
        root,
        anchor,
        found.group_id,
        replacement,
        Group(new_group, [tab], Some(id)),
        zone,
        split,
        ratio,
      )
    }
  }
}

///|
/// Preview an explicit destination. The rectangle belongs to the moved active tab.
pub fn Workspace::preview_dock_to(
  self : Workspace,
  source : DockSource,
  target : DockTarget,
  size : Size,
  divider~ : Int32,
  group_id? : String,
) -> Result[DockPlan, WorkspaceError] {
  let candidate = match self.dock_to(source, target, group_id?) {
    Err(e) => return Err(e)
    Ok(value) => value
  }
  let active = match source {
    FromTab(id) => id
    FromGroup(id) => {
      guard self.root is Some(root) &&
        locate_workspace_node(root, id) is Some(Group(_, _, Some(tab))) else {
        return Err(InvalidDock)
      }
      tab
    }
  }
  let rects = match candidate.solve(size, divider~) {
    Err(e) => return Err(e)
    Ok(value) => value
  }
  guard visible_dock_rect(rects, active) is Some(tab_rect) else {
    return Err(InvalidDock)
  }
  Ok(DockPlan::{ candidate, tab_rect, })
}
