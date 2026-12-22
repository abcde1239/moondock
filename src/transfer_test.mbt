///|
fn transfer_fixture() -> @moondock.Workspace raise {
  let tree : @moondock.Node = Split(
    "root",
    Horizontal,
    3300,
    Group(
      "source",
      [
        ws_tab("moving", false),
        ws_tab("source-closed", true),
        ws_tab("staying", false),
      ],
      Some("moving"),
    ),
    Group(
      "target",
      [
        ws_tab("leading", true),
        ws_tab("first", false),
        ws_tab("gap", true),
        ws_tab("second", false),
        ws_tab("tail", true),
      ],
      Some("second"),
    ),
  )
  ws_ok(@moondock.Workspace::new(Some(tree)))
}

///|
test "move inserts by open index, keeps closed entries, and activates the moved tab" {
  let workspace = transfer_fixture()
  let before = workspace.save_json()
  let moved = ws_ok(workspace.move_tab("moving", "target", 1))
  assert_eq(lifecycle_tabs(moved, "target"), [
    ("leading", true),
    ("first", false),
    ("gap", true),
    ("moving", false),
    ("second", false),
    ("tail", true),
  ])
  assert_eq(ws_active(moved, "target"), Some("moving"))
  assert_eq(ws_active(moved, "source"), Some("staying"))
  assert_eq(lifecycle_tabs(moved, "source"), [
    ("source-closed", true),
    ("staying", false),
  ])
  let same = ws_ok(workspace.move_tab("first", "target", 1))
  assert_eq(lifecycle_tabs(same, "target"), [
    ("leading", true),
    ("second", false),
    ("gap", true),
    ("first", false),
    ("tail", true),
  ])
  assert_eq(ws_active(same, "target"), Some("first"))
  let activate_only = ws_ok(workspace.move_tab("first", "target", 0))
  assert_eq(ws_active(activate_only, "target"), Some("first"))
  assert_eq(
    lifecycle_tabs(activate_only, "target"),
    lifecycle_tabs(workspace, "target"),
  )
  let appended = ws_ok(workspace.move_tab("moving", "target", 2))
  assert_eq(lifecycle_tabs(appended, "target")[4:6].to_owned(), [
    ("tail", true),
    ("moving", false),
  ])
  assert_eq(workspace.save_json(), before)
  persistence_assert_round_trip(moved)
}

///|
test "move to an all-closed group can prune the source or retain its closed slots" {
  let node : @moondock.Node = Split(
    "root",
    Vertical,
    7400,
    ws_leaf("source", "moving"),
    Group("target", [ws_tab("closed", true)], None),
  )
  let workspace = ws_ok(@moondock.Workspace::new(Some(node)))
  assert_true(
    workspace.move_tab("moving", "target", 1) is Err(InvalidTabIndex(1)),
  )
  let moved = ws_ok(workspace.move_tab("moving", "target", 0))
  assert_true(moved.find_node("root") is None)
  assert_true(moved.find_node("source") is None)
  assert_eq(lifecycle_tabs(moved, "target"), [
    ("closed", true),
    ("moving", false),
  ])
  let with_closed = ws_ok(
    ws_ok(workspace.add_tab("source", "keep", { width: 0, height: 0, })).close(
      "keep",
    ),
  )
  let retained = ws_ok(with_closed.move_tab("moving", "target", 0))
  assert_eq(lifecycle_tabs(retained, "source"), [("keep", true)])
  assert_eq(ws_active(retained, "source"), None)
  persistence_assert_round_trip(retained)
}

///|
test "move rejects unopened sources, invalid indices, and non-group destinations" {
  let workspace = transfer_fixture()
  let before = workspace.save_json()
  assert_true(
    workspace.move_tab("source-closed", "target", 0)
    is Err(ClosedTab("source-closed")),
  )
  assert_true(
    workspace.move_tab("missing", "target", 0) is Err(UnknownTab("missing")),
  )
  assert_true(
    workspace.move_tab("moving", "missing", 0) is Err(UnknownNode("missing")),
  )
  assert_true(workspace.move_tab("moving", "root", 0) is Err(NotGroup("root")))
  assert_true(
    workspace.move_tab("moving", "target", -1) is Err(InvalidTabIndex(-1)),
  )
  assert_true(
    workspace.move_tab("moving", "target", 3) is Err(InvalidTabIndex(3)),
  )
  assert_true(
    workspace.move_tab("first", "target", 2) is Err(InvalidTabIndex(2)),
  )
  assert_eq(workspace.save_json(), before)
}

///|
test "merge appends source slots, prefers target active, and preserves closed tabs" {
  let workspace = transfer_fixture()
  let before = workspace.save_json()
  let merged = ws_ok(workspace.merge_groups("source", "target"))
  assert_true(merged.find_node("source") is None)
  assert_true(merged.find_node("root") is None)
  assert_eq(lifecycle_tabs(merged, "target"), [
    ("leading", true),
    ("first", false),
    ("gap", true),
    ("second", false),
    ("tail", true),
    ("moving", false),
    ("source-closed", true),
    ("staying", false),
  ])
  assert_eq(ws_active(merged, "target"), Some("second"))
  let closed_target = ws_ok(workspace.close_tabs(["first", "second"]))
  let inherited = ws_ok(closed_target.merge_groups("source", "target"))
  assert_eq(ws_active(inherited, "target"), Some("moving"))
  let both_closed = ws_ok(closed_target.close_tabs(["moving", "staying"]))
  let closed_merge = ws_ok(both_closed.merge_groups("source", "target"))
  assert_eq(ws_active(closed_merge, "target"), None)
  assert_eq(lifecycle_tabs(closed_merge, "target").length(), 8)
  assert_eq(
    ws_ok(workspace.merge_groups("source", "source")).save_json(),
    before,
  )
  assert_true(
    workspace.merge_groups("source", "missing") is Err(UnknownNode("missing")),
  )
  assert_true(workspace.merge_groups("root", "target") is Err(NotGroup("root")))
  assert_eq(workspace.save_json(), before)
  persistence_assert_round_trip(closed_merge)
}

///|
test "cross-workspace transfer preserves snapshots, minimums and closed slots" {
  let a = transfer_fixture()
  let b = ws_ok(@moondock.Workspace::new(None))
  let (left, right) = ws_ok(a.transfer_tab(b, "moving", "other", 0))
  assert_eq(left.group_of_tab("source-closed"), Some("source"))
  assert_eq(left.group_of_tab("moving"), None)
  assert_eq(right.group_of_tab("moving"), Some("other"))
  assert_true(
    right.find_tab("moving").unwrap().minimum ==
    a.find_tab("moving").unwrap().minimum,
  )
  assert_eq(a.group_of_tab("moving"), Some("source"))
  assert_eq(b.group_of_tab("moving"), None)
  assert_true(
    a.transfer_tab(right, "moving", "other", 0) is Err(DuplicateId(_)),
  )
  assert_true(
    a.transfer_tab(b, "source-closed", "other", 0) is Err(ClosedTab(_)),
  )
  assert_true(
    a.transfer_tab(b, "moving", "other", 1) is Err(InvalidTabIndex(_)),
  )
  let (empty, back) = ws_ok(right.transfer_tab(left, "moving", "target", 1))
  assert_eq(empty.group_of_tab("moving"), None)
  assert_eq(back.group_of_tab("moving"), Some("target"))
}
