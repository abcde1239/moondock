///|
// Rewrite the union of the two paths, promoting a sibling if its peer is removed.
fn edit_workspace_group_pair(
  node : Node,
  source_id : String,
  source_after : Node?,
  target_id : String,
  target_after : Node,
) -> WorkspaceEdit {
  match node {
    Group(id, _, _) => {
      // A same-group edge replacement already includes the removal.
      if id == target_id {
        return Replaced(target_after)
      }
      if id != source_id {
        return Unchanged
      }
      match source_after {
        Some(group) => Replaced(group)
        None => Removed
      }
    }
    Split(id, axis, bp, first, second) =>
      edit_workspace_split(
        id,
        axis,
        bp,
        first,
        second,
        edit_workspace_group_pair(
          first, source_id, source_after, target_id, target_after,
        ),
        edit_workspace_group_pair(
          second, source_id, source_after, target_id, target_after,
        ),
      )
  }
}

///|
// Find a group on the unprojected tree; a group need not have any open tabs.
fn workspace_group_tabs(
  root : Node,
  id : String,
) -> Result[(Array[Tab], String?), WorkspaceError] {
  match locate_workspace_node(root, id) {
    Some(Group(_, tabs, active)) => Ok((tabs, active))
    Some(Split(_, _, _, _, _)) => Err(NotGroup(id))
    None => Err(UnknownNode(id))
  }
}

///|
// Return the physical slot before the indexed open tab, or append after the
// last physical slot when the index equals the number of open tabs.
fn open_insertion_slot(tabs : Array[Tab], index : Int32) -> Int32? {
  if index < 0 {
    return None
  }
  let mut open = 0
  for slot, tab in tabs {
    if !tab.closed {
      if index == open {
        return Some(slot)
      }
      open += 1
    }
  }
  if index == open {
    Some(tabs.length())
  } else {
    None
  }
}

///|
/// Move an open tab to its final zero-based open position and activate it.
/// The source is pruned only if it loses its last physical tab slot.
pub fn Workspace::move_tab(
  self : Workspace,
  id : String,
  target : String,
  index : Int32,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) &&
    locate_workspace_tab(root, id) is Some(source) else {
    return Err(UnknownTab(id))
  }
  let tab = source.tabs[source.index]
  if tab.closed {
    return Err(ClosedTab(id))
  }
  if source.group_id == target {
    return self
      .reorder_tab(id, index)
      .bind(fn(candidate) { candidate.activate(id) })
  }
  let (tabs, _) = match workspace_group_tabs(root, target) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  guard open_insertion_slot(tabs, index) is Some(slot) else {
    return Err(InvalidTabIndex(index))
  }
  let inserted = Array::makei(tabs.length() + 1, fn(i) {
    if i == slot {
      tab
    } else {
      tabs[if i < slot { i } else { i - 1 }]
    }
  })
  guard edit_workspace_group_pair(
      root,
      source.group_id,
      group_after_tab_removal(source),
      target,
      Group(target, inserted, Some(id)),
    )
    is Replaced(updated) else {
    return Err(UnknownNode(target))
  }
  Ok(Workspace::{ root: Some(updated), })
}

///|
/// Append the source group's slots to the target and prune the source group.
/// Prefer the target's active tab; otherwise keep the source's active tab.
pub fn Workspace::merge_groups(
  self : Workspace,
  source : String,
  target : String,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownNode(source)) }
  let (source_tabs, source_active) = match workspace_group_tabs(root, source) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  if source == target {
    return Ok(self)
  }
  let (target_tabs, target_active) = match workspace_group_tabs(root, target) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  let tabs = target_tabs.copy()
  for tab in source_tabs {
    tabs.push(tab)
  }
  let active = match target_active {
    Some(_) => target_active
    None => source_active
  }
  guard edit_workspace_group_pair(
      root,
      source,
      None,
      target,
      Group(target, tabs, active),
    )
    is Replaced(updated) else {
    return Err(UnknownNode(target))
  }
  Ok(Workspace::{ root: Some(updated), })
}

///|
/// Move one open tab between independent workspaces. Both snapshots remain
/// untouched on failure; an empty destination creates its first group.
pub fn Workspace::transfer_tab(
  self : Workspace,
  destination : Workspace,
  id : String,
  group : String,
  index : Int32,
) -> Result[(Workspace, Workspace), WorkspaceError] {
  guard self.find_tab(id) is Some(tab) else { return Err(UnknownTab(id)) }
  if tab.closed {
    return Err(ClosedTab(id))
  }
  let added = match destination.add_tab(group, id, tab.minimum) {
    Ok(next) => next
    Err(error) => return Err(error)
  }
  let target = match added.reorder_tab(id, index) {
    Ok(next) => next
    Err(error) => return Err(error)
  }
  self.remove_tab(id).map(source => (source, target))
}
