///|
pub(all) struct Tab {
  id : String
  minimum : Size
  closed : Bool
}

///|
priv struct TabLocation {
  group_id : String
  tabs : Array[Tab]
  active : String?
  index : Int32
}

///|
fn locate_workspace_tab(node : Node, id : String) -> TabLocation? {
  match node {
    Group(group_id, tabs, active) => {
      for index, tab in tabs {
        if tab.id == id {
          return Some({ group_id, tabs, active, index, })
        }
      }
      None
    }
    Split(_, _, _, first, second) =>
      match locate_workspace_tab(first, id) {
        Some(found) => Some(found)
        None => locate_workspace_tab(second, id)
      }
  }
}

///|
pub fn Workspace::find_tab(self : Workspace, id : String) -> Tab? {
  guard self.root is Some(root) else { return None }
  match locate_workspace_tab(root, id) {
    Some(found) => Some(found.tabs[found.index])
    None => None
  }
}

///|
fn next_active_tab(tabs : Array[Tab], index : Int32) -> String? {
  for i in (index + 1)..<tabs.length() {
    let tab = tabs[i]
    if !tab.closed {
      return Some(tab.id)
    }
  }
  for i = index - 1; i >= 0; i = i - 1 {
    let tab = tabs[i]
    if !tab.closed {
      return Some(tab.id)
    }
  }
  None
}

///|
priv enum TabAction {
  Activate
  Close
  Reopen
}

///|
fn Workspace::update_tab(
  self : Workspace,
  id : String,
  action : TabAction,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownTab(id)) }
  guard locate_workspace_tab(root, id) is Some(found) else {
    return Err(UnknownTab(id))
  }
  let tab = found.tabs[found.index]
  let (tabs, active) = match action {
    Activate => {
      if tab.closed {
        return Err(ClosedTab(id))
      }
      if found.active == Some(id) {
        return Ok(self)
      }
      (found.tabs, Some(id))
    }
    Close => {
      if tab.closed {
        return Err(ClosedTab(id))
      }
      let tabs = found.tabs.copy()
      tabs[found.index] = { ..tab, closed: true, }
      let active = if found.active == Some(id) {
        next_active_tab(tabs, found.index)
      } else {
        found.active
      }
      (tabs, active)
    }
    Reopen => {
      if !tab.closed {
        return Err(OpenTab(id))
      }
      let tabs = found.tabs.copy()
      tabs[found.index] = { ..tab, closed: false, }
      (tabs, Some(id))
    }
  }
  let updated = replace_node(
    root,
    found.group_id,
    Group(found.group_id, tabs, active),
  )
  Ok(Workspace::{ root: Some(updated), })
}

///|
pub fn Workspace::activate(
  self : Workspace,
  id : String,
) -> Result[Workspace, WorkspaceError] {
  self.update_tab(id, Activate)
}

///|
pub fn Workspace::close(
  self : Workspace,
  id : String,
) -> Result[Workspace, WorkspaceError] {
  self.update_tab(id, Close)
}

///|
/// Close each requested tab in order; any error discards the entire batch.
pub fn Workspace::close_tabs(
  self : Workspace,
  ids : Array[String],
) -> Result[Workspace, WorkspaceError] {
  let mut candidate = self
  for id in ids {
    match candidate.close(id) {
      Ok(updated) => candidate = updated
      Err(error) => return Err(error)
    }
  }
  Ok(candidate)
}

///|
/// Which open siblings of an open anchor tab to close.
pub(all) enum TabCloseScope {
  Others
  ToRight
}

///|
/// Return a fresh array of open tab IDs in the source group's slot order.
/// An all-closed group returns an empty array; invalid group IDs are errors.
pub fn Workspace::open_tab_ids(
  self : Workspace,
  group_id : String,
) -> Result[Array[String], WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownNode(group_id)) }
  let tabs = match locate_workspace_node(root, group_id) {
    Some(Group(_, tabs, _)) => tabs
    Some(Split(_, _, _, _, _)) => return Err(NotGroup(group_id))
    None => return Err(UnknownNode(group_id))
  }
  let ids = []
  for tab in tabs {
    if !tab.closed {
      ids.push(tab.id)
    }
  }
  Ok(ids)
}

///|
/// Select exactly the IDs a scoped close would close, in source slot order.
/// The anchor must be open even if no tabs qualify. The result excludes the
/// anchor, closed slots, and other groups. Use this list for permission checks
/// before passing it to `close_tabs` on the same workspace snapshot.
pub fn Workspace::tab_close_targets(
  self : Workspace,
  anchor : String,
  scope : TabCloseScope,
) -> Result[Array[String], WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownTab(anchor)) }
  guard locate_workspace_tab(root, anchor) is Some(found) else {
    return Err(UnknownTab(anchor))
  }
  if found.tabs[found.index].closed {
    return Err(ClosedTab(anchor))
  }
  let start = match scope {
    Others => 0
    ToRight => found.index + 1
  }
  let targets = []
  for index in start..<found.tabs.length() {
    let tab = found.tabs[index]
    if index != found.index && !tab.closed {
      targets.push(tab.id)
    }
  }
  Ok(targets)
}

///|
/// Close all other open tabs in the anchor's group without removing their slots.
pub fn Workspace::close_other_tabs(
  self : Workspace,
  anchor : String,
) -> Result[Workspace, WorkspaceError] {
  self.tab_close_targets(anchor, Others).bind(ids => self.close_tabs(ids))
}

///|
/// Close the open tabs on the right of the anchor in its group.
pub fn Workspace::close_tabs_to_right(
  self : Workspace,
  anchor : String,
) -> Result[Workspace, WorkspaceError] {
  self.tab_close_targets(anchor, ToRight).bind(ids => self.close_tabs(ids))
}

///|
pub fn Workspace::reopen(
  self : Workspace,
  id : String,
) -> Result[Workspace, WorkspaceError] {
  self.update_tab(id, Reopen)
}

///|
fn validate_tab_minimum(minimum : Size) -> Result[Unit, WorkspaceError] {
  if minimum.width < 0 || minimum.height < 0 {
    return Err(Geometry(InvalidSize(minimum)))
  }
  Ok(())
}

///|
/// Append an open tab and activate it. An empty workspace creates `group_id`;
/// otherwise `group_id` must already name a group in the original tree.
pub fn Workspace::add_tab(
  self : Workspace,
  group_id : String,
  id : String,
  minimum : Size,
) -> Result[Workspace, WorkspaceError] {
  let tab : Tab = { id, minimum, closed: false, }
  guard self.root is Some(root) else {
    return Workspace::new(Some(Group(group_id, [tab], Some(id))))
  }
  let existing = match locate_workspace_node(root, group_id) {
    Some(Group(_, tabs, _)) => tabs
    Some(Split(_, _, _, _, _)) => return Err(NotGroup(group_id))
    None => return Err(UnknownNode(group_id))
  }
  if validate_new_workspace_id(root, id) is Err(error) {
    return Err(error)
  }
  if validate_tab_minimum(minimum) is Err(error) {
    return Err(error)
  }
  let tabs = existing.copy()
  tabs.push(tab)
  let updated = replace_node(root, group_id, Group(group_id, tabs, Some(id)))
  Ok(Workspace::{ root: Some(updated), })
}

///|
// Preserve every other slot (including closed tabs); only zero slots prune a group.
fn group_after_tab_removal(found : TabLocation) -> Node? {
  let tabs = found.tabs
  let index = found.index
  if tabs.length() == 1 {
    return None
  }
  let active = if found.active == Some(tabs[index].id) {
    next_active_tab(tabs, index)
  } else {
    found.active
  }
  let remaining = Array::makei(tabs.length() - 1, fn(i) {
    tabs[if i < index { i } else { i + 1 }]
  })
  Some(Group(found.group_id, remaining, active))
}

///|
/// Remove an open or closed tab. Empty groups are pruned; groups that still
/// hold closed tabs remain available for reopening.
pub fn Workspace::remove_tab(
  self : Workspace,
  id : String,
) -> Result[Workspace, WorkspaceError] {
  guard self.root is Some(root) else { return Err(UnknownTab(id)) }
  guard locate_workspace_tab(root, id) is Some(found) else {
    return Err(UnknownTab(id))
  }
  let replacement = match group_after_tab_removal(found) {
    Some(group) => Replaced(group)
    None => Removed
  }
  let updated = match edit_workspace_node(root, found.group_id, replacement) {
    Replaced(node) => Some(node)
    Removed => None
    Unchanged => Some(root)
  }
  Ok(Workspace::{ root: updated, })
}

///|
/// Resolve a tab's owning group, including closed slots, without copying its subtree.
pub fn Workspace::group_of_tab(self : Workspace, id : String) -> String? {
  guard self.root is Some(root) else { return None }
  locate_workspace_tab(root, id).map(found => found.group_id)
}
