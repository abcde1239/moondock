///|
fn require_unlocked(
  locked : Map[String, Unit],
  group : String,
) -> Unit raise DispatchError {
  if locked.contains(group) {
    raise DispatchError("Locked group: \{group}.")
  }
}

///|
fn find_group(
  node : @dock.Node,
  matches : (String, Array[@dock.Tab]) -> Bool,
) -> String? {
  match node {
    Group(group, tabs, _) =>
      if matches(group, tabs) {
        Some(group)
      } else {
        None
      }
    Split(_, _, _, first, second) =>
      match find_group(first, matches) {
        Some(group) => Some(group)
        None => find_group(second, matches)
      }
  }
}

///|
fn tab_group(
  workspace : @dock.Workspace,
  root_id : String?,
  id : String,
) -> String? {
  guard root_id is Some(root_id) && workspace.find_node(root_id) is Some(root) else {
    return None
  }
  find_group(root, (_, tabs) => tabs.any(tab => tab.id == id))
}

///|
fn require_tab_unlocked(
  locked : Map[String, Unit],
  workspace : @dock.Workspace,
  root_id : String?,
  id : String,
) -> Unit raise DispatchError {
  if !locked.is_empty() && tab_group(workspace, root_id, id) is Some(group) {
    require_unlocked(locked, group)
  }
}

///|
fn require_subtree_unlocked(
  locked : Map[String, Unit],
  workspace : @dock.Workspace,
  id : String?,
) -> Unit raise DispatchError {
  // Lock ancestry comes from the unpruned tree, including folded/closed groups.
  if !locked.is_empty() &&
    id is Some(id) &&
    workspace.find_node(id) is Some(node) &&
    find_group(node, (group, _) => locked.contains(group)) is Some(group) {
    require_unlocked(locked, group)
  }
}

///|
fn require_split_unlocked(
  locked : Map[String, Unit],
  workspace : @dock.Workspace,
  id : String,
) -> Unit raise DispatchError {
  if !locked.is_empty() &&
    workspace.find_node(id) is Some(Split(_, _, _, _, _) as split) &&
    find_group(split, (group, _) => locked.contains(group)) is Some(group) {
    require_unlocked(locked, group)
  }
}
