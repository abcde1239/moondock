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
fn require_tab_unlocked(
  locked : Map[String, Unit],
  workspace : @dock.Workspace,
  id : String,
) -> Unit raise DispatchError {
  if !locked.is_empty() && workspace.group_of_tab(id) is Some(group) {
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
