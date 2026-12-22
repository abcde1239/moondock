///|
fn ws_tab(id : String, closed : Bool) -> @moondock.Tab {
  { id, minimum: { width: 0, height: 0, }, closed, }
}

///|
fn ws_leaf(group : String, tab : String) -> @moondock.Node {
  Group(group, [ws_tab(tab, false)], Some(tab))
}

///|
fn[T] ws_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  guard result is Ok(value) else {
    fail("expected workspace operation to succeed")
  }
  value
}

///|
fn ws_active(ws : @moondock.Workspace, id : String) -> String? raise {
  guard ws.find_node(id) is Some(Group(_, _, active)) else {
    fail("group not found")
  }
  active
}

///|
fn ws_ratio(ws : @moondock.Workspace, id : String) -> Int32 raise {
  guard ws.find_node(id) is Some(Split(_, _, ratio, _, _)) else {
    fail("split not found")
  }
  ratio
}

///|
test "workspace IDs are globally nonempty and unique, including closed tabs" {
  let leaf = ws_leaf("left", "a")
  let invalid : Array[@moondock.Node] = [
    ws_leaf("", "a"),
    Group("right", [ws_tab("", true)], None),
    Split("", Horizontal, 5000, leaf, ws_leaf("right", "b")),
  ]
  for node in invalid {
    assert_true(@moondock.Workspace::new(Some(node)) is Err(InvalidId("")))
  }
  let duplicates : Array[@moondock.Node] = [
    ws_leaf("a", "a"),
    Split("a", Horizontal, 5000, leaf, ws_leaf("right", "b")),
    Split(
      "root",
      Horizontal,
      5000,
      leaf,
      Group("right", [ws_tab("a", true)], None),
    ),
    Split("root", Horizontal, 5000, leaf, ws_leaf("a", "b")),
  ]
  for node in duplicates {
    assert_true(@moondock.Workspace::new(Some(node)) is Err(DuplicateId("a")))
  }
}

///|
test "workspace active tab must exist in its group and be open" {
  let tabs = [ws_tab("open", false), ws_tab("closed", true)]
  for active in [None, Some("closed"), Some("other")] {
    let node : @moondock.Node = Split(
      "root",
      Horizontal,
      5000,
      Group("group", tabs, active),
      ws_leaf("peer", "other"),
    )
    assert_true(@moondock.Workspace::new(Some(node)) is Err(InvalidActive(_)))
  }
  let all_closed = [ws_tab("closed", true)]
  let invalid : @moondock.Node = Group("group", all_closed, Some("closed"))
  assert_true(@moondock.Workspace::new(Some(invalid)) is Err(InvalidActive(_)))
  let closed : @moondock.Node = Group("group", all_closed, None)
  let ws = ws_ok(@moondock.Workspace::new(Some(closed)))
  assert_eq(ws.validate(), Ok(()))
  assert_true(ws.normalize() is None)
  assert_true(ws.find_tab("closed") is Some({ closed: true, .. }))
}

///|
test "workspace owns input arrays and returns independent subtree snapshots" {
  let input = [ws_tab("a", false)]
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    Group("left", input, Some("a")),
    ws_leaf("right", "b"),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  input[0] = ws_tab("input-change", true)
  guard ws.find_node("root") is Some(Split(_, _, _, Group(_, snapshot, _), _)) else {
    fail("expected a split with a left group")
  }
  assert_eq(snapshot[0].id, "a")
  snapshot[0] = ws_tab("lookup-change", true)
  guard ws.find_node("left") is Some(Group(_, direct, Some("a"))) else {
    fail("expected the original left group")
  }
  assert_eq(direct[0].id, "a")
  direct[0] = ws_tab("direct-change", true)
  assert_true(ws.find_tab("a") is Some({ closed: false, .. }))
  assert_true(ws.find_tab("direct-change") is None)
  assert_eq(ws.validate(), Ok(()))
}

///|
test "workspace group takes open-tab maximums per axis but shows only the active tab" {
  let wide = { ..ws_tab("wide", false), minimum: { width: 40, height: 5, }, }
  let tall = { ..ws_tab("tall", false), minimum: { width: 10, height: 30, }, }
  let closed = {
    ..ws_tab("closed", true),
    minimum: { width: 99, height: 99, },
  }
  let ws = ws_ok(
    @moondock.Workspace::new(
      Some(Group("group", [wide, tall, closed], Some("wide"))),
    ),
  )
  let required : @moondock.Size = { width: 40, height: 30, }
  let switched = ws_ok(ws.activate("tall"))
  for (active, workspace) in [("wide", ws), ("tall", switched)] {
    for
      available in (
        [{ width: 39, height: 30, }, { width: 40, height: 29, }] :
        Array[@moondock.Size]) {
      assert_eq(
        workspace.solve(available, divider=3),
        Err(Geometry(InsufficientSpace(required~, available~))),
      )
    }
    let rects = ws_ok(workspace.solve(required, divider=3))
    assert_eq(rects.length(), 1)
    assert_eq(rects[active], { x: 0, y: 0, width: 40, height: 30, })
  }
  assert_eq(ws_active(ws, "group"), Some("wide"))
}

///|
test "workspace close chooses the nearest open right tab, then left; reopen keeps its slot" {
  let tabs = [
    ws_tab("left", false),
    ws_tab("mid", false),
    ws_tab("gap", true),
    ws_tab("right", false),
  ]
  let ws = ws_ok(
    @moondock.Workspace::new(Some(Group("group", tabs, Some("mid")))),
  )
  assert_true(ws.activate("gap") is Err(ClosedTab("gap")))
  assert_true(ws.reopen("left") is Err(OpenTab("left")))
  let next = ws_ok(ws.close("mid"))
  assert_eq(ws_active(next, "group"), Some("right"))
  let prev = ws_ok(next.close("right"))
  assert_eq(ws_active(prev, "group"), Some("left"))
  let empty = ws_ok(prev.close("left"))
  assert_eq(ws_active(empty, "group"), None)
  assert_true(empty.normalize() is None)
  let reopened = ws_ok(prev.reopen("mid"))
  guard reopened.find_node("group")
    is Some(Group(_, [left, mid, gap, right], Some("mid"))) else {
    fail("reopening must restore the original slot and activate it")
  }
  assert_eq([left.id, mid.id, gap.id, right.id], ["left", "mid", "gap", "right"])
  assert_false(mid.closed)
  assert_true(prev.find_tab("mid") is Some({ closed: true, .. }))
  assert_true(ws.find_tab("mid") is Some({ closed: false, .. }))
  assert_eq(reopened.validate(), Ok(()))
}

///|
test "empty workspace still validates viewport and divider" {
  let ws = ws_ok(@moondock.Workspace::new(None))
  let zero : @moondock.Size = { width: 0, height: 0, }
  let bad : @moondock.Size = { width: 0, height: -1, }
  assert_eq(ws.validate(), Ok(()))
  assert_true(ws.normalize() is None)
  assert_eq(ws_ok(ws.solve(zero, divider=3)).length(), 0)
  assert_eq(ws.solve(bad, divider=0), Err(Geometry(InvalidSize(bad))))
  assert_eq(ws.solve(zero, divider=-1), Err(Geometry(InvalidDivider(-1))))
}

///|
test "hidden workspace split accepts a ratio but has no pixel conversion" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    ws_leaf("left", "a"),
    Group("right", [ws_tab("b", true)], None),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 104, height: 12, }
  let hidden = ws_ok(ws.resize_ratio("root", 2500))
  assert_eq(ws_ratio(hidden, "root"), 2500)
  assert_true(
    hidden.resize_pixels("root", 25, size, divider=4)
    is Err(HiddenSplit("root")),
  )
  let one = ws_ok(hidden.solve(size, divider=4))
  assert_eq(one.length(), 1)
  assert_eq(one["a"], { x: 0, y: 0, width: 104, height: 12, })
  let visible = ws_ok(ws_ok(hidden.reopen("b")).solve(size, divider=4))
  assert_eq(visible["a"].width, 25)
  assert_eq(visible["b"].x, 29)
  assert_eq(ws_ratio(ws, "root"), 5000)
}

///|
test "nested workspace pixel resize ceils local net span in Int64 and preserves the old tree" {
  let root : @moondock.Node = Split(
    "root",
    Vertical,
    5000,
    ws_leaf("top", "a"),
    Split(
      "inner",
      Vertical,
      5000,
      ws_leaf("middle", "b"),
      ws_leaf("bottom", "c"),
    ),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 17, height: 1000105, }
  // Inner region: 500002 high, net 499901. 250000 * 10000 exceeds Int32.
  for (pixels, bp) in [(0, 0), (250000, 5001), (499901, 10000)] {
    let edited = ws_ok(ws.resize_pixels("inner", pixels, size, divider=101))
    assert_eq(ws_ratio(edited, "inner"), bp)
    assert_eq(ws_ratio(edited, "root"), 5000)
    let rects = ws_ok(edited.solve(size, divider=101))
    assert_eq(rects["a"].height, 500002)
    assert_eq(rects["b"], { x: 0, y: 500103, width: 17, height: pixels, })
    assert_eq(rects["c"], {
      x: 0,
      y: 500204 + pixels,
      width: 17,
      height: 499901 - pixels,
    })
  }
  for bad in [-1, 499902, 2147483647] {
    guard ws.resize_pixels("inner", bad, size, divider=101)
      is Err(InvalidPixels(got)) else {
      fail("expected invalid pixel request")
    }
    assert_eq(got, bad)
  }
  assert_true(
    ws.resize_ratio("inner", 10001) is Err(Geometry(InvalidRatio(10001))),
  )
  assert_eq(ws_ratio(ws, "inner"), 5000)
  assert_eq(ws_ok(ws.solve(size, divider=101))["b"].height, 249950)
}

///|
test "workspace pixel resize rejects zero net span even when the split is visible" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    ws_leaf("left", "a"),
    ws_leaf("right", "b"),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 4, height: 1, }
  assert_eq(ws_ok(ws.solve(size, divider=4)).length(), 2)
  assert_true(
    ws.resize_pixels("root", 0, size, divider=4) is Err(ZeroSpan("root")),
  )
}

///|
test "failed workspace edits report the target and preserve state" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    3000,
    Group("left", [ws_tab("a", false), ws_tab("closed", true)], Some("a")),
    ws_leaf("right", "b"),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 104, height: 12, }
  let before = ws_ok(ws.solve(size, divider=4))
  assert_true(ws.resize_ratio("missing", 7000) is Err(UnknownNode("missing")))
  assert_true(ws.close("missing") is Err(UnknownTab("missing")))
  assert_true(
    ws.resize_pixels("left", 70, size, divider=4) is Err(NotSplit("left")),
  )
  assert_true(ws.close("closed") is Err(ClosedTab("closed")))
  assert_eq(ws.validate(), Ok(()))
  assert_eq(ws_active(ws, "left"), Some("a"))
  assert_true(ws.find_tab("closed") is Some({ closed: true, .. }))
  assert_eq(ws_ratio(ws, "root"), 3000)
  assert_eq(ws_ok(ws.solve(size, divider=4)), before)
}

///|
test "workspace construction rejects negative minima and out-of-range ratios" {
  for
    minimum in (
      [{ width: -1, height: 0, }, { width: 0, height: -1, }] :
      Array[@moondock.Size]) {
    let node : @moondock.Node = Group(
      "group",
      [{ ..ws_tab("a", false), minimum, }],
      Some("a"),
    )
    guard @moondock.Workspace::new(Some(node))
      is Err(Geometry(InvalidSize(got))) else {
      fail("expected an invalid minimum diagnostic")
    }
    assert_eq(got, minimum)
  }
  for ratio in [-1, 10001] {
    let node : @moondock.Node = Split(
      "root",
      Horizontal,
      ratio,
      ws_leaf("left", "a"),
      ws_leaf("right", "b"),
    )
    guard @moondock.Workspace::new(Some(node))
      is Err(Geometry(InvalidRatio(got))) else {
      fail("expected an invalid ratio diagnostic")
    }
    assert_eq(got, ratio)
  }
}

///|
test "workspace pixel resize spans the outer edges of mixed-axis children" {
  let left : @moondock.Node = Split(
    "left",
    Vertical,
    5000,
    Split(
      "upper-left",
      Horizontal,
      5000,
      ws_leaf("g1", "a"),
      ws_leaf("g2", "b"),
    ),
    ws_leaf("g3", "c"),
  )
  let right : @moondock.Node = Split(
    "right",
    Vertical,
    5000,
    ws_leaf("g4", "d"),
    Split(
      "lower-right",
      Horizontal,
      5000,
      ws_leaf("g5", "e"),
      ws_leaf("g6", "f"),
    ),
  )
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    2500,
    ws_leaf("sidebar", "side"),
    Split("target", Horizontal, 5000, left, right),
  )
  let ws = ws_ok(@moondock.Workspace::new(Some(root)))
  let size : @moondock.Size = { width: 204, height: 84, }
  // Leftmost a and rightmost f are in different rows. Net span: 204 - 54 - 4.
  let edited = ws_ok(ws.resize_pixels("target", 80, size, divider=4))
  assert_eq(ws_ratio(edited, "target"), 5480)
  let rects = ws_ok(edited.solve(size, divider=4))
  assert_eq(rects["a"], { x: 54, y: 0, width: 38, height: 40, })
  assert_eq(rects["c"].width, 80)
  assert_eq(rects["d"].x, 138)
  assert_eq(rects["f"], { x: 173, y: 44, width: 31, height: 40, })
}
