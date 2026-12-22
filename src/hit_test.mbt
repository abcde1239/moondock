///|
fn[T] hit_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  guard result is Ok(value) else { fail("expected usable layout geometry") }
  value
}

///|
fn hit_group(id : String, tab : String, min_height : Int32) -> @moondock.Node {
  Group(
    id,
    [{ id: tab, minimum: { width: 0, height: min_height, }, closed: false, }],
    Some(tab),
  )
}

///|
fn hit_tree() -> @moondock.Workspace raise {
  hit_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "outer",
          Horizontal,
          2500,
          hit_group("left", "a", 0),
          Split(
            "inner",
            Vertical,
            5000,
            hit_group("top", "b", 60),
            hit_group("bottom", "c", 0),
          ),
        ),
      ),
    ),
  )
}

///|
test "snapshot reports nested groups and dividers with half-open hit boundaries" {
  let ws = hit_tree()
  let size : @moondock.Size = { width: 124, height: 105, }
  let snap = hit_ok(ws.snapshot(size, divider=4))
  let solved = hit_ok(ws.solve(size, divider=4))
  assert_eq(snap.groups.length(), 3)
  assert_eq(snap.groups["left"], solved["a"])
  assert_eq(snap.groups["top"], solved["b"])
  assert_eq(snap.groups["bottom"], solved["c"])
  assert_eq(snap.dividers.length(), 2)
  assert_eq(snap.dividers["outer"], { x: 30, y: 0, width: 4, height: 105, })
  assert_eq(snap.dividers["inner"], { x: 34, y: 60, width: 90, height: 4, })
  assert_true(snap.hit(29, 60) is Some(Target("left", Right)))
  assert_true(snap.hit(30, 60) is Some(Divider("outer")))
  assert_true(snap.hit(33, 60) is Some(Divider("outer")))
  assert_true(snap.hit(34, 60) is Some(Divider("inner")))
  assert_true(snap.hit(80, 59) is Some(Target("top", Bottom)))
  assert_true(snap.hit(80, 63) is Some(Divider("inner")))
  assert_true(snap.hit(80, 64) is Some(Target("bottom", Top)))
  assert_true(snap.hit(124, 60) is None)
  assert_true(snap.hit(30, 105) is None)
  assert_true(snap.hit(-1, 60) is None)
}

///|
test "hit uses quarter bands and the closest eligible edge with stable ties" {
  let ws = hit_ok(@moondock.Workspace::new(Some(hit_group("group", "a", 0))))
  let snap = hit_ok(ws.snapshot({ width: 80, height: 40, }, divider=0))
  assert_true(snap.hit(19, 20) is Some(Target("group", Left)))
  assert_true(snap.hit(20, 20) is Some(Target("group", Center)))
  assert_true(snap.hit(59, 20) is Some(Target("group", Center)))
  assert_true(snap.hit(60, 20) is Some(Target("group", Right)))
  assert_true(snap.hit(40, 9) is Some(Target("group", Top)))
  assert_true(snap.hit(40, 10) is Some(Target("group", Center)))
  assert_true(snap.hit(40, 29) is Some(Target("group", Center)))
  assert_true(snap.hit(40, 30) is Some(Target("group", Bottom)))
  assert_true(snap.hit(7, 6) is Some(Target("group", Top)))
  assert_true(snap.hit(6, 6) is Some(Target("group", Left)))
  assert_true(snap.hit(75, 35) is Some(Target("group", Right)))
  let wide = hit_ok(ws.snapshot({ width: 2147483647, height: 40, }, divider=0))
  assert_true(wide.hit(1000000000, 20) is Some(Target("group", Center)))
}

///|
test "drag rounds up a delta from the solved local cut and clamps extreme deltas" {
  let ws = hit_tree()
  let size : @moondock.Size = { width: 124, height: 105, }
  let snap = hit_ok(ws.snapshot(size, divider=4))
  // Inner net span is 101; the 60px minimum displaced the preferred cut.
  assert_eq(snap.drag_ratio("inner", 0), Ok(5941))
  assert_eq(snap.drag_ratio("inner", 1), Ok(6040))
  assert_eq(snap.drag_ratio("outer", -6), Ok(2000))
  assert_eq(snap.drag_ratio("outer", 2147483647), Ok(10000))
  assert_eq(snap.drag_ratio("outer", -2147483647 - 1), Ok(0))
  let wide = hit_ok(ws.snapshot({ ..size, width: 2147483647, }, divider=4))
  assert_eq(wide.drag_ratio("outer", 1), Ok(2501))
  assert_eq(snap.drag_ratio("top", 1), Err(NotSplit("top")))
  assert_eq(snap.drag_ratio("missing", 1), Err(UnknownNode("missing")))
  let edited = hit_ok(
    ws.resize_ratio("inner", hit_ok(snap.drag_ratio("inner", 1))),
  )
  assert_eq(hit_ok(edited.snapshot(size, divider=4)).dividers["inner"].y, 61)
  assert_eq(hit_ok(ws.snapshot(size, divider=4)).dividers["inner"].y, 60)
  assert_true(ws.find_node("inner") is Some(Split(_, _, 5000, _, _)))
}

///|
test "snapshot promotes a visible subtree and omits hidden groups and splits" {
  let ws = hit_ok(hit_tree().close("a"))
  let size : @moondock.Size = { width: 124, height: 105, }
  let snap = hit_ok(ws.snapshot(size, divider=4))
  assert_eq(snap.groups.length(), 2)
  assert_false(snap.groups.contains("left"))
  assert_eq(snap.dividers.length(), 1)
  assert_eq(snap.dividers["inner"], { x: 0, y: 60, width: 124, height: 4, })
  assert_true(snap.hit(0, 60) is Some(Divider("inner")))
  assert_eq(snap.drag_ratio("outer", 1), Err(HiddenSplit("outer")))
  let restored = hit_ok(ws.reopen("a"))
  assert_eq(hit_ok(restored.snapshot(size, divider=4)).dividers["inner"].x, 34)
}

///|
test "zero span cannot drag; a zero-width divider cannot be hit" {
  let root : @moondock.Node = Split(
    "split",
    Horizontal,
    5000,
    hit_group("left", "a", 0),
    hit_group("right", "b", 0),
  )
  let ws = hit_ok(@moondock.Workspace::new(Some(root)))
  let full = hit_ok(ws.snapshot({ width: 4, height: 10, }, divider=4))
  assert_true(full.hit(0, 0) is Some(Divider("split")))
  assert_true(full.hit(4, 0) is None)
  assert_eq(full.drag_ratio("split", 1), Err(ZeroSpan("split")))
  let thin = hit_ok(ws.snapshot({ width: 40, height: 10, }, divider=0))
  assert_eq(thin.dividers["split"].width, 0)
  assert_true(thin.hit(20, 5) is Some(Target("right", Left)))
  assert_eq(thin.drag_ratio("split", 1), Ok(5250))
}

///|
test "empty snapshots still propagate solve errors" {
  let ws = hit_ok(@moondock.Workspace::new(None))
  let zero : @moondock.Size = { width: 0, height: 0, }
  let empty = hit_ok(ws.snapshot(zero, divider=2))
  assert_eq(empty.groups.length(), 0)
  assert_eq(empty.dividers.length(), 0)
  assert_true(empty.hit(0, 0) is None)
  assert_true(
    ws.snapshot(zero, divider=-1) is Err(Geometry(InvalidDivider(-1))),
  )
  assert_true(
    hit_tree().snapshot(zero, divider=0) is Err(Geometry(InsufficientSpace(..))),
  )
}
