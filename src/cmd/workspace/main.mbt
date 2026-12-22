///|
fn tab(id : String, width : Int32, height : Int32) -> @dock.Tab {
  { id, minimum: { width, height, }, closed: false, }
}

///|
fn[T] require_ok(step : String, result : Result[T, @dock.WorkspaceError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort("\{step}: \{@debug.to_string(error)}")
  }
}

///|
fn print_layout(
  step : String,
  workspace : @dock.Workspace,
  viewport : @dock.Size,
  divider : Int32,
) -> Unit {
  let panels = require_ok(step, workspace.solve(viewport, divider~))
  println(step)
  for id in ["Explorer", "Editor", "Preview"] {
    if panels.get(id) is Some(rect) {
      println("  \{id}: (\{rect.x}, \{rect.y}) \{rect.width}x\{rect.height}")
    }
  }
}

///|
fn main {
  let viewport : @dock.Size = { width: 1004, height: 600, }
  let divider = 4
  let split_id = "workspace-split"
  let root : @dock.Node = Split(
    split_id,
    Horizontal,
    2000,
    Group("left", [tab("Explorer", 180, 200)], Some("Explorer")),
    Group(
      "right",
      [tab("Editor", 400, 240), tab("Preview", 320, 180)],
      Some("Editor"),
    ),
  )
  println("Viewport \{viewport.width}x\{viewport.height}, divider=\{divider}")
  let initial = require_ok("Create workspace", @dock.Workspace::new(Some(root)))
  print_layout("Initial split (20%)", initial, viewport, divider)
  let resized = require_ok(
    "Resize Explorer to 300px",
    initial.resize_pixels(split_id, 300, viewport, divider~),
  )
  print_layout("Resize Explorer to 300px", resized, viewport, divider)
  let preview = require_ok("Activate Preview", resized.activate("Preview"))
  print_layout("Activate Preview", preview, viewport, divider)
  let closed_editor = require_ok("Close Editor", preview.close("Editor"))
  let closed_right = require_ok("Close Preview", closed_editor.close("Preview"))
  print_layout("Close both right tabs", closed_right, viewport, divider)
  let reopened = require_ok("Reopen Editor", closed_right.reopen("Editor"))
  print_layout("Reopen Editor", reopened, viewport, divider)
}
