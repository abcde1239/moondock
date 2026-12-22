///|
pub(all) enum Command {
  Add(String, String, @dock.Size)
  Activate(String)
  Close(String)
  Reopen(String)
  Remove(String)
  Move(String, String, Int32)
  Split(String, String, @dock.DockZone, String, String, Int32)
  Resize(String, Int32)
  Equalize
  Replace(@dock.Workspace)
}

///|
fn apply_command(
  w : @dock.Workspace,
  command : Command,
) -> Result[@dock.Workspace, @dock.WorkspaceError] {
  match command {
    Add(group, id, size) => w.add_tab(group, id, size)
    Activate(id) => w.activate(id)
    Close(id) => w.close(id)
    Reopen(id) => w.reopen(id)
    Remove(id) => w.remove_tab(id)
    Move(id, group, index) => w.move_tab(id, group, index)
    Split(id, target, zone, split, group, ratio) =>
      w.split_tab(id, target, zone, split, group, ratio)
    Resize(id, ratio) => w.resize_ratio(id, ratio)
    Equalize => w.equalize()
    Replace(next) => Ok(next)
  }
}
