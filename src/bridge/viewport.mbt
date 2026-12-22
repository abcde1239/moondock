///|
const ViewportMargin : Int32 = 16

///|
priv struct Viewport {
  size : @dock.Size
  divider : Int32
  priorities : Map[String, Int32]
  previous : Array[String]
  manual : Array[String]
  sizing : Map[String, @dock.GroupSizing]
}

///|
fn Viewport::project(
  self : Viewport,
  workspace : @dock.Workspace,
) -> (@dock.Adapted, @dock.LayoutSnapshot) raise DispatchError {
  let adapted = check(
    workspace.adapt(
      self.size,
      divider=self.divider,
      priorities=self.priorities,
      previous=self.previous,
      margin=ViewportMargin,
      manual=self.manual,
      rules=self.sizing,
    ),
  )
  self.view(adapted)
}

///|
fn Viewport::view(
  self : Viewport,
  adapted : @dock.Adapted,
) -> (@dock.Adapted, @dock.LayoutSnapshot) raise DispatchError {
  let snapshot = match
    adapted.visible.sized_snapshot(
      self.size,
      divider=self.divider,
      rules=self.sizing,
    ) {
    Ok(snapshot) => snapshot
    Err(message) => raise DispatchError(message)
  }
  (adapted, snapshot)
}
