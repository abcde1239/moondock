///|
// Both projections must succeed before either host can publish a change.
fn DispatchRequest::transfer(self : DispatchRequest) -> Json raise {
  let id : String = read(self.action, "id")
  let group : String = read(self.action, "target")
  let target = decode_fields(
    object_fields(field(self.action, "destination"), "destination"),
  )
  self.require_move_allowed(id)
  self.check_direction(id, group, Center)
  require_unlocked(target.locked, group)
  target.check_drop(FromTab(id), group, Center)
  let (a, b) = check(
    self.workspace.transfer_tab(
      target.workspace,
      id,
      group,
      read(self.action, "index"),
    ),
  )
  let left = self.viewport.project(a)
  let right = target.viewport.project(b)
  ignore(require_visible_group(right.1, group))
  Json::object({
    "source": response(a, left),
    "destination": response(b, right),
  })
}

///|
// Window rectangles belong to the host. Only edit the backing tree here;
// the host passes the proposed overlay IDs as part of the manual projection.
fn DispatchRequest::float_edit(
  self : DispatchRequest,
) -> @dock.Workspace raise DispatchError {
  let { action, workspace, locked, .. } = self
  let id : String = read(action, "id")
  let target : String = read(action, "target")
  let kind : String = read(action, "sourceKind")
  let source : @dock.DockSource = match kind {
    "tab" => {
      self.require_move_allowed(id)
      FromTab(id)
    }
    "group" => {
      require_unlocked(locked, id)
      self.require_group_movable(id)
      FromGroup(id)
    }
    _ => raise DispatchError("Invalid floating source")
  }
  require_unlocked(locked, target)
  let placement : String = read(action, "placement")
  if placement == "detach" && source is FromGroup(group) {
    guard group == target &&
      workspace.find_node(group) is Some(Group(_, _, Some(_))) else {
      raise DispatchError("Invalid floating group")
    }
    return workspace
  }
  if placement == "insert" {
    self.check_drop(source, target, Center)
    return check(
      workspace.dock_to(source, InsertAt(target, read(action, "index"))),
    )
  }
  if placement != "detach" && placement != "floatEdge" {
    raise DispatchError("Invalid floating placement")
  }
  let zone = read_edge(action)
  self.check_drop(source, target, zone)
  let group_id = match source {
    FromTab(tab) => {
      self.require_split_allowed(Some(tab), target)
      Some(read(action, "groupId"))
    }
    FromGroup(_) => {
      self.require_split_allowed(None, target)
      None
    }
  }
  check(
    workspace.dock_to(
      source,
      NodeEdge(target, zone, fresh_id(workspace, "dock-split"), 5000),
      group_id?,
    ),
  )
}
