///|
fn[T] adapt_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  guard result is Ok(value) else {
    fail("expected successful adaptation or edit")
  }
  value
}

///|
fn adapt_leaf(
  group : String,
  tab : String,
  width : Int32,
  height : Int32,
) -> @moondock.Node {
  Group(
    group,
    [{ id: tab, minimum: { width, height, }, closed: false, }],
    Some(tab),
  )
}

///|
fn adapt_fixture() -> @moondock.Workspace raise {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    adapt_leaf("main", "editor", 100, 50),
    Split(
      "side",
      Horizontal,
      5000,
      adapt_leaf("low", "explorer", 20, 40),
      adapt_leaf("high", "inspector", 30, 45),
    ),
  )
  adapt_ok(@moondock.Workspace::new(Some(root)))
}

///|
test "adapt folds the lowest priority first at the exact geometry boundary" {
  let ws = adapt_fixture()
  let priorities = { "low": -10, "high": 80 }
  let required : @moondock.Size = { width: 158, height: 50, }
  let full = adapt_ok(
    ws.adapt(required, divider=4, priorities~, previous=[], margin=16),
  )
  assert_eq(full.required, required)
  assert_eq(full.minimum, required)
  assert_eq(full.hidden, [])
  assert_eq(full.rects, adapt_ok(ws.solve(required, divider=4)))

  let available : @moondock.Size = { width: 134, height: 50, }
  let fit = adapt_ok(
    ws.adapt(available, divider=4, priorities~, previous=[], margin=16),
  )
  assert_eq(fit.hidden, ["low"])
  assert_eq(fit.required, required)
  assert_eq(fit.minimum, available)
  assert_eq(fit.rects["editor"], { x: 0, y: 0, width: 100, height: 50, })
  assert_eq(fit.rects["inspector"], { x: 104, y: 0, width: 30, height: 50, })
  assert_false(fit.rects.contains("explorer"))
  assert_true(fit.visible.find_node("low") is None)
  assert_true(fit.visible.find_node("side") is None)
  assert_true(fit.visible.find_node("high") is Some(Group(_, _, _)))
  assert_eq(fit.visible.solve(available, divider=4), Ok(fit.rects))
  assert_true(ws.find_tab("explorer") is Some({ closed: false, .. }))
  assert_true(ws.find_node("side") is Some(Split(_, _, _, _, _)))
}

///|
test "adapt protects unlisted groups and reports the best attainable minimum" {
  let ws = adapt_fixture()
  let available : @moondock.Size = { width: 99, height: 50, }
  let required : @moondock.Size = { width: 100, height: 50, }
  assert_true(
    ws.adapt(
      available,
      divider=4,
      priorities={ "low": 1, "high": 2 },
      previous=["main"],
      margin=16,
    )
    is Err(Geometry(InsufficientSpace(required=r, available=a))) &&
    r == required &&
    a == available,
  )
  // Stable ties: even though 'high' is later in the tree, its ID folds first.
  let tied = adapt_ok(
    ws.adapt(
      { width: 134, height: 50, },
      divider=4,
      priorities={ "low": 1, "high": 1 },
      previous=[],
      margin=16,
    ),
  )
  assert_eq(tied.hidden, ["high"])
}

///|
test "adapt tries previous groups by descending priority with axis-specific slack" {
  let ws = adapt_fixture()
  let priorities = { "low": 1, "high": 2 }
  let shrunk = adapt_ok(
    ws.adapt(
      { width: 100, height: 50, },
      divider=4,
      priorities~,
      previous=[],
      margin=16,
    ),
  )
  assert_eq(shrunk.hidden, ["low", "high"])
  let previous = ["low", "high", "low", "stale", "main"]
  let below = adapt_ok(
    ws.adapt(
      { width: 139, height: 50, },
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(below.hidden, shrunk.hidden)
  let restored = adapt_ok(
    ws.adapt(
      { width: 150, height: 50, },
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(restored.hidden, ["low"])
  // Width gains a minimum of 34; height was already 50 and needs no extra slack.
  assert_eq(restored.minimum, { width: 134, height: 50, })
  assert_true(restored.rects.contains("inspector"))
  assert_false(restored.rects.contains("explorer"))
  let full = adapt_ok(
    ws.adapt(
      { width: 174, height: 50, },
      divider=4,
      priorities~,
      previous=restored.hidden,
      margin=16,
    ),
  )
  assert_eq(full.hidden, [])
  assert_eq(full.minimum, full.required)
}

///|
test "adapt applies the restoration margin on height without requiring width slack" {
  let root : @moondock.Node = Split(
    "root",
    Vertical,
    5000,
    adapt_leaf("main", "editor", 60, 100),
    adapt_leaf("bottom", "terminal", 30, 20),
  )
  let ws = adapt_ok(@moondock.Workspace::new(Some(root)))
  let priorities = { "bottom": 1 }
  let previous = ["bottom"]
  let just_short = adapt_ok(
    ws.adapt(
      { width: 60, height: 139, },
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(just_short.hidden, previous)
  let restored = adapt_ok(
    ws.adapt(
      { width: 60, height: 140, },
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(restored.hidden, [])
  assert_eq(restored.minimum, { width: 60, height: 124, })
  let no_margin = adapt_ok(
    ws.adapt(
      { width: 60, height: 124, },
      divider=4,
      priorities~,
      previous~,
      margin=0,
    ),
  )
  assert_eq(no_margin.hidden, [])
}

///|
test "adapt does not revive closed tabs and supports an empty projection" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    adapt_leaf("group", "open", 30, 20),
    Group(
      "closed-group",
      [{ id: "closed", minimum: { width: 500, height: 500, }, closed: true, }],
      None,
    ),
  )
  let ws = adapt_ok(@moondock.Workspace::new(Some(root)))
  let priorities = { "group": 1, "closed-group": 2 }
  let zero : @moondock.Size = { width: 0, height: 0, }
  let tiny = adapt_ok(
    ws.adapt(zero, divider=4, priorities~, previous=["closed-group"], margin=16),
  )
  assert_eq(tiny.hidden, ["group"])
  assert_eq(tiny.required, { width: 30, height: 20, })
  assert_eq(tiny.minimum, zero)
  assert_true(tiny.rects.is_empty())
  assert_true(tiny.visible.normalize() is None)

  let back = adapt_ok(
    ws.adapt(
      { width: 46, height: 36, },
      divider=4,
      priorities~,
      previous=tiny.hidden,
      margin=16,
    ),
  )
  assert_eq(back.hidden, [])
  assert_eq(back.rects.length(), 1)
  assert_true(back.rects.contains("open"))
  assert_true(back.visible.find_node("closed-group") is None)
  assert_true(ws.find_tab("closed") is Some({ closed: true, .. }))

  let closed = adapt_ok(ws.close("open"))
  let all_closed = adapt_ok(
    closed.adapt(
      zero,
      divider=4,
      priorities~,
      previous=["group", "closed-group"],
      margin=16,
    ),
  )
  assert_eq(all_closed.hidden, [])
  assert_eq(all_closed.required, zero)
  assert_eq(all_closed.minimum, zero)
  assert_true(all_closed.rects.is_empty())
  assert_true(
    closed.adapt(zero, divider=-1, priorities~, previous=[], margin=16)
    is Err(Geometry(InvalidDivider(-1))),
  )
  assert_true(
    closed.adapt(
      { width: -1, height: 0, },
      divider=0,
      priorities~,
      previous=[],
      margin=16,
    )
    is Err(Geometry(InvalidSize(_))),
  )
}

///|
test "set_minimum updates open and closed tabs without mutating the old workspace" {
  let root : @moondock.Node = Group(
    "group",
    [
      { id: "active", minimum: { width: 10, height: 10, }, closed: false, },
      { id: "inactive", minimum: { width: 20, height: 8, }, closed: false, },
      { id: "closed", minimum: { width: 1, height: 1, }, closed: true, },
    ],
    Some("active"),
  )
  let ws = adapt_ok(@moondock.Workspace::new(Some(root)))
  let larger = adapt_ok(ws.set_minimum("inactive", { width: 80, height: 16, }))
  let updated = adapt_ok(
    larger.set_minimum("closed", { width: 90, height: 100, }),
  )
  let large : @moondock.Size = { width: 100, height: 100, }
  let priorities : Map[String, Int32] = Map([])
  let fit = adapt_ok(
    updated.adapt(large, divider=0, priorities~, previous=[], margin=16),
  )
  assert_eq(fit.required, { width: 80, height: 16, })
  assert_true(fit.rects.contains("active"))
  assert_true(updated.find_tab("closed") is Some({ closed: true, .. }))
  let reopened = adapt_ok(updated.reopen("closed"))
  let fit = adapt_ok(
    reopened.adapt(large, divider=0, priorities~, previous=[], margin=16),
  )
  assert_eq(fit.required, { width: 90, height: 100, })
  assert_true(fit.rects.contains("closed"))
  let original = adapt_ok(
    ws.adapt(large, divider=0, priorities~, previous=[], margin=16),
  )
  assert_eq(original.required, { width: 20, height: 10, })
  assert_true(ws.set_minimum("missing", large) is Err(UnknownTab("missing")))
  assert_true(
    ws.set_minimum("active", { width: 0, height: -1, })
    is Err(Geometry(InvalidSize(_))),
  )
}

///|
fn assert_adapt_steady(
  ws : @moondock.Workspace,
  size : @moondock.Size,
  divider~ : Int32,
  priorities~ : Map[String, Int32],
  margin~ : Int32,
  first : @moondock.Adapted,
) -> Unit raise {
  let again = adapt_ok(
    ws.adapt(size, divider~, priorities~, previous=first.hidden, margin~),
  )
  assert_eq(again.hidden, first.hidden)
  assert_eq(again.required, first.required)
  assert_eq(again.minimum, first.minimum)
  assert_eq(again.rects, first.rects)
  assert_eq(again.visible.save_json(), first.visible.save_json())
}

///|
test "adapt restores a newly folded terminal on the first pass at width 400" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    2050,
    adapt_leaf("explorer-group", "explorer", 145, 110),
    Split(
      "main",
      Horizontal,
      7650,
      Split(
        "editor-split",
        Vertical,
        6800,
        adapt_leaf("editor-group", "editor", 260, 165),
        adapt_leaf("terminal-group", "terminal", 190, 88),
      ),
      adapt_leaf("inspector-group", "inspector", 155, 120),
    ),
  )
  let ws = adapt_ok(@moondock.Workspace::new(Some(root)))
  let priorities = {
    "explorer-group": 45,
    "terminal-group": 30,
    "inspector-group": 10,
  }
  // The terminal raises only height: 165 + 6 + 88 = 259, plus 16px slack.
  for height in [274, 275, 320] {
    let size : @moondock.Size = { width: 400, height, }
    let fit = adapt_ok(
      ws.adapt(size, divider=6, priorities~, previous=[], margin=16),
    )
    assert_adapt_steady(ws, size, divider=6, priorities~, margin=16, fit)
    if height == 274 {
      assert_eq(fit.hidden, [
        "inspector-group", "terminal-group", "explorer-group",
      ])
      assert_false(fit.rects.contains("terminal"))
    } else {
      assert_eq(fit.hidden, ["inspector-group", "explorer-group"])
      assert_eq(fit.minimum, { width: 260, height: 259, })
      assert_true(fit.rects.contains("terminal"))
    }
  }
}

///|
test "adapt retries previous and newly folded groups in one priority order" {
  let ws = adapt_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "root",
          Horizontal,
          5000,
          adapt_leaf("main", "editor", 100, 50),
          Split(
            "side",
            Horizontal,
            5000,
            adapt_leaf("old", "explorer", 20, 40),
            Split(
              "tools",
              Horizontal,
              5000,
              adapt_leaf("new", "terminal", 30, 40),
              adapt_leaf("wide", "inspector", 100, 40),
            ),
          ),
        ),
      ),
    ),
  )
  let priorities = { "old": 1, "new": 2, "wide": 3 }
  let size : @moondock.Size = { width: 150, height: 50, }
  let fit = adapt_ok(
    ws.adapt(size, divider=4, priorities~, previous=["old"], margin=16),
  )
  // The highest priority cannot fit; 'new' takes the slack before 'old'.
  assert_eq(fit.hidden, ["old", "wide"])
  assert_eq(fit.minimum, { width: 134, height: 50, })
  assert_true(fit.rects.contains("terminal"))
  assert_adapt_steady(ws, size, divider=4, priorities~, margin=16, fit)
}

///|
test "adapt stays steady after a higher-priority restore fails only its margin" {
  let ws = adapt_fixture()
  let priorities = { "low": 1, "high": 2 }
  let size : @moondock.Size = { width: 145, height: 50, }
  let fit = adapt_ok(
    ws.adapt(size, divider=4, priorities~, previous=["low", "high"], margin=16),
  )
  // 'high' fits at 134px but has only 11px slack. Restoring 'low' later in
  // the same pass increases the current minimum without making 'high' viable.
  assert_eq(fit.hidden, ["high"])
  assert_eq(fit.minimum, { width: 124, height: 50, })
  assert_adapt_steady(ws, size, divider=4, priorities~, margin=16, fit)
}
