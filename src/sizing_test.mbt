///|
fn[T, E] sizing_ok(value : Result[T, E]) -> T raise {
  guard value is Ok(result) else {
    fail("expected sizing operation to succeed")
  }
  result
}

///|
fn sizing_group(id : String, width : Int32, height : Int32) -> @moondock.Node {
  let tab = "\{id}-tab"
  Group(
    id,
    [{ id: tab, minimum: { width, height, }, closed: false, }],
    Some(tab),
  )
}

///|
fn sizing_rule(
  max_width? : Int32,
  max_height? : Int32,
  preferred_width? : Int32,
  preferred_height? : Int32,
  fixed_width? : Int32,
  fixed_height? : Int32,
) -> @moondock.GroupSizing {
  {
    max_width,
    max_height,
    preferred_width,
    preferred_height,
    fixed_width,
    fixed_height,
  }
}

///|
fn sizing_pair(
  left_min : Int32,
  right_min : Int32,
) -> @moondock.Workspace raise {
  sizing_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "split",
          Horizontal,
          5000,
          sizing_group("left", left_min, 20),
          sizing_group("right", right_min, 20),
        ),
      ),
    ),
  )
}

///|
test "sized snapshot without rules preserves ordinary rects, hit and drag" {
  let ws = sizing_ok(sizing_pair(30, 50).close("left-tab"))
  let size : @moondock.Size = { width: 203, height: 80, }
  let plain = sizing_ok(ws.snapshot(size, divider=6))
  let sized = sizing_ok(ws.sized_snapshot(size, divider=6, rules={}))
  assert_eq(sized.groups, plain.groups)
  assert_eq(sized.dividers, plain.dividers)
  assert_true(plain.hit(0, 30) is Some(Target("right", Left)))
  assert_true(sized.hit(0, 30) is Some(Target("right", Left)))
  assert_eq(sized.drag_ratio("split", 5), plain.drag_ratio("split", 5))
  let open = sizing_pair(30, 50)
  let plain = sizing_ok(open.snapshot(size, divider=6))
  let sized = sizing_ok(open.sized_snapshot(size, divider=6, rules={}))
  assert_eq(sized.groups, plain.groups)
  assert_eq(sized.dividers, plain.dividers)
  assert_eq(sized.drag_ratio("split", 5), plain.drag_ratio("split", 5))
}

///|
test "both capped sides leave an unhittable trailing gap and use the occupied drag span" {
  let ws = sizing_pair(70, 100)
  let size : @moondock.Size = { width: 606, height: 100, }
  let rules = {
    "left": sizing_rule(max_width=220),
    "right": sizing_rule(max_width=300),
  }
  let snap = sizing_ok(ws.sized_snapshot(size, divider=6, rules~))
  assert_eq(snap.groups["left"], { x: 0, y: 0, width: 220, height: 100, })
  assert_eq(snap.groups["right"], { x: 226, y: 0, width: 300, height: 100, })
  assert_eq(snap.dividers["split"], { x: 220, y: 0, width: 6, height: 100, })
  assert_true(snap.hit(225, 50) is Some(Divider("split")))
  assert_true(snap.hit(226, 50) is Some(Target("right", Left)))
  assert_true(snap.hit(525, 50) is Some(Target("right", Right)))
  assert_true(snap.hit(526, 50) is None)
  assert_true(snap.hit(605, 50) is None)
  assert_eq(snap.drag_ratio("split", 40), Ok(5000))
}

///|
test "a capped nested branch gives its unused span to a sibling" {
  let root : @moondock.Node = Split(
    "outer",
    Horizontal,
    8000,
    Split(
      "inner",
      Horizontal,
      2000,
      sizing_group("one", 10, 20),
      sizing_group("two", 20, 20),
    ),
    sizing_group("peer", 30, 20),
  )
  let ws = sizing_ok(@moondock.Workspace::new(Some(root)))
  let rules = {
    "one": sizing_rule(max_width=30, max_height=50),
    "two": sizing_rule(max_width=50, max_height=70),
    "peer": sizing_rule(fixed_height=45),
  }
  let snap = sizing_ok(
    ws.sized_snapshot({ width: 200, height: 100, }, divider=4, rules~),
  )
  assert_eq(snap.groups["one"], { x: 0, y: 0, width: 30, height: 50, })
  assert_eq(snap.groups["two"], { x: 34, y: 0, width: 50, height: 70, })
  assert_eq(snap.groups["peer"], { x: 88, y: 0, width: 112, height: 45, })
  assert_eq(snap.dividers["inner"], { x: 30, y: 0, width: 4, height: 70, })
  assert_eq(snap.dividers["outer"], { x: 84, y: 0, width: 4, height: 70, })
  assert_true(snap.hit(30, 69) is Some(Divider("inner")))
  assert_true(snap.hit(15, 55) is None)
  assert_true(snap.hit(100, 45) is None)
  assert_true(snap.hit(85, 70) is None)
}

///|
test "fixed sizes are hard constraints and fail one pixel below the required span" {
  let ws = sizing_pair(70, 180)
  let rules = { "left": sizing_rule(fixed_width=220) }
  let size : @moondock.Size = { width: 406, height: 100, }
  let fit = sizing_ok(ws.sized_snapshot(size, divider=6, rules~))
  assert_eq(fit.groups["left"].width, 220)
  assert_eq(fit.groups["right"].width, 180)
  assert_true(
    ws.sized_snapshot({ ..size, width: 405, }, divider=6, rules~) is Err(error) &&
    error.contains("406") &&
    error.contains("405"),
  )
  for
    rule in [
      sizing_rule(fixed_width=69),
      sizing_rule(max_width=200, fixed_width=220),
      sizing_rule(max_width=69),
    ] {
    assert_true(
      ws.sized_snapshot(size, divider=6, rules={ "left": rule }) is Err(error) &&
      error.contains("left") &&
      error.contains("width"),
    )
  }
  assert_true(
    ws.sized_snapshot(size, divider=6, rules={
      "right": sizing_rule(fixed_height=101),
    })
    is Err(error) &&
    error.contains("101"),
  )
}

///|
test "two preferred widths share surplus or shortage and drag stays reversible" {
  let ws = sizing_pair(20, 20)
  let rules = {
    "left": sizing_rule(preferred_width=80),
    "right": sizing_rule(preferred_width=120),
  }
  let size : @moondock.Size = { width: 246, height: 100, }
  let snap = sizing_ok(ws.sized_snapshot(size, divider=6, rules~))
  assert_eq(snap.groups["left"].width, 100)
  assert_eq(snap.groups["right"].width, 140)
  let bp = sizing_ok(snap.drag_ratio("split", 20))
  let resized = sizing_ok(ws.resize_ratio("split", bp))
  let moved = sizing_ok(resized.sized_snapshot(size, divider=6, rules~))
  assert_eq(moved.dividers["split"].x, 120)
  assert_true(moved.hit(120, 40) is Some(Divider("split")))
  assert_eq(
    sizing_ok(ws.sized_snapshot(size, divider=6, rules~)).dividers["split"].x,
    100,
  )
  let small = sizing_ok(
    ws.sized_snapshot({ ..size, width: 166, }, divider=6, rules~),
  )
  assert_eq(small.groups["left"].width, 60)
  assert_eq(small.groups["right"].width, 100)
  let tiny = sizing_ok(
    ws.sized_snapshot({ ..size, width: 56, }, divider=6, rules~),
  )
  assert_eq(tiny.groups["left"].width, 20)
  assert_eq(tiny.groups["right"].width, 30)
}

///|
test "sizing respects zero capacity and large spans without wrapping" {
  let ws = sizing_pair(0, 0)
  let limit : Int32 = 2147483647
  let size : @moondock.Size = { width: limit, height: 30, }
  let rules = { "left": sizing_rule(max_width=0) }
  let snap = sizing_ok(ws.sized_snapshot(size, divider=6, rules~))
  assert_eq(snap.groups["left"].width, 0)
  assert_eq(snap.groups["right"].width, limit - 6)
  assert_true(snap.hit(0, 10) is Some(Divider("split")))
  assert_true(snap.hit(limit - 1, 10) is Some(Target("right", Right)))
  let wide_rules = {
    "left": sizing_rule(max_width=limit),
    "right": sizing_rule(max_width=limit),
  }
  let wide = sizing_ok(ws.sized_snapshot(size, divider=6, rules=wide_rules))
  assert_eq(
    wide.groups["left"].width.to_int64() +
    wide.groups["right"].width.to_int64() +
    6L,
    limit.to_int64(),
  )
  let zero_rules = {
    "left": sizing_rule(max_width=0),
    "right": sizing_rule(fixed_width=0),
  }
  let zero = sizing_ok(ws.sized_snapshot(size, divider=6, rules=zero_rules))
  assert_eq(zero.drag_ratio("split", 1), Err(ZeroSpan("split")))
  assert_true(zero.hit(6, 10) is None)
  assert_true(
    ws.sized_snapshot(size, divider=6, rules={
      "left": sizing_rule(fixed_width=limit),
    })
    is Err(_),
  )
}

///|
test "mixed axes leave cross-axis gaps and keep the inner drag local" {
  let root : @moondock.Node = Split(
    "outer",
    Horizontal,
    5000,
    sizing_group("sidebar", 10, 20),
    Split(
      "inner",
      Vertical,
      5000,
      sizing_group("top", 10, 20),
      sizing_group("bottom", 20, 20),
    ),
  )
  let ws = sizing_ok(@moondock.Workspace::new(Some(root)))
  let rules = {
    "sidebar": sizing_rule(max_width=60),
    "top": sizing_rule(max_width=90, preferred_height=80),
    "bottom": sizing_rule(),
    "stale": sizing_rule(fixed_width=0, max_width=-1),
  }
  let size : @moondock.Size = { width: 200, height: 200, }
  let snap = sizing_ok(ws.sized_snapshot(size, divider=4, rules~))
  assert_eq(snap.groups["top"], { x: 64, y: 0, width: 90, height: 80, })
  assert_eq(snap.groups["bottom"], { x: 64, y: 84, width: 136, height: 116, })
  assert_eq(snap.dividers["inner"], { x: 64, y: 80, width: 136, height: 4, })
  assert_true(snap.hit(180, 79) is None)
  assert_true(snap.hit(180, 80) is Some(Divider("inner")))
  let bp = sizing_ok(snap.drag_ratio("inner", -20))
  let resized = sizing_ok(ws.resize_ratio("inner", bp))
  let moved = sizing_ok(resized.sized_snapshot(size, divider=4, rules~))
  assert_eq(moved.dividers["inner"], { x: 64, y: 60, width: 136, height: 4, })
  assert_eq(moved.dividers["outer"], snap.dividers["outer"])
}

///|
test "adaptive folding and restoration count the inspector's fixed 200px width" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    2050,
    sizing_group("explorer", 145, 110),
    Split(
      "main",
      Horizontal,
      7650,
      Split(
        "editor-terminal",
        Vertical,
        6800,
        sizing_group("editor", 260, 165),
        sizing_group("terminal", 190, 88),
      ),
      sizing_group("inspector", 155, 120),
    ),
  )
  let workspace = sizing_ok(@moondock.Workspace::new(Some(root)))
  let saved = workspace.save_json()
  let priorities = { "inspector": 10, "terminal": 30, "explorer": 45 }
  let rules = { "inspector": sizing_rule(fixed_width=200) }
  let exact : @moondock.Size = { width: 617, height: 320, }
  let full = sizing_ok(
    workspace.adapt(
      exact,
      divider=6,
      priorities~,
      previous=[],
      margin=16,
      rules~,
    ),
  )
  assert_eq(full.required, { width: 617, height: 259, })
  assert_eq(full.minimum, full.required)
  assert_eq(full.hidden, [])
  assert_eq(full.rects["inspector-tab"].width, 200)
  let narrow = sizing_ok(
    workspace.adapt(
      { ..exact, width: 616, },
      divider=6,
      priorities~,
      previous=[],
      margin=16,
      rules~,
    ),
  )
  assert_eq(narrow.required, full.required)
  assert_eq(narrow.minimum, { width: 411, height: 259, })
  assert_eq(narrow.hidden, ["inspector"])
  assert_eq(narrow.restoration["inspector"], { width: 633, height: 259, })
  let previous = narrow.hidden
  let below = sizing_ok(
    workspace.adapt(
      { ..exact, width: 632, },
      divider=6,
      priorities~,
      previous~,
      margin=16,
      rules~,
    ),
  )
  assert_eq(below.hidden, previous)
  let size : @moondock.Size = { ..exact, width: 633, }
  let restored = sizing_ok(
    workspace.adapt(size, divider=6, priorities~, previous~, margin=16, rules~),
  )
  assert_eq(restored.hidden, [])
  let snapshot = sizing_ok(
    restored.visible.sized_snapshot(size, divider=6, rules~),
  )
  assert_eq(restored.rects["inspector-tab"], snapshot.groups["inspector"])
  guard restored.visible.find_tab("inspector-tab") is Some(tab) else {
    fail("missing original tab")
  }
  assert_eq(tab.minimum, { width: 155, height: 120, })
  assert_eq(workspace.save_json(), saved)
}

///|
test "adaptive sizing validates auto-hidden groups and defers manual exclusions" {
  let workspace = sizing_pair(40, 50)
  let size : @moondock.Size = { width: 50, height: 30, }
  let priorities = { "left": 1 }
  for
    rule in [
      sizing_rule(fixed_width=39),
      sizing_rule(max_width=39),
      sizing_rule(max_width=50, fixed_width=2147483647),
    ] {
    let rules = { "left": rule }
    for previous in [[], ["left"]] {
      assert_true(
        workspace.adapt(
          size,
          divider=6,
          priorities~,
          previous~,
          margin=16,
          rules~,
        )
        is Err(Sizing(message)) &&
        message.contains("left") &&
        message.contains("width"),
      )
    }
    let manual = sizing_ok(
      workspace.adapt(
        size,
        divider=6,
        priorities~,
        previous=["left"],
        margin=16,
        manual=["left"],
        rules~,
      ),
    )
    assert_eq(manual.hidden, [])
    assert_eq(manual.required, { width: 96, height: 20, })
    assert_false(manual.rects.contains("left-tab"))
    assert_true(manual.restoration.is_empty())
  }
  let rules = { "left": sizing_rule(fixed_width=100) }
  let manual = sizing_ok(
    workspace.adapt(
      size,
      divider=6,
      priorities~,
      previous=[],
      margin=16,
      manual=["left"],
      rules~,
    ),
  )
  assert_eq(manual.required, { width: 156, height: 20, })
  assert_eq(manual.minimum, { width: 50, height: 20, })
}

///|
test "adaptive dock can move a source with zero ordinary width but fixed visible width" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    0,
    Group(
      "left",
      [
        { id: "move", minimum: { width: 0, height: 20, }, closed: false, },
        { id: "stay", minimum: { width: 0, height: 20, }, closed: false, },
      ],
      Some("move"),
    ),
    sizing_group("right", 100, 20),
  )
  let workspace = sizing_ok(@moondock.Workspace::new(Some(root)))
  let saved = workspace.save_json()
  let size : @moondock.Size = { width: 330, height: 100, }
  let request : @moondock.DockRequest = {
    tab_id: "move",
    target_group: "right",
    zone: Center,
    new_ids: None,
  }
  assert_true(
    workspace.preview_adaptive_dock(
      request,
      size,
      divider=6,
      priorities={},
      previous=[],
      margin=16,
    )
    is Err(HiddenGroup("left")),
  )
  let rules = {
    "left": sizing_rule(fixed_width=150),
    "right": sizing_rule(max_height=60),
  }
  let (plan, view) = sizing_ok(
    workspace.preview_adaptive_dock(
      request,
      size,
      divider=6,
      priorities={},
      previous=[],
      margin=16,
      rules~,
    ),
  )
  assert_eq(view.rects["stay"].width, 150)
  assert_eq(plan.rect(), { x: 156, y: 0, width: 174, height: 60, })
  assert_eq(view.rects["move"], plan.rect())
  assert_eq(workspace.save_json(), saved)
}
