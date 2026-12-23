///|
fn lifecycle_tabs(
  workspace : @moondock.Workspace,
  group : String,
) -> Array[(String, Bool)] raise {
  guard workspace.find_node(group) is Some(Group(_, tabs, _)) else {
    fail("group not found")
  }
  tabs.map(fn(tab) { (tab.id, tab.closed) })
}

///|
test "add creates the first group and later appends to its original slots" {
  let empty = ws_ok(@moondock.Workspace::new(None))
  let empty_before = empty.save_json()
  let minimum : @moondock.Size = { width: 120, height: 80, }
  let initial = ws_ok(empty.add_tab("tabs", "first", minimum))
  let before = ws_ok(
    ws_ok(initial.add_tab("tabs", "second", minimum)).close("first"),
  )
  let before_json = before.save_json()
  let added = ws_ok(before.add_tab("tabs", "third", minimum))
  assert_eq(empty.save_json(), empty_before)
  assert_eq(ws_active(initial, "tabs"), Some("first"))
  assert_eq(before.save_json(), before_json)
  assert_eq(lifecycle_tabs(added, "tabs"), [
    ("first", true),
    ("second", false),
    ("third", false),
  ])
  assert_eq(ws_active(added, "tabs"), Some("third"))
  guard added.find_tab("third") is Some(tab) else { fail("new tab missing") }
  assert_eq(tab.minimum, minimum)
  let closed = ws_ok(ws_ok(added.close("second")).close("third"))
  assert_eq(ws_active(closed, "tabs"), None)
  let added_to_closed = ws_ok(closed.add_tab("tabs", "fourth", minimum))
  assert_eq(ws_active(added_to_closed, "tabs"), Some("fourth"))
  assert_eq(lifecycle_tabs(added_to_closed, "tabs"), [
    ("first", true),
    ("second", true),
    ("third", true),
    ("fourth", false),
  ])
}

///|
test "add validates targets, global IDs, and both dimensions without editing" {
  let minimum : @moondock.Size = { width: 0, height: 0, }
  let empty = ws_ok(@moondock.Workspace::new(None))
  assert_true(empty.add_tab("", "new", minimum) is Err(InvalidId("")))
  assert_true(empty.add_tab("group", "", minimum) is Err(InvalidId("")))
  assert_true(
    empty.add_tab("same", "same", minimum) is Err(DuplicateId("same")),
  )
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    7300,
    ws_leaf("left", "open"),
    Group("right", [ws_tab("closed", true)], None),
  )
  let workspace = ws_ok(@moondock.Workspace::new(Some(root)))
  let before = workspace.save_json()
  assert_true(
    workspace.add_tab("missing", "new", minimum) is Err(UnknownNode("missing")),
  )
  assert_true(
    workspace.add_tab("root", "new", minimum) is Err(NotGroup("root")),
  )
  assert_true(workspace.add_tab("left", "", minimum) is Err(InvalidId("")))
  for id in ["open", "closed", "left", "right", "root"] {
    assert_true(
      workspace.add_tab("left", id, minimum) is Err(DuplicateId(got)) &&
      got == id,
    )
  }
  let invalid_sizes : Array[@moondock.Size] = [
    { width: -1, height: 0, },
    { width: 0, height: -1, },
  ]
  for bad in invalid_sizes {
    assert_true(
      empty.add_tab("group", "new", bad) is Err(Geometry(InvalidSize(got))) &&
      got == bad,
    )
    assert_true(
      workspace.add_tab("left", "new", bad) is Err(Geometry(InvalidSize(got))) &&
      got == bad,
    )
  }
  assert_eq(workspace.save_json(), before)
}

///|
test "remove skips closed slots during the same right then left fallback as close" {
  let group : @moondock.Node = Group(
    "group",
    [
      ws_tab("left", false),
      ws_tab("active", false),
      ws_tab("closed", true),
      ws_tab("right", false),
      ws_tab("tail", true),
    ],
    Some("active"),
  )
  let workspace = ws_ok(@moondock.Workspace::new(Some(group)))
  let before = workspace.save_json()
  let removed_closed = ws_ok(workspace.remove_tab("closed"))
  assert_eq(ws_active(removed_closed, "group"), Some("active"))
  assert_eq(lifecycle_tabs(removed_closed, "group"), [
    ("left", false),
    ("active", false),
    ("right", false),
    ("tail", true),
  ])
  let removed_inactive = ws_ok(workspace.remove_tab("left"))
  assert_eq(ws_active(removed_inactive, "group"), Some("active"))
  let removed_active = ws_ok(workspace.remove_tab("active"))
  assert_eq(lifecycle_tabs(removed_active, "group"), [
    ("left", false),
    ("closed", true),
    ("right", false),
    ("tail", true),
  ])
  assert_eq(ws_active(removed_active, "group"), Some("right"))
  let fallback_left = ws_ok(removed_active.remove_tab("right"))
  assert_eq(ws_active(fallback_left, "group"), Some("left"))
  let closed_only = ws_ok(fallback_left.remove_tab("left"))
  assert_eq(lifecycle_tabs(closed_only, "group"), [
    ("closed", true),
    ("tail", true),
  ])
  assert_eq(ws_active(closed_only, "group"), None)
  assert_eq(closed_only.validate(), Ok(()))
  assert_true(closed_only.normalize() is None)
  assert_true(closed_only.reopen("left") is Err(UnknownTab("left")))
  let reopened = ws_ok(closed_only.reopen("closed"))
  assert_eq(ws_active(reopened, "group"), Some("closed"))
  assert_eq(workspace.save_json(), before)
}

///|
test "remove prunes exactly the empty group and promotes its sibling subtree" {
  let retained : @moondock.Node = Split(
    "retained",
    Horizontal,
    3100,
    ws_leaf("near", "a"),
    ws_leaf("far", "b"),
  )
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    6100,
    Group("outer", [ws_tab("closed", true)], None),
    Split("inner", Vertical, 4400, retained, ws_leaf("gone", "c")),
  )
  let workspace = ws_ok(@moondock.Workspace::new(Some(root)))
  let removed = ws_ok(workspace.remove_tab("c"))
  assert_true(
    removed.find_node("root")
    is Some(
      Split(
        _,
        Horizontal,
        6100,
        Group("outer", _, None),
        Split("retained", Horizontal, 3100, _, _),
      ),
    ),
  )
  assert_true(removed.find_node("inner") is None)
  assert_true(removed.find_node("gone") is None)
  let promoted = ws_ok(removed.remove_tab("closed"))
  assert_eq(
    promoted.save_json(),
    ws_ok(@moondock.Workspace::new(Some(retained))).save_json(),
  )
  let empty = ws_ok(ws_ok(promoted.remove_tab("a")).remove_tab("b"))
  assert_eq(
    empty.save_json(),
    ws_ok(@moondock.Workspace::new(None)).save_json(),
  )
  assert_true(empty.remove_tab("b") is Err(UnknownTab("b")))
  assert_true(workspace.remove_tab("root") is Err(UnknownTab("root")))
  let new_root = ws_ok(empty.add_tab("reborn", "c", { width: 0, height: 0, }))
  assert_eq(ws_active(new_root, "reborn"), Some("c"))
  assert_true(workspace.find_tab("c") is Some({ closed: false, .. }))
}

///|
test "batch close is atomic and uses the ordered single-close fallback" {
  let workspace = transfer_fixture()
  let before = workspace.save_json()
  let closed = ws_ok(workspace.close_tabs(["moving", "second"]))
  assert_eq(
    closed.save_json(),
    ws_ok(ws_ok(workspace.close("moving")).close("second")).save_json(),
  )
  assert_eq(ws_active(closed, "source"), Some("staying"))
  assert_eq(ws_active(closed, "target"), Some("first"))
  let all = ws_ok(closed.close_tabs(["first", "staying"]))
  assert_true(all.normalize() is None)
  assert_true(all.find_node("root") is Some(Split(_, _, _, _, _)))
  assert_eq(ws_ok(workspace.close_tabs([])).save_json(), before)
  assert_true(
    workspace.close_tabs(["moving", "missing"]) is Err(UnknownTab("missing")),
  )
  assert_true(
    workspace.close_tabs(["moving", "source-closed"])
    is Err(ClosedTab("source-closed")),
  )
  assert_true(
    workspace.close_tabs(["moving", "moving"]) is Err(ClosedTab("moving")),
  )
  assert_eq(workspace.save_json(), before)
  persistence_assert_round_trip(all)
}

///|
fn scoped_close_fixture() -> @moondock.Workspace raise {
  ws_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "root",
          Horizontal,
          5000,
          Group(
            "main",
            [
              ws_tab("left", false),
              ws_tab("anchor", false),
              ws_tab("closed", true),
              ws_tab("right", false),
              ws_tab("last", false),
            ],
            Some("right"),
          ),
          ws_leaf("tools", "outline"),
        ),
      ),
    ),
  )
}

///|
test "scoped close targets and open tab queries follow group order" {
  let workspace = scoped_close_fixture()
  let open = ws_ok(workspace.open_tab_ids("main"))
  assert_eq(open, ["left", "anchor", "right", "last"])
  open[0] = "changed"
  assert_eq(ws_ok(workspace.open_tab_ids("main")), [
    "left", "anchor", "right", "last",
  ])
  let others = ws_ok(workspace.tab_close_targets("anchor", Others))
  assert_eq(others, ["left", "right", "last"])
  others[0] = "changed"
  assert_eq(ws_ok(workspace.tab_close_targets("anchor", Others)), [
    "left", "right", "last",
  ])
  assert_eq(ws_ok(workspace.tab_close_targets("anchor", ToRight)), [
    "right", "last",
  ])
  assert_eq(ws_ok(workspace.tab_close_targets("last", ToRight)), [])
  assert_eq(ws_ok(workspace.open_tab_ids("tools")), ["outline"])
  assert_eq(ws_ok(ws_ok(workspace.close("outline")).open_tab_ids("tools")), [])
}

///|
test "scoped close reuses ordered close and preserves slots for reopening" {
  let workspace = scoped_close_fixture()
  let before = workspace.save_json()
  let right = ws_ok(workspace.close_tabs_to_right("anchor"))
  assert_true(right.same_layout(ws_ok(workspace.close_tabs(["right", "last"]))))
  assert_eq(ws_active(right, "main"), Some("anchor"))
  assert_eq(ws_ok(right.open_tab_ids("main")), ["left", "anchor"])
  let left_active = ws_ok(workspace.activate("left"))
  assert_eq(
    ws_active(ws_ok(left_active.close_tabs_to_right("anchor")), "main"),
    Some("left"),
  )
  let others = ws_ok(workspace.close_other_tabs("anchor"))
  assert_true(
    others.same_layout(ws_ok(workspace.close_tabs(["left", "right", "last"]))),
  )
  assert_eq(ws_active(others, "main"), Some("anchor"))
  assert_eq(lifecycle_tabs(others, "main"), [
    ("left", true),
    ("anchor", false),
    ("closed", true),
    ("right", true),
    ("last", true),
  ])
  assert_eq(ws_ok(others.open_tab_ids("tools")), ["outline"])
  let reopened = ws_ok(
    ws_ok(ws_ok(others.reopen("last")).reopen("left")).reopen("closed"),
  )
  assert_eq(ws_ok(reopened.open_tab_ids("main")), [
    "left", "anchor", "closed", "last",
  ])
  assert_eq(workspace.save_json(), before)
}

///|
test "scoped close distinguishes invalid anchors and valid empty selections" {
  let workspace = scoped_close_fixture()
  let empty = ws_ok(@moondock.Workspace::new(None))
  assert_true(workspace.open_tab_ids("root") is Err(NotGroup("root")))
  assert_true(workspace.open_tab_ids("missing") is Err(UnknownNode("missing")))
  assert_true(empty.open_tab_ids("main") is Err(UnknownNode("main")))
  assert_true(
    empty.tab_close_targets("anchor", Others) is Err(UnknownTab("anchor")),
  )
  assert_true(
    workspace.close_other_tabs("missing") is Err(UnknownTab("missing")),
  )
  assert_true(
    workspace.close_tabs_to_right("missing") is Err(UnknownTab("missing")),
  )
  assert_true(
    workspace.tab_close_targets("closed", Others) is Err(ClosedTab("closed")),
  )
  assert_true(
    workspace.tab_close_targets("closed", ToRight) is Err(ClosedTab("closed")),
  )
  assert_true(workspace.close_other_tabs("closed") is Err(ClosedTab("closed")))
  assert_true(
    workspace.close_tabs_to_right("closed") is Err(ClosedTab("closed")),
  )
  let all_closed = ws_ok(workspace.close("outline"))
  assert_true(
    all_closed.close_tabs_to_right("outline") is Err(ClosedTab("outline")),
  )
  assert_true(
    ws_ok(workspace.close_tabs_to_right("last")).same_layout(workspace),
  )
  assert_true(
    ws_ok(workspace.close_other_tabs("outline")).same_layout(workspace),
  )
}
