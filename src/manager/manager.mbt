///|
pub(all) enum Change {
  Committed
  Undone
  Redone
}

///|
pub struct Manager {
  priv mut current : @dock.Workspace
  priv past : Array[@dock.Workspace]
  priv future : Array[@dock.Workspace]
  priv limit : Int32
  priv listeners : Map[Int32, (Change, @dock.Workspace) -> Unit]
  priv mut serial : Int32
  priv mut notifying : Bool
}

///|
pub fn Manager::new(initial : @dock.Workspace, limit~ : Int32 = 50) -> Manager {
  {
    current: initial,
    past: [],
    future: [],
    limit: limit.max(0),
    listeners: {},
    serial: 0,
    notifying: false,
  }
}

///|
pub fn Manager::snapshot(self : Manager) -> @dock.Workspace {
  self.current
}

///|
/// Query the current workspace's open tabs in source group order.
pub fn Manager::open_tab_ids(
  self : Manager,
  group_id : String,
) -> Result[Array[String], @dock.WorkspaceError] {
  self.current.open_tab_ids(group_id)
}

///|
pub fn Manager::subscribe(
  self : Manager,
  callback : (Change, @dock.Workspace) -> Unit,
) -> () -> Unit {
  self.serial += 1
  let key = self.serial
  self.listeners[key] = callback
  fn() { self.listeners.remove(key) }
}

///|
fn Manager::publish(
  self : Manager,
  next : @dock.Workspace,
  change : Change,
) -> Bool {
  self.current = next
  self.notifying = true
  for callback in self.listeners.values().to_array() {
    callback(change, next)
  }
  self.notifying = false
  true
}

///|
/// One immutable candidate, one undo entry and one notification per batch.
pub fn Manager::batch(
  self : Manager,
  commands : Array[Command],
) -> Result[Bool, @dock.WorkspaceError] {
  if self.notifying || commands.is_empty() {
    return Ok(false)
  }
  let mut next = self.current
  for command in commands {
    match apply_command(next, command) {
      Ok(value) => next = value
      Err(error) => return Err(error)
    }
  }
  if next.same_layout(self.current) {
    return Ok(false)
  }
  if self.limit > 0 {
    if self.past.length() == self.limit {
      ignore(self.past.remove(0))
    }
    self.past.push(self.current)
  }
  self.future.clear()
  Ok(self.publish(next, Committed))
}

///|
pub fn Manager::execute(
  self : Manager,
  command : Command,
) -> Result[Bool, @dock.WorkspaceError] {
  self.batch([command])
}

///|
pub fn Manager::undo(self : Manager) -> Bool {
  guard !self.notifying && self.past.pop() is Some(next) else { return false }
  self.future.push(self.current)
  self.publish(next, Undone)
}

///|
pub fn Manager::redo(self : Manager) -> Bool {
  guard !self.notifying && self.future.pop() is Some(next) else { return false }
  self.past.push(self.current)
  self.publish(next, Redone)
}
