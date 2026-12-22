///|
fn action_tab(
  id : String,
  width : Int32,
  closed~ : Bool = false,
) -> @moondock.Tab {
  { id, minimum: { width, height: 10, }, closed, }
}

///|
fn[T] action_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  match result {
    Ok(value) => value
    Err(_) => fail("expected workspace operation to succeed")
  }
}

///|
fn action_tab_data(tab : @moondock.Tab) -> (String, @moondock.Size, Bool) {
  (tab.id, tab.minimum, tab.closed)
}

///|
fn action_group(
  workspace : @moondock.Workspace,
  id : String,
) -> (Array[(String, @moondock.Size, Bool)], String?) raise {
  guard workspace.find_node(id) is Some(Group(_, tabs, active)) else {
    fail("missing group \{id}")
  }
  (tabs.map(action_tab_data), active)
}

///|
test "reorder moves only open tabs to the final zero-based position" {
  let first = action_tab("a", 10)
  let middle = action_tab("b", 20)
  let last = action_tab("c", 30)
  let leading = action_tab("leading", 40, closed=true)
  let gap = action_tab("gap", 50, closed=true)
  let trailing = action_tab("trailing", 60, closed=true)
  let original = [leading, first, gap, middle, last, trailing]
  let workspace = action_ok(
    @moondock.Workspace::new(Some(Group("tabs", original, Some("a")))),
  )
  let initial = workspace.save_json()
  let forward = action_ok(workspace.reorder_tab("a", 2))
  assert_eq(
    action_group(forward, "tabs"),
    (
      [leading, middle, gap, last, first, trailing].map(action_tab_data),
      Some("a"),
    ),
  )
  let backward = action_ok(forward.reorder_tab("c", 0))
  assert_eq(
    action_group(backward, "tabs"),
    (
      [leading, last, gap, middle, first, trailing].map(action_tab_data),
      Some("a"),
    ),
  )
  assert_eq(
    action_ok(backward.reorder_tab("b", 1)).save_json(),
    backward.save_json(),
  )
  let reopened = action_ok(backward.reopen("gap"))
  let (tabs, _) = action_group(reopened, "tabs")
  assert_eq(tabs.map(tab => tab.0), [
    "leading", "c", "gap", "b", "a", "trailing",
  ])
  assert_eq(tabs[2], ("gap", gap.minimum, false))
  assert_eq(backward.validate(), Ok(()))
  assert_eq(workspace.save_json(), initial)
}

///|
test "reorder rejects missing and closed tabs and invalid open indexes" {
  let workspace = action_ok(
    @moondock.Workspace::new(
      Some(
        Group(
          "group",
          [action_tab("open", 30), action_tab("closed", 10, closed=true)],
          Some("open"),
        ),
      ),
    ),
  )
  let initial = workspace.save_json()
  assert_true(workspace.reorder_tab("missing", 0) is Err(UnknownTab("missing")))
  assert_true(workspace.reorder_tab("closed", 0) is Err(ClosedTab("closed")))
  assert_true(workspace.reorder_tab("open", -1) is Err(InvalidTabIndex(-1)))
  assert_true(workspace.reorder_tab("open", 1) is Err(InvalidTabIndex(1)))
  assert_eq(action_ok(workspace.reorder_tab("open", 0)).save_json(), initial)
  assert_eq(workspace.save_json(), initial)
}

///|
fn swap_fixture() -> @moondock.Workspace raise {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    4000,
    Group(
      "left",
      [action_tab("a", 25), action_tab("closed", 55, closed=true)],
      Some("a"),
    ),
    Split(
      "side",
      Vertical,
      6500,
      Group("hidden", [action_tab("x", 10, closed=true)], None),
      Group("right", [action_tab("b", 35), action_tab("c", 45)], Some("c")),
    ),
  )
  action_ok(@moondock.Workspace::new(Some(root)))
}

///|
test "swap exchanges complete group leaves across branches without changing splits" {
  let workspace = swap_fixture()
  let initial = workspace.save_json()
  let swapped = action_ok(workspace.swap_groups("left", "right"))
  assert_true(
    swapped.find_node("root")
    is Some(
      Split(
        "root",
        Horizontal,
        4000,
        Group("right", _, _),
        Split(
          "side",
          Vertical,
          6500,
          Group("hidden", _, _),
          Group("left", _, _),
        ),
      ),
    ),
  )
  for id in ["left", "right", "hidden"] {
    assert_eq(action_group(swapped, id), action_group(workspace, id))
  }
  assert_eq(swapped.validate(), Ok(()))
  assert_eq(
    action_ok(swapped.swap_groups("right", "left")).save_json(),
    initial,
  )
  assert_eq(workspace.save_json(), initial)
}

///|
test "swap validates both group IDs and treats an open group swapped with itself as a no-op" {
  let workspace = swap_fixture()
  let initial = workspace.save_json()
  assert_true(
    workspace.swap_groups("missing", "right") is Err(UnknownNode("missing")),
  )
  assert_true(workspace.swap_groups("left", "side") is Err(NotGroup("side")))
  assert_true(
    workspace.swap_groups("left", "hidden") is Err(HiddenGroup("hidden")),
  )
  assert_true(
    workspace.swap_groups("hidden", "hidden") is Err(HiddenGroup("hidden")),
  )
  assert_eq(
    action_ok(workspace.swap_groups("left", "left")).save_json(),
    initial,
  )
  let empty = action_ok(@moondock.Workspace::new(None))
  assert_true(empty.swap_groups("left", "right") is Err(UnknownNode("left")))
  assert_eq(workspace.save_json(), initial)
}
