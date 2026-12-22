///|
fn DispatchRequest::check_divider(
  self : DispatchRequest,
  id : String,
) -> Unit raise DispatchError {
  if self.divider_locks.contains(id) {
    raise DispatchError("Locked divider: \{id}.")
  }
  require_split_unlocked(self.locked, self.workspace, id)
}

///|
fn DispatchRequest::check_equalize(
  self : DispatchRequest,
  node : @dock.Node,
) -> Unit raise DispatchError {
  match node {
    Group(id, _, _) => require_unlocked(self.locked, id)
    Split(id, _, _, a, b) => {
      if self.divider_locks.contains(id) {
        raise DispatchError("Locked divider: \{id}.")
      }
      self.check_equalize(a)
      self.check_equalize(b)
    }
  }
}

///|
// A source restricts its own directions and merge destinations. Every target
// slot (even a closed one) can veto incoming tabs, but not a local reorder.
fn DispatchRequest::check_drop(
  self : DispatchRequest,
  source : @dock.DockSource,
  target : String,
  zone : @dock.DockZone,
) -> Unit raise DispatchError {
  if self.permissions.is_empty() {
    return
  }
  let center = zone is Center
  match source {
    FromTab(id) => {
      if center && tab_group(self.workspace, self.root_id, id) == Some(target) {
        return
      }
      self.check_direction(id, target, zone)
    }
    FromGroup(id) => {
      if center && id == target {
        return
      }
      if self.workspace.find_node(id) is Some(Group(_, tabs, _)) {
        for tab in tabs {
          self.check_direction(tab.id, target, zone)
        }
      }
    }
  }
  if center && self.workspace.find_node(target) is Some(Group(_, tabs, _)) {
    for tab in tabs {
      if self.permissions.get(tab.id) is Some(p) && !p.accepts_drop {
        raise DispatchError(
          "Group \{target} rejects incoming tabs (\{tab.id}).",
        )
      }
    }
  }
}

///|
fn DispatchRequest::check_direction(
  self : DispatchRequest,
  id : String,
  target : String,
  zone : @dock.DockZone,
) -> Unit raise DispatchError {
  guard self.permissions.get(id) is Some(p) else { return }
  let name = zone_name(zone)
  if !p.zones.contains(name) {
    raise DispatchError("Tab \{id} cannot dock \{name}.")
  }
  if zone is Center && p.blocked_targets.contains(target) {
    raise DispatchError("Tab \{id} cannot merge into \{target}.")
  }
}
