///|
fn read_edge(action : Map[String, Json]) -> @dock.DockZone raise DispatchError {
  let zone : String = read(action, "zone")
  match zone {
    "left" => Left
    "right" => Right
    "top" => Top
    "bottom" => Bottom
    _ =>
      raise DispatchError("Invalid zone: expected left, right, top, or bottom.")
  }
}

///|
fn read_minimum(action : Map[String, Json]) -> @dock.Size raise DispatchError {
  { width: read(action, "width"), height: read(action, "height"), }
}

///|
// Explicit commands edit the saved tree, independent of the current projection.
fn DispatchRequest::edit(
  self : DispatchRequest,
  kind : String,
) -> @dock.Workspace raise DispatchError {
  let { workspace, root_id, locked, action, .. } = self
  match kind {
    "activate" => check(workspace.activate(read(action, "id")))
    "add" => {
      let group : String = read(action, "group")
      let id : String = read(action, "id")
      // A lock protects an existing group, not a root that has yet to be added.
      if locked.contains(group) &&
        workspace.find_node(group) is Some(Group(_, _, _)) {
        require_unlocked(locked, group)
      }
      check(workspace.add_tab(group, id, read_minimum(action)))
    }
    "remove" | "close" => {
      let id : String = read(action, "id")
      self.require_close_allowed(id)
      if kind == "remove" {
        check(workspace.remove_tab(id))
      } else {
        check(workspace.close(id))
      }
    }
    "closeMany" | "closeOthers" | "closeRight" => {
      let ids : Array[String] = if kind == "closeMany" {
        read(action, "ids")
      } else {
        let scope : @dock.TabCloseScope = if kind == "closeOthers" {
          Others
        } else {
          ToRight
        }
        check(workspace.tab_close_targets(read(action, "id"), scope))
      }
      for id in ids {
        self.require_close_allowed(id)
      }
      check(workspace.close_tabs(ids))
    }
    "reopen" => check(workspace.reopen(read(action, "id")))
    "reorder" => {
      let id : String = read(action, "id")
      self.require_move_allowed(id)
      check(workspace.reorder_tab(id, read(action, "index")))
    }
    "move" => {
      let id : String = read(action, "id")
      let target : String = read(action, "target")
      self.require_move_allowed(id)
      require_unlocked(locked, target)
      self.check_drop(FromTab(id), target, Center)
      check(workspace.move_tab(id, target, read(action, "index")))
    }
    "splitTab" => {
      let id : String = read(action, "id")
      let target : String = read(action, "target")
      self.require_move_allowed(id)
      require_unlocked(locked, target)
      self.require_split_allowed(Some(id), target)
      let zone = read_edge(action)
      self.check_drop(FromTab(id), target, zone)
      check(
        workspace.split_tab(
          id,
          target,
          zone,
          read(action, "splitId"),
          read(action, "groupId"),
          read(action, "ratio"),
        ),
      )
    }
    "splitGroup" => {
      let target : String = read(action, "target")
      require_unlocked(locked, target)
      self.require_split_allowed(None, target)
      check(
        workspace.split_group(
          target,
          read_edge(action),
          read(action, "splitId"),
          read(action, "groupId"),
          read(action, "id"),
          read_minimum(action),
          read(action, "ratio"),
        ),
      )
    }
    "merge" => {
      let source : String = read(action, "source")
      let target : String = read(action, "target")
      require_unlocked(locked, source)
      require_unlocked(locked, target)
      self.require_group_movable(source)
      self.check_drop(FromGroup(source), target, Center)
      check(workspace.merge_groups(source, target))
    }
    "swap" => {
      let first : String = read(action, "first")
      let second : String = read(action, "second")
      require_unlocked(locked, first)
      require_unlocked(locked, second)
      self.require_group_movable(first)
      self.require_group_movable(second)
      check(workspace.swap_groups(first, second))
    }
    "minimum" => {
      let id : String = read(action, "id")
      require_tab_unlocked(locked, workspace, id)
      check(workspace.set_minimum(id, read_minimum(action)))
    }
    "ratio" => {
      let id : String = read(action, "id")
      self.check_divider(id)
      check(workspace.resize_ratio(id, read(action, "ratio")))
    }
    "equalizeSubtree" => {
      let id : String = read(action, "id")
      if workspace.find_node(id) is Some(node) {
        self.check_equalize(node)
      }
      check(workspace.equalize_subtree(id))
    }
    "equalize" => {
      if root_id is Some(id) && workspace.find_node(id) is Some(node) {
        self.check_equalize(node)
      }
      check(workspace.equalize())
    }
    _ => raise DispatchError("Unknown action: \{kind}.")
  }
}
