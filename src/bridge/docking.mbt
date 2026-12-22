///|
fn fresh_id(workspace : @dock.Workspace, prefix : String) -> String {
  for serial = 1 {
    let id = "\{prefix}-\{serial}"
    if workspace.find_node(id) is None && workspace.find_tab(id) is None {
      break id
    }
    continue serial + 1
  }
}

///|
fn require_visible_group(
  snapshot : @dock.LayoutSnapshot,
  group : String,
) -> @dock.Rect raise DispatchError {
  guard snapshot.groups.get(group) is Some(rect) &&
    rect.width > 0 &&
    rect.height > 0 else {
    let error : @dock.WorkspaceError = HiddenGroup(group)
    raise DispatchError(@debug.to_string(error))
  }
  rect
}

///|
fn DispatchRequest::plan_dock(
  self : DispatchRequest,
  snapshot : @dock.LayoutSnapshot,
) -> (
  @dock.DockPlan,
  (@dock.Adapted, @dock.LayoutSnapshot),
  @dock.Rect,
  @dock.DockZone,
) raise DispatchError {
  let { workspace, viewport, action, root_id, locked, .. } = self
  let id : String = read(action, "id")
  let x : Int32 = read(action, "x")
  let y : Int32 = read(action, "y")
  guard snapshot.hit(x, y) is Some(Target(group, zone)) else {
    raise DispatchError(
      "Drop onto a visible tab group, not a divider or outside the workspace.",
    )
  }
  let source_group = tab_group(workspace, root_id, id)
  self.require_move_allowed(id)
  require_unlocked(locked, group)
  self.check_drop(FromTab(id), group, zone)
  let new_ids = match zone {
    Center => None
    _ => {
      self.require_split_allowed(Some(id), group)
      Some(
        (fresh_id(workspace, "dock-split"), fresh_id(workspace, "dock-group")),
      )
    }
  }
  let request : @dock.DockRequest = {
    tab_id: id,
    target_group: group,
    zone,
    new_ids,
  }
  let (plan, adapted) = check(
    workspace.preview_adaptive_dock(
      request,
      viewport.size,
      divider=viewport.divider,
      priorities=viewport.priorities,
      previous=viewport.previous,
      margin=ViewportMargin,
      manual=viewport.manual,
      rules=viewport.sizing,
    ),
  )
  if source_group is Some(source) {
    ignore(require_visible_group(snapshot, source))
  }
  let candidate_view = viewport.view(adapted)
  let (_, candidate_snapshot) = candidate_view
  ignore(require_visible_group(candidate_snapshot, group))
  let destination = match new_ids {
    Some((_, id)) => id
    None => group
  }
  let rect = require_visible_group(candidate_snapshot, destination)
  (plan, candidate_view, rect, zone)
}
