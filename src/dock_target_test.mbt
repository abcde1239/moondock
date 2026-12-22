///|
fn target_fixture() -> @moondock.Workspace raise {
  dock_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "root",
          Horizontal,
          2500,
          dock_leaf("files", "f"),
          Split(
            "inner",
            Vertical,
            5000,
            dock_leaf("editor", "e"),
            Group(
              "tools",
              [
                dock_tab("log", false),
                dock_tab("old", true),
                dock_tab("shell", false),
              ],
              Some("shell"),
            ),
          ),
        ),
      ),
    ),
  )
}

///|
test "whole group at outer edge spans full width and preserves identity and closed slots" {
  let ws = target_fixture()
  let before = ws.save_json()
  let size : @moondock.Size = { width: 404, height: 204, }
  let plan = dock_ok(
    ws.preview_dock_to(
      FromGroup("tools"),
      RootEdge(Bottom, "edge", 7500),
      size,
      divider=4,
    ),
  )
  let moved = plan.commit()
  assert_eq(plan.rect(), { x: 0, y: 154, width: 404, height: 50, })
  assert_eq(dock_ok(moved.solve(size, divider=4))["shell"], plan.rect())
  assert_eq(
    dock_group(moved, "tools"),
    (["log", "old", "shell"], Some("shell")),
  )
  assert_true(moved.find_tab("old") is Some({ closed: true, .. }))
  assert_true(moved.find_node("inner") is None)
  assert_eq(before, ws.save_json())
  guard @moondock.Workspace::load_json(moved.save_json()) is Ok(loaded) else {
    fail("round trip")
  }
  assert_eq(loaded.save_json(), moved.save_json())
}

///|
test "moving within an ancestor preserves the surrounding split even when anchor collapses" {
  let ws = target_fixture()
  let size : @moondock.Size = { width: 404, height: 204, }
  let plan = dock_ok(
    ws.preview_dock_to(
      FromGroup("tools"),
      NodeEdge("inner", Top, "edge", 5000),
      size,
      divider=4,
    ),
  )
  assert_eq(plan.rect(), { x: 104, y: 0, width: 300, height: 100, })
  assert_true(
    plan.commit().find_node("root")
    is Some(Split(_, Horizontal, 2500, _, Split("edge", Vertical, 5000, _, _))),
  )
  let moved = dock_ok(
    ws.dock_to(FromGroup("files"), NodeEdge("inner", Right, "side", 6000)),
  )
  assert_true(
    moved.find_node("side")
    is Some(
      Split(
        _,
        Horizontal,
        6000,
        Split("inner", _, _, _, _),
        Group("files", _, _),
      ),
    ),
  )
}

///|
test "tab at root leaves remaining active fallback; indexed group insertion preserves slots" {
  let ws = target_fixture()
  let moved = dock_ok(
    ws.dock_to(FromTab("shell"), RootEdge(Left, "side", 2000), group_id="new"),
  )
  assert_eq(dock_group(moved, "tools"), (["log", "old"], Some("log")))
  let inserted = dock_ok(ws.dock_to(FromGroup("tools"), InsertAt("editor", 0)))
  assert_eq(
    dock_group(inserted, "editor"),
    (["log", "old", "shell", "e"], Some("shell")),
  )
  assert_true(inserted.find_node("tools") is None)
  let reordered = dock_ok(ws.dock_to(FromTab("shell"), InsertAt("tools", 0)))
  assert_eq(
    dock_group(reordered, "tools"),
    (["shell", "old", "log"], Some("shell")),
  )
}

///|
test "explicit docking rejects self, reserved IDs, invalid indexes and impossible sizes atomically" {
  let ws = target_fixture()
  let original = ws.save_json()
  let size : @moondock.Size = { width: 404, height: 204, }
  dock_error(
    ws.preview_dock_to(
      FromGroup("tools"),
      NodeEdge("tools", Left, "edge", 5000),
      size,
      divider=4,
    ),
    InvalidDock,
  )
  dock_error(
    ws.preview_dock_to(
      FromGroup("tools"),
      RootEdge(Left, "inner", 5000),
      size,
      divider=4,
    ),
    DuplicateId("inner"),
  )
  dock_error(
    ws.preview_dock_to(
      FromGroup("tools"),
      InsertAt("editor", 2),
      size,
      divider=4,
    ),
    InvalidTabIndex(2),
  )
  dock_error(
    ws.preview_dock_to(
      FromTab("old"),
      RootEdge(Left, "edge", 5000),
      size,
      divider=4,
      group_id="new",
    ),
    ClosedTab("old"),
  )
  assert_true(
    ws.preview_dock_to(
      FromGroup("tools"),
      RootEdge(Top, "edge", 5000),
      { width: 404, height: 3, },
      divider=4,
    )
    is Err(Geometry(InsufficientSpace(..))),
  )
  assert_eq(ws.save_json(), original)
}

///|
test "subtree equalization leaves ancestors and closed slots unchanged" {
  let ws = dock_ok(target_fixture().resize_ratio("inner", 7400))
  let next = dock_ok(ws.equalize_subtree("inner"))
  assert_true(
    next.find_node("root")
    is Some(Split(_, _, 2500, _, Split(_, _, 5000, _, _))),
  )
  assert_true(ws.find_node("inner") is Some(Split(_, _, 7400, _, _)))
  assert_true(next.find_tab("old") is Some({ closed: true, .. }))
  assert_true(ws.equalize_subtree("tools") is Err(NotSplit("tools")))
  assert_true(ws.equalize_subtree("gone") is Err(UnknownNode("gone")))
}

///|
test "repeated nested group docks round trip with matching nonoverlapping geometry" {
  let mut ws = target_fixture()
  let size : @moondock.Size = { width: 924, height: 604, }
  let zones : Array[@moondock.DockZone] = [Left, Bottom, Right, Top]
  for i in 0..<40 {
    let group = ["tools", "editor", "files"][i % 3]
    let plan = dock_ok(
      ws.preview_dock_to(
        FromGroup(group),
        RootEdge(zones[i % 4], "dock-\{i}", 4000),
        size,
        divider=4,
      ),
    )
    let next = plan.commit()
    guard @moondock.Workspace::load_json(next.save_json()) is Ok(restored) else {
      fail("invalid JSON")
    }
    ws = restored
    let rects = dock_ok(ws.solve(size, divider=4))
    assert_eq(rects[["shell", "e", "f"][i % 3]], plan.rect())
    assert_eq(rects.length(), 3)
    for id, a in rects {
      assert_true(
        a.width > 0 &&
        a.height > 0 &&
        a.x >= 0 &&
        a.y >= 0 &&
        a.x + a.width <= size.width &&
        a.y + a.height <= size.height,
      )
      for other, b in rects {
        if id != other {
          assert_true(
            a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
          )
        }
      }
    }
    assert_true(ws.find_tab("old") is Some({ closed: true, .. }))
  }
}
