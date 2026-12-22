///|
fn[T] checked(step : String, result : Result[T, @dock.WorkspaceError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort("\{step}: \{@debug.to_string(error)}")
  }
}

///|
fn group(id : String, tab : String, width : Int32) -> @dock.Node {
  Group(
    id,
    [{ id: tab, minimum: { width, height: 240, }, closed: false, }],
    Some(tab),
  )
}

///|
fn initial() -> @dock.Workspace {
  let root : @dock.Node = Split(
    "columns",
    Horizontal,
    2000,
    group("sidebar", "Explorer", 180),
    group("editor", "Editor", 400),
  )
  checked("create", @dock.Workspace::new(Some(root)))
}

///|
// Pass successful fold history forward, never replace the source with view.visible.
fn adapt(
  workspace : @dock.Workspace,
  width : Int32,
  previous : Array[String],
) -> @dock.Adapted {
  checked(
    "adapt",
    workspace.adapt(
      { width, height: 800, },
      divider=4,
      priorities={ "sidebar": 1 },
      previous~,
      margin=16,
    ),
  )
}

///|
fn preview(workspace : @dock.Workspace) -> @dock.DockPlan {
  let request : @dock.DockRequest = {
    tab_id: "Explorer",
    target_group: "editor",
    zone: Right,
    new_ids: Some(("right-split", "right-sidebar")),
  }
  checked(
    "preview",
    workspace.preview_dock(request, { width: 1200, height: 800, }, divider=4),
  )
}

///|
fn main {
  let workspace = initial()
  let mut previous = []
  for width in [1200, 550, 584, 600, 1200] {
    let view = adapt(workspace, width, previous)
    let editor = view.rects["Editor"]
    println(
      "viewport=\{width} hidden=\{@debug.to_string(view.hidden)} Editor=\{editor.width}",
    )
    previous = view.hidden
  }
  let plan = preview(workspace)
  // Draw plan.rect() during a drag. Commit only on drop; discard to cancel.
  let next = plan.commit()
  let view = checked(
    "solve",
    next.solve({ width: 1200, height: 800, }, divider=4),
  )
  let explorer = view["Explorer"]
  println("preview.x=\{plan.rect().x} committed.x=\{explorer.x}")
}

///|
test "fold history, preview and commit from another module" {
  let workspace = initial()
  let narrow = adapt(workspace, 550, [])
  assert_eq(narrow.hidden, ["sidebar"])
  assert_eq(adapt(workspace, 584, narrow.hidden).hidden, ["sidebar"])
  assert_eq(adapt(workspace, 600, narrow.hidden).rects["Explorer"].width, 180)
  let plan = preview(workspace)
  assert_eq(adapt(plan.commit(), 1200, []).rects["Explorer"], plan.rect())
  assert_eq(adapt(workspace, 1200, []).rects["Explorer"].x, 0)
}
