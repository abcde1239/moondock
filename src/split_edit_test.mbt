///|
test "split tab respects all four zones, first-side ratio, and source pruning" {
  let root : @moondock.Node = Split(
    "old",
    Vertical,
    7000,
    ws_leaf("source", "moving"),
    ws_leaf("target", "existing"),
  )
  let workspace = ws_ok(@moondock.Workspace::new(Some(root)))
  let before = workspace.save_json()
  let examples : Array[(@moondock.DockZone, @moondock.Axis, String, String)] = [
    (Left, Horizontal, "new-group", "target"),
    (Right, Horizontal, "target", "new-group"),
    (Top, Vertical, "new-group", "target"),
    (Bottom, Vertical, "target", "new-group"),
  ]
  for (zone, axis, first, second) in examples {
    let split = ws_ok(
      workspace.split_tab(
        "moving", "target", zone, "new-split", "new-group", 2700,
      ),
    )
    guard split.find_node("new-split")
      is Some(Split(_, actual_axis, 2700, Group(a, _, _), Group(b, _, _))) else {
      fail("expected split with requested first-side preference")
    }
    assert_true(
      (actual_axis, axis) is (Horizontal, Horizontal) ||
      (actual_axis, axis) is (Vertical, Vertical),
    )
    assert_eq(a, first)
    assert_eq(b, second)
    assert_eq(ws_active(split, "new-group"), Some("moving"))
    assert_eq(ws_active(split, "target"), Some("existing"))
    assert_true(split.find_node("source") is None)
    assert_true(split.find_node("old") is None)
    persistence_assert_round_trip(split)
  }
  assert_eq(workspace.save_json(), before)
}

///|
test "same group split keeps a valid anchor, and split group accepts an all-closed anchor" {
  let workspace = ws_ok(
    @moondock.Workspace::new(Some(ws_leaf("anchor", "only"))),
  )
  assert_true(
    workspace.split_tab("only", "anchor", Left, "s", "g", 5000)
    is Err(InvalidDock),
  )
  let two = ws_ok(
    workspace.add_tab("anchor", "other", { width: 0, height: 0, }),
  )
  let split_tab = ws_ok(
    two.split_tab("other", "anchor", Bottom, "s", "g", 10000),
  )
  assert_true(
    split_tab.find_node("s")
    is Some(
      Split(
        _,
        Vertical,
        10000,
        Group("anchor", _, Some("only")),
        Group("g", _, Some("other")),
      ),
    ),
  )
  let closed = ws_ok(workspace.close("only"))
  let minimum : @moondock.Size = { width: 120, height: 80, }
  let split_group = ws_ok(
    closed.split_group("anchor", Top, "s", "g", "new", minimum, 0),
  )
  assert_true(
    split_group.find_node("s")
    is Some(
      Split(
        _,
        Vertical,
        0,
        Group("g", _, Some("new")),
        Group("anchor", _, None),
      ),
    ),
  )
  assert_eq(lifecycle_tabs(split_group, "anchor"), [("only", true)])
  assert_true(
    split_group.find_tab("new") is Some({ minimum: size, closed: false, .. }) &&
    size == minimum,
  )
  persistence_assert_round_trip(split_group)
}

///|
test "split edits reject center, bad ratio, bad size and conflicting IDs" {
  let workspace = transfer_fixture()
  let before = workspace.save_json()
  let size : @moondock.Size = { width: 0, height: 0, }
  assert_true(
    workspace.split_tab("moving", "target", Center, "s", "g", 5000)
    is Err(InvalidDock),
  )
  assert_true(
    workspace.split_tab("moving", "target", Right, "s", "g", -1)
    is Err(Geometry(InvalidRatio(-1))),
  )
  assert_true(
    workspace.split_tab("moving", "target", Right, "root", "g", 5000)
    is Err(DuplicateId("root")),
  )
  assert_true(
    workspace.split_tab("source-closed", "target", Right, "s", "g", 5000)
    is Err(ClosedTab("source-closed")),
  )
  assert_true(
    workspace.split_group("target", Center, "s", "g", "new", size, 5000)
    is Err(InvalidDock),
  )
  assert_true(
    workspace.split_group("root", Left, "s", "g", "new", size, 5000)
    is Err(NotGroup("root")),
  )
  assert_true(
    workspace.split_group("target", Left, "s", "g", "source-closed", size, 5000)
    is Err(DuplicateId("source-closed")),
  )
  assert_true(
    workspace.split_group("target", Left, "s", "g", "s", size, 5000)
    is Err(DuplicateId("s")),
  )
  assert_true(
    workspace.split_group("target", Left, "s", "s", "new", size, 5000)
    is Err(DuplicateId("s")),
  )
  assert_true(
    workspace.split_group("target", Left, "s", "g", "", size, 5000)
    is Err(InvalidId("")),
  )
  assert_true(
    workspace.split_group("target", Left, "s", "g", "new", size, 10001)
    is Err(Geometry(InvalidRatio(10001))),
  )
  assert_true(
    workspace.split_group(
      "target",
      Left,
      "s",
      "g",
      "new",
      { width: 0, height: -1, },
      5000,
    )
    is Err(Geometry(InvalidSize(_))),
  )
  assert_eq(workspace.save_json(), before)
}

///|
test "structural split is accepted at depth 64 and rejected at 65" {
  let anchor : @moondock.Node = Group(
    "anchor",
    [ws_tab("move", false), ws_tab("stay", false)],
    Some("move"),
  )
  let at_63 = ws_ok(
    @moondock.Workspace::new(Some(persistence_wrap_node(anchor, 62))),
  )
  let at_64 = ws_ok(
    @moondock.Workspace::new(Some(persistence_wrap_node(anchor, 63))),
  )
  let size : @moondock.Size = { width: 0, height: 0, }
  persistence_assert_round_trip(
    ws_ok(at_63.split_tab("move", "anchor", Right, "s", "g", 4300)),
  )
  persistence_assert_round_trip(
    ws_ok(at_63.split_group("anchor", Right, "s", "g", "new", size, 4300)),
  )
  assert_true(
    at_64.split_tab("move", "anchor", Right, "s", "g", 4300)
    is Err(DepthLimit(64)),
  )
  assert_true(
    at_64.split_group("anchor", Right, "s", "g", "new", size, 4300)
    is Err(DepthLimit(64)),
  )
}

///|
test "equalize reaches splits hidden by closed groups and does not edit tabs" {
  let workspace = transfer_fixture()
  let closed = ws_ok(workspace.close_tabs(["first", "second"]))
  let nested = ws_ok(
    closed.split_group(
      "target",
      Right,
      "inner",
      "new-group",
      "new-tab",
      { width: 0, height: 0, },
      7600,
    ),
  )
  let hidden = ws_ok(nested.close("new-tab"))
  let before = hidden.save_json()
  let reset = ws_ok(hidden.equalize())
  assert_eq(ws_ratio(reset, "root"), 5000)
  assert_eq(ws_ratio(reset, "inner"), 5000)
  for group in ["source", "target", "new-group"] {
    assert_eq(lifecycle_tabs(reset, group), lifecycle_tabs(hidden, group))
    assert_eq(ws_active(reset, group), ws_active(hidden, group))
  }
  assert_eq(ws_ok(reset.equalize()).save_json(), reset.save_json())
  assert_eq(hidden.save_json(), before)
  let empty = ws_ok(@moondock.Workspace::new(None))
  assert_eq(ws_ok(empty.equalize()).save_json(), empty.save_json())
  persistence_assert_round_trip(reset)
}
