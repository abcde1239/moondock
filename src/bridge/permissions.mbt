///|
priv struct TabPermissions {
  closable : Bool
  movable : Bool
  splittable : Bool
  pinned : Bool
  group_movable : Bool
  accepts_drop : Bool
  zones : Array[String]
  blocked_targets : Array[String]
}

///|
fn permission_flag(
  fields : Map[String, Json],
  id : String,
  key : String,
  fallback : Bool,
) -> Bool raise DispatchError {
  match fields.get(key) {
    None => fallback
    Some(True) => true
    Some(False) => false
    _ =>
      raise DispatchError(
        "Invalid permissions.\{id}.\{key}: expected a boolean.",
      )
  }
}

///|
fn read_permissions(
  fields : Map[String, Json],
) -> Map[String, TabPermissions] raise DispatchError {
  let permissions : Map[String, TabPermissions] = Map([])
  if fields.get("permissions") is Some(value) {
    for id, entry in object_fields(value, "permissions") {
      let entry = object_fields(entry, "permissions.\{id}")
      let all = ["left", "right", "top", "bottom", "center"]
      let zones : Array[String] = if entry.contains("zones") {
        read(entry, "zones")
      } else {
        all
      }
      if zones.any(z => !all.contains(z)) {
        raise DispatchError("Invalid permissions.zones")
      }
      let blocked_targets : Array[String] = if entry.contains("blockedTargets") {
        read(entry, "blockedTargets")
      } else {
        []
      }
      if blocked_targets.contains("") {
        raise DispatchError("Invalid permissions.blockedTargets")
      }
      permissions[id] = {
        zones,
        blocked_targets,
        group_movable: permission_flag(entry, id, "groupMovable", true),
        accepts_drop: permission_flag(entry, id, "acceptsDrop", true),
        closable: permission_flag(entry, id, "closable", true),
        movable: permission_flag(entry, id, "movable", true),
        splittable: permission_flag(entry, id, "splittable", true),
        pinned: permission_flag(entry, id, "pinned", false),
      }
    }
  }
  permissions
}

///|
fn DispatchRequest::require_close_allowed(
  self : DispatchRequest,
  id : String,
) -> Unit raise DispatchError {
  require_tab_unlocked(self.locked, self.workspace, self.root_id, id)
  if self.permissions.get(id) is Some(rule) &&
    self.workspace.find_tab(id) is Some(_) {
    if rule.pinned {
      raise DispatchError("Pinned tab: \{id}.")
    }
    if !rule.closable {
      raise DispatchError("Tab \{id} is not closable.")
    }
  }
}

///|
fn require_movable(
  permissions : Map[String, TabPermissions],
  id : String,
) -> Unit raise DispatchError {
  if permissions.get(id) is Some(rule) && !rule.movable {
    raise DispatchError("Tab \{id} is not movable.")
  }
}

///|
fn require_splittable(
  permissions : Map[String, TabPermissions],
  id : String,
) -> Unit raise DispatchError {
  if permissions.get(id) is Some(rule) && !rule.splittable {
    raise DispatchError("Tab \{id} is not splittable.")
  }
}

///|
fn DispatchRequest::require_move_allowed(
  self : DispatchRequest,
  id : String,
) -> Unit raise DispatchError {
  require_tab_unlocked(self.locked, self.workspace, self.root_id, id)
  if self.permissions.contains(id) && self.workspace.find_tab(id) is Some(_) {
    require_movable(self.permissions, id)
  }
}

///|
fn DispatchRequest::require_group_movable(
  self : DispatchRequest,
  group : String,
) -> Unit raise DispatchError {
  if !self.permissions.is_empty() &&
    self.workspace.find_node(group) is Some(Group(_, tabs, _)) {
    for tab in tabs {
      require_movable(self.permissions, tab.id)
      if self.permissions.get(tab.id) is Some(p) && !p.group_movable {
        raise DispatchError("Group movement disabled by \{tab.id}.")
      }
    }
  }
}

///|
fn DispatchRequest::require_split_allowed(
  self : DispatchRequest,
  tab : String?,
  target : String,
) -> Unit raise DispatchError {
  if tab is Some(id) &&
    self.permissions.contains(id) &&
    self.workspace.find_tab(id) is Some(_) {
    require_splittable(self.permissions, id)
  }
  // Splitting changes the original target group as a whole, even for closed tabs.
  if !self.permissions.is_empty() &&
    self.workspace.find_node(target) is Some(Group(_, tabs, _)) {
    for tab in tabs {
      require_splittable(self.permissions, tab.id)
    }
  }
}
