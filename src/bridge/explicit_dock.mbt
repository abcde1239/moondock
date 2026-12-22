///|
// Edge operations change the containing subtree, including folded descendants.
fn DispatchRequest::check_edge_groups(
  self : DispatchRequest,
  node : @dock.Node,
) -> Unit raise DispatchError {
  match node {
    Group(id, tabs, _) => {
      require_unlocked(self.locked, id)
      for tab in tabs {
        require_splittable(self.permissions, tab.id)
      }
    }
    Split(_, _, _, a, b) => {
      self.check_edge_groups(a)
      self.check_edge_groups(b)
    }
  }
}

///|
fn DispatchRequest::explicit_dock(
  self : DispatchRequest,
  preview : Bool,
) -> Json raise {
  let { workspace, viewport, root_id, action, locked, .. } = self
  let view = viewport.project(workspace)
  let (_, snapshot) = view
  let kind : String = read(action, "sourceKind")
  let id : String = read(action, "id")
  let (source, origin) : (@dock.DockSource, String) = match kind {
    "group" => {
      require_unlocked(locked, id)
      self.require_group_movable(id)
      (FromGroup(id), id)
    }
    "tab" => {
      self.require_move_allowed(id)
      guard tab_group(workspace, root_id, id) is Some(group) else {
        raise DispatchError("UnknownTab: \{id}")
      }
      (FromTab(id), group)
    }
    _ => raise DispatchError("Expected sourceKind tab or group.")
  }
  ignore(require_visible_group(snapshot, origin))
  let placement : String = read(action, "placement")
  let (target, destination, zone, new_group, edge) : (
    @dock.DockTarget,
    String,
    @dock.DockZone,
    String?,
    (String, @dock.Node)?,
  ) = match placement {
    "insert" => {
      let group : String = read(action, "target")
      require_unlocked(locked, group)
      ignore(require_visible_group(snapshot, group))
      (InsertAt(group, read(action, "index")), group, Center, None, None)
    }
    "root" | "node" => {
      let anchor : String = if placement == "root" {
        guard root_id is Some(root) else { raise DispatchError("InvalidDock") }
        root
      } else {
        read(action, "target")
      }
      guard workspace.find_node(anchor) is Some(node) else {
        raise DispatchError("UnknownNode: \{anchor}")
      }
      self.check_edge_groups(node)
      let zone = read_edge(action)
      let split = fresh_id(workspace, "dock-split")
      let ratio : Int32 = read(action, "ratio")
      let target : @dock.DockTarget = if placement == "root" {
        RootEdge(zone, split, ratio)
      } else {
        NodeEdge(anchor, zone, split, ratio)
      }
      let dest = match source {
        FromGroup(_) => origin
        FromTab(_) => {
          require_splittable(self.permissions, id)
          fresh_id(workspace, "dock-group")
        }
      }
      (
        target,
        dest,
        zone,
        if kind == "tab" {
          Some(dest)
        } else {
          None
        },
        Some((anchor, node)),
      )
    }
    _ => raise DispatchError("Expected placement root, node or insert.")
  }
  let candidate = check(workspace.dock_to(source, target, group_id?=new_group))
  let next = viewport.project(candidate)
  let (_, after) = next
  let rect = require_visible_group(after, destination)
  if edge is Some((anchor, node)) {
    guard find_group(node, fn(group, _) {
        group != destination &&
        snapshot.groups.get(group) is Some(a) &&
        a.width > 0 &&
        a.height > 0 &&
        after.groups.get(group) is Some(b) &&
        b.width > 0 &&
        b.height > 0
      })
      is Some(_) else {
      raise DispatchError("HiddenGroup: \{anchor}")
    }
  }
  if preview {
    response(workspace, view, preview=(rect, zone))
  } else {
    response(candidate, next)
  }
}
