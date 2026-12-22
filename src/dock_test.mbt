///|
fn dock_tab(id : String, closed : Bool, height~ : Int32 = 0) -> @moondock.Tab {
  { id, minimum: { width: 0, height, }, closed, }
}

///|
fn dock_leaf(
  group : String,
  tab : String,
  height~ : Int32 = 0,
) -> @moondock.Node {
  Group(group, [dock_tab(tab, false, height~)], Some(tab))
}

///|
fn[T] dock_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  guard result is Ok(value) else {
    fail("expected docking operation to succeed")
  }
  value
}

///|
fn dock_error(
  result : Result[@moondock.DockPlan, @moondock.WorkspaceError],
  expected : @moondock.WorkspaceError,
) -> Unit raise {
  guard result is Err(error) else { fail("unexpected docking plan") }
  assert_eq(error, expected)
}

///|
fn dock_group(
  ws : @moondock.Workspace,
  id : String,
) -> (Array[String], String?) raise {
  guard ws.find_node(id) is Some(Group(_, tabs, active)) else {
    fail("expected a tab group")
  }
  (tabs.map(tab => tab.id), active)
}

///|
test "four edge previews match committed rectangles after the empty source is pruned" {
  let root : @moondock.Node = Split(
    "old-split",
    Horizontal,
    3000,
    dock_leaf("source", "drag"),
    dock_leaf("target", "stay"),
  )
  let ws = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 105, height: 85, }
  let original = dock_ok(ws.solve(size, divider=5))
  let cases : Array[(@moondock.DockZone, @moondock.Rect, @moondock.Rect)] = [
    (
      Left,
      { x: 0, y: 0, width: 50, height: 85, },
      { x: 55, y: 0, width: 50, height: 85, },
    ),
    (
      Right,
      { x: 55, y: 0, width: 50, height: 85, },
      { x: 0, y: 0, width: 50, height: 85, },
    ),
    (
      Top,
      { x: 0, y: 0, width: 105, height: 40, },
      { x: 0, y: 45, width: 105, height: 40, },
    ),
    (
      Bottom,
      { x: 0, y: 45, width: 105, height: 40, },
      { x: 0, y: 0, width: 105, height: 40, },
    ),
  ]
  for (zone, dragged, stayed) in cases {
    let request : @moondock.DockRequest = {
      tab_id: "drag",
      target_group: "target",
      zone,
      new_ids: Some(("new-split", "new-group")),
    }
    let plan = dock_ok(ws.preview_dock(request, size, divider=5))
    assert_eq(plan.rect(), dragged)
    assert_eq(dock_group(ws, "source"), (["drag"], Some("drag")))
    let committed = plan.commit()
    let rects = dock_ok(committed.solve(size, divider=5))
    assert_eq(rects.length(), 2)
    assert_eq(rects["drag"], plan.rect())
    assert_eq(rects["stay"], stayed)
    assert_true(committed.find_node("old-split") is None)
    assert_true(committed.find_node("source") is None)
    assert_true(
      committed.find_node("new-split") is Some(Split(_, _, 5000, _, _)),
    )
    assert_eq(dock_group(committed, "new-group"), (["drag"], Some("drag")))
    assert_eq(committed.validate(), Ok(()))
    assert_eq(dock_ok(ws.solve(size, divider=5)), original)
  }
}

///|
test "center docking appends and activates; the source falls back right then left" {
  let tabs = [
    dock_tab("left", false),
    dock_tab("drag", false),
    dock_tab("gap", true),
    dock_tab("right", false),
  ]
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    Group("source", tabs, Some("drag")),
    dock_leaf("target", "stay"),
  )
  let original = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 104, height: 60, }
  let mut ws = original
  for
    (moved, fallback, order) in [
      ("drag", "right", ["stay", "drag"]),
      ("right", "left", ["stay", "drag", "right"]),
    ] {
    let plan = dock_ok(
      ws.preview_dock(
        { tab_id: moved, target_group: "target", zone: Center, new_ids: None, },
        size,
        divider=4,
      ),
    )
    ws = plan.commit()
    assert_eq(dock_group(ws, "target"), (order, Some(moved)))
    let (source, active) = dock_group(ws, "source")
    assert_false(source.contains(moved))
    assert_eq(active, Some(fallback))
    let rects = dock_ok(ws.solve(size, divider=4))
    assert_eq(rects.length(), 2)
    assert_eq(plan.rect(), { x: 54, y: 0, width: 50, height: 60, })
    assert_eq(rects[moved], plan.rect())
  }
  assert_eq(
    dock_group(original, "source"),
    (["left", "drag", "gap", "right"], Some("drag")),
  )
  assert_eq(dock_group(original, "target"), (["stay"], Some("stay")))
}

///|
test "docking retains a closed-only source and reopening restores its split" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    2500,
    Group(
      "source",
      [dock_tab("hidden", true), dock_tab("drag", false)],
      Some("drag"),
    ),
    dock_leaf("target", "stay"),
  )
  let ws = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 104, height: 60, }
  let plan = dock_ok(
    ws.preview_dock(
      { tab_id: "drag", target_group: "target", zone: Center, new_ids: None, },
      size,
      divider=4,
    ),
  )
  let committed = plan.commit()
  assert_eq(dock_group(committed, "source"), (["hidden"], None))
  assert_eq(dock_group(committed, "target"), (["stay", "drag"], Some("drag")))
  assert_eq(plan.rect(), { x: 0, y: 0, width: 104, height: 60, })
  let collapsed = dock_ok(committed.solve(size, divider=4))
  assert_eq(collapsed.length(), 1)
  assert_eq(collapsed["drag"], plan.rect())
  let restored = dock_ok(
    dock_ok(committed.reopen("hidden")).solve(size, divider=4),
  )
  assert_eq(restored["hidden"], { x: 0, y: 0, width: 25, height: 60, })
  assert_eq(restored["drag"], { x: 29, y: 0, width: 75, height: 60, })
  assert_eq(dock_group(ws, "source"), (["hidden", "drag"], Some("drag")))
}

///|
test "same-group edges must leave another open tab and ID shape depends on zone" {
  let group : @moondock.Node = Group(
    "group",
    [dock_tab("drag", false), dock_tab("peer", false), dock_tab("closed", true)],
    Some("drag"),
  )
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    group,
    dock_leaf("target", "stay"),
  )
  let ws = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 108, height: 60, }
  let request : @moondock.DockRequest = {
    tab_id: "drag",
    target_group: "group",
    zone: Right,
    new_ids: Some(("edge", "new")),
  }
  let plan = dock_ok(ws.preview_dock(request, size, divider=4))
  let committed = plan.commit()
  assert_eq(dock_group(committed, "group"), (["peer", "closed"], Some("peer")))
  assert_eq(dock_group(committed, "new"), (["drag"], Some("drag")))
  assert_eq(plan.rect(), { x: 28, y: 0, width: 24, height: 60, })
  let one_open = dock_ok(ws.close("peer"))
  dock_error(one_open.preview_dock(request, size, divider=4), InvalidDock)
  dock_error(
    ws.preview_dock(
      { ..request, zone: Center, new_ids: None, },
      size,
      divider=4,
    ),
    InvalidDock,
  )
  dock_error(
    ws.preview_dock(
      { ..request, target_group: "target", zone: Center, },
      size,
      divider=4,
    ),
    InvalidDock,
  )
  dock_error(
    ws.preview_dock(
      { ..request, target_group: "target", new_ids: None, },
      size,
      divider=4,
    ),
    InvalidDock,
  )
}

///|
test "docking rejects missing, closed, and non-group or hidden targets" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    dock_leaf("source", "drag"),
    Group("hidden", [dock_tab("closed", true)], None),
  )
  let ws = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 100, height: 60, }
  let request : @moondock.DockRequest = {
    tab_id: "drag",
    target_group: "hidden",
    zone: Center,
    new_ids: None,
  }
  dock_error(ws.preview_dock(request, size, divider=4), HiddenGroup("hidden"))
  dock_error(
    ws.preview_dock({ ..request, target_group: "root", }, size, divider=4),
    NotGroup("root"),
  )
  dock_error(
    ws.preview_dock({ ..request, target_group: "missing", }, size, divider=4),
    UnknownNode("missing"),
  )
  dock_error(
    ws.preview_dock(
      { ..request, tab_id: "missing", target_group: "source", },
      size,
      divider=4,
    ),
    UnknownTab("missing"),
  )
  dock_error(
    ws.preview_dock(
      { ..request, tab_id: "closed", target_group: "source", },
      size,
      divider=4,
    ),
    ClosedTab("closed"),
  )
}

///|
test "invalid new IDs and insufficient dock space do not alter the source workspace" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    dock_leaf("source", "drag", height=30),
    Group(
      "target",
      [dock_tab("stay", false, height=30), dock_tab("closed", true)],
      Some("stay"),
    ),
  )
  let ws = dock_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 104, height: 50, }
  let before = dock_ok(ws.solve(size, divider=4))
  let request : @moondock.DockRequest = {
    tab_id: "drag",
    target_group: "target",
    zone: Top,
    new_ids: Some(("edge", "new")),
  }
  for ids in [("", "new"), ("edge", "")] {
    dock_error(
      ws.preview_dock({ ..request, new_ids: Some(ids), }, size, divider=4),
      InvalidId(""),
    )
  }
  // IDs are checked before removing the source group and its parent.
  for
    (ids, duplicate) in [
      (("root", "new"), "root"),
      (("edge", "source"), "source"),
      (("drag", "new"), "drag"),
      (("edge", "closed"), "closed"),
      (("same", "same"), "same"),
    ] {
    dock_error(
      ws.preview_dock({ ..request, new_ids: Some(ids), }, size, divider=4),
      DuplicateId(duplicate),
    )
  }
  dock_error(
    ws.preview_dock(request, size, divider=4),
    Geometry(
      InsufficientSpace(required={ width: 0, height: 64, }, available=size),
    ),
  )
  assert_eq(dock_group(ws, "source"), (["drag"], Some("drag")))
  assert_eq(dock_group(ws, "target"), (["stay", "closed"], Some("stay")))
  assert_true(ws.find_node("root") is Some(Split(_, _, 5000, _, _)))
  assert_true(ws.find_node("new") is None)
  assert_eq(dock_ok(ws.solve(size, divider=4)), before)
  assert_eq(ws.validate(), Ok(()))
}
