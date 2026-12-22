///|
pub(all) enum Node {
  Group(String, Array[Tab], String?)
  Split(String, Axis, Int32, Node, Node)
}

///|
pub struct Workspace {
  priv root : Node?
}

///|
#derive(Eq, Debug)
pub(all) enum WorkspaceError {
  Geometry(LayoutError)
  InvalidId(String)
  DuplicateId(String)
  InvalidActive(String)
  UnknownNode(String)
  UnknownTab(String)
  NotSplit(String)
  ClosedTab(String)
  OpenTab(String)
  HiddenSplit(String)
  InvalidPixels(Int32)
  ZeroSpan(String)
  InvalidDock
  NotGroup(String)
  HiddenGroup(String)
  DepthLimit(Int32)
  InvalidTabIndex(Int32)
  Sizing(String)
}

///|
fn record_workspace_id(
  id : String,
  seen : Map[String, Unit],
) -> Result[Unit, WorkspaceError] {
  if id == "" {
    return Err(InvalidId(id))
  }
  if seen.contains(id) {
    return Err(DuplicateId(id))
  }
  seen[id] = ()
  Ok(())
}

///|
fn validate_workspace_node(
  node : Node,
  seen : Map[String, Unit],
  depth~ : Int32,
) -> Result[Unit, WorkspaceError] {
  if depth > PersistenceMaxNodeDepth {
    return Err(DepthLimit(PersistenceMaxNodeDepth))
  }
  match node {
    Group(id, tabs, active) => {
      if record_workspace_id(id, seen) is Err(e) {
        return Err(e)
      }
      let mut has_open = false
      let mut active_is_open = false
      for tab in tabs {
        if record_workspace_id(tab.id, seen) is Err(e) {
          return Err(e)
        }
        if validate_tab_minimum(tab.minimum) is Err(e) {
          return Err(e)
        }
        if !tab.closed {
          has_open = true
          if active is Some(active_id) && active_id == tab.id {
            active_is_open = true
          }
        }
      }
      match active {
        Some(_) => if !active_is_open { return Err(InvalidActive(id)) }
        None => if has_open { return Err(InvalidActive(id)) }
      }
      Ok(())
    }
    Split(id, _, ratio, first, second) => {
      if record_workspace_id(id, seen) is Err(e) {
        return Err(e)
      }
      if ratio < 0 || ratio > 10000 {
        return Err(Geometry(InvalidRatio(ratio)))
      }
      if validate_workspace_node(first, seen, depth=depth + 1) is Err(e) {
        return Err(e)
      }
      validate_workspace_node(second, seen, depth=depth + 1)
    }
  }
}

///|
fn copy_workspace_node(node : Node) -> Node {
  match node {
    Group(id, tabs, active) => Group(id, tabs.copy(), active)
    Split(id, axis, ratio, first, second) =>
      Split(
        id,
        axis,
        ratio,
        copy_workspace_node(first),
        copy_workspace_node(second),
      )
  }
}

///|
/// Build a validated workspace that owns its tab arrays.
pub fn Workspace::new(root : Node?) -> Result[Workspace, WorkspaceError] {
  match root {
    None => Ok(Workspace::{ root: None, })
    Some(node) =>
      match validate_workspace_node(node, {}, depth=1) {
        Ok(_) => Ok(Workspace::{ root: Some(copy_workspace_node(node)), })
        Err(e) => Err(e)
      }
  }
}

///|
pub fn Workspace::validate(self : Workspace) -> Result[Unit, WorkspaceError] {
  match self.root {
    Some(root) => validate_workspace_node(root, {}, depth=1)
    None => Ok(())
  }
}

///|
fn locate_workspace_node(node : Node, id : String) -> Node? {
  match node {
    Group(current, _, _) => if current == id { Some(node) } else { None }
    Split(current, _, _, first, second) => {
      if current == id {
        return Some(node)
      }
      match locate_workspace_node(first, id) {
        Some(found) => Some(found)
        None => locate_workspace_node(second, id)
      }
    }
  }
}

///|
/// Return a snapshot of the matching subtree, with no shared mutable arrays.
pub fn Workspace::find_node(self : Workspace, id : String) -> Node? {
  guard self.root is Some(root) else { return None }
  locate_workspace_node(root, id).map(copy_workspace_node)
}

///|
priv enum WorkspaceEdit {
  Unchanged
  Removed
  Replaced(Node)
}

///|
// If either side goes away, drop the split and promote its sibling.
fn edit_workspace_split(
  id : String,
  axis : Axis,
  bp : Int32,
  first : Node,
  second : Node,
  left : WorkspaceEdit,
  right : WorkspaceEdit,
) -> WorkspaceEdit {
  match (left, right) {
    (Unchanged, Unchanged) => Unchanged
    (Removed, Removed) => Removed
    (Removed, Unchanged) => Replaced(second)
    (Unchanged, Removed) => Replaced(first)
    (Removed, Replaced(sibling)) | (Replaced(sibling), Removed) =>
      Replaced(sibling)
    (Replaced(a), Unchanged) => Replaced(Split(id, axis, bp, a, second))
    (Unchanged, Replaced(b)) => Replaced(Split(id, axis, bp, first, b))
    (Replaced(a), Replaced(b)) => Replaced(Split(id, axis, bp, a, b))
  }
}

///|
fn edit_workspace_node(
  root : Node,
  id : String,
  replacement : WorkspaceEdit,
) -> WorkspaceEdit {
  match root {
    Group(current, _, _) => if current == id { replacement } else { Unchanged }
    Split(current, axis, ratio, first, second) => {
      if current == id {
        return replacement
      }
      match edit_workspace_node(first, id, replacement) {
        Unchanged =>
          edit_workspace_split(
            current,
            axis,
            ratio,
            first,
            second,
            Unchanged,
            edit_workspace_node(second, id, replacement),
          )
        updated =>
          edit_workspace_split(
            current,
            axis,
            ratio,
            first,
            second,
            updated,
            Unchanged,
          )
      }
    }
  }
}

///|
// Rebuild only the path to the replacement, retaining all unaffected subtrees.
fn replace_node(root : Node, id : String, replacement : Node) -> Node {
  match edit_workspace_node(root, id, Replaced(replacement)) {
    Replaced(updated) => updated
    _ => root
  }
}

///|
fn validate_new_workspace_id(
  root : Node,
  id : String,
) -> Result[Unit, WorkspaceError] {
  if id == "" {
    return Err(InvalidId(id))
  }
  if locate_workspace_node(root, id) is Some(_) ||
    locate_workspace_tab(root, id) is Some(_) {
    return Err(DuplicateId(id))
  }
  Ok(())
}

///|
// Compare snapshots directly, without producing a JSON tree for either side.
pub fn Workspace::same_layout(self : Workspace, other : Workspace) -> Bool {
  fn same(a : Node, b : Node) -> Bool {
    match (a, b) {
      (Group(x, tabs, active), Group(y, items, current)) => {
        if x != y || active != current || tabs.length() != items.length() {
          return false
        }
        for i, tab in tabs {
          let item = items[i]
          if tab.id != item.id ||
            tab.closed != item.closed ||
            tab.minimum != item.minimum {
            return false
          }
        }
        true
      }
      (Split(x, axis, r, l, h), Split(y, direction, bp, u, v)) =>
        x == y &&
        (axis is Horizontal) == (direction is Horizontal) &&
        r == bp &&
        same(l, u) &&
        same(h, v)
      _ => false
    }
  }
  match (self.root, other.root) {
    (None, None) => true
    (Some(a), Some(b)) => same(a, b)
    _ => false
  }
}
