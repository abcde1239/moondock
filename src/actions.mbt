///|
/// Move an open tab to its final zero-based position among its group's open
/// tabs. Closed slots and the active tab stay unchanged.
pub fn Workspace::reorder_tab(
  self : Workspace,
  id : String,
  index : Int32,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownTab(id)) }
  guard locate_workspace_tab(root, id) is Some(found) else {
    return Err(UnknownTab(id))
  }
  let moved = found.tabs[found.index]
  if moved.closed {
    return Err(ClosedTab(id))
  }
  let open_slots : Array[Int32] = []
  let mut source = 0
  for slot, tab in found.tabs {
    if !tab.closed {
      if slot == found.index {
        source = open_slots.length()
      }
      open_slots.push(slot)
    }
  }
  if index < 0 || index >= open_slots.length() {
    return Err(InvalidTabIndex(index))
  }
  if source == index {
    return Ok(self)
  }
  // Shift only the open slots in the affected range, reading from the original.
  let tabs = found.tabs.copy()
  if source < index {
    for i in source..<index {
      tabs[open_slots[i]] = found.tabs[open_slots[i + 1]]
    }
  } else {
    for i in index..<source {
      tabs[open_slots[i + 1]] = found.tabs[open_slots[i]]
    }
  }
  tabs[open_slots[index]] = moved
  let updated = replace_node(
    root,
    found.group_id,
    Group(found.group_id, tabs, found.active),
  )
  Ok(Workspace::{ root: Some(updated), })
}

///|
fn locate_open_group(root : Node, id : String) -> Result[Node, WorkspaceError] {
  match locate_workspace_node(root, id) {
    Some(Group(_, _, Some(_)) as group) => Ok(group)
    Some(Group(_, _, None)) => Err(HiddenGroup(id))
    Some(Split(_, _, _, _, _)) => Err(NotGroup(id))
    None => Err(UnknownNode(id))
  }
}

///|
// Match both IDs in the original tree and rebuild only affected paths.
fn swap_group_leaves(
  node : Node,
  first_id : String,
  second_id : String,
  first_group : Node,
  second_group : Node,
) -> Node? {
  match node {
    Group(id, _, _) if id == first_id => Some(second_group)
    Group(id, _, _) if id == second_id => Some(first_group)
    Group(_, _, _) => None
    Split(id, axis, ratio, first, second) => {
      let a = swap_group_leaves(
        first, first_id, second_id, first_group, second_group,
      )
      let b = swap_group_leaves(
        second, first_id, second_id, first_group, second_group,
      )
      match (a, b) {
        (None, None) => None
        _ =>
          Some(Split(id, axis, ratio, a.unwrap_or(first), b.unwrap_or(second)))
      }
    }
  }
}

///|
/// Exchange two group leaves, keeping their IDs, tabs and active selections.
/// A group with at least one open tab may be swapped even if auto-folded in a
/// viewport. Swapping a valid group with itself is a no-op.
pub fn Workspace::swap_groups(
  self : Workspace,
  first : String,
  second : String,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownNode(first)) }
  let first_group = match locate_open_group(root, first) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  if first == second {
    return Ok(self)
  }
  let second_group = match locate_open_group(root, second) {
    Ok(group) => group
    Err(error) => return Err(error)
  }
  let updated = swap_group_leaves(
    root, first, second, first_group, second_group,
  )
  Ok(Workspace::{ root: Some(updated.unwrap_or(root)), })
}
