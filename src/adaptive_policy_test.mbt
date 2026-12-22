///|
fn[T] adapt_policy_ok(result : Result[T, @moondock.WorkspaceError]) -> T raise {
  guard result is Ok(value) else { fail("expected successful adaptation") }
  value
}

///|
fn policy_leaf(
  id : String,
  tab : String,
  width : Int32,
  height : Int32,
) -> @moondock.Node {
  Group(
    id,
    [{ id: tab, minimum: { width, height, }, closed: false, }],
    Some(tab),
  )
}

///|
test "adapt keeps manually hidden open groups out of automatic history" {
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    policy_leaf("editor", "main-tab", 100, 50),
    Split(
      "side",
      Horizontal,
      5000,
      policy_leaf("manual", "manual-tab", 200, 60),
      Split(
        "tools",
        Horizontal,
        5000,
        policy_leaf("auto", "auto-tab", 30, 40),
        Split(
          "end",
          Horizontal,
          5000,
          policy_leaf("protected", "pin-tab", 20, 55),
          Group(
            "closed",
            [
              {
                id: "closed-tab",
                minimum: { width: 500, height: 500, },
                closed: true,
              },
            ],
            None,
          ),
        ),
      ),
    ),
  )
  let ws = adapt_policy_ok(@moondock.Workspace::new(Some(root)))
  let saved = ws.save_json()
  let priorities = { "auto": 1, "manual": 2, "closed": 3 }
  let manual = [
    "manual", "protected", "manual", "closed", "stale", "root", "auto-tab",
  ]
  let required : @moondock.Size = { width: 362, height: 60, }
  let narrow = adapt_policy_ok(
    ws.adapt(
      { width: 149, height: 50, },
      divider=4,
      priorities~,
      previous=["auto", "manual", "protected", "closed", "stale"],
      margin=16,
      manual~,
    ),
  )
  assert_eq(narrow.hidden, ["auto"])
  assert_eq(narrow.required, required)
  assert_eq(narrow.minimum, { width: 100, height: 50, })
  assert_eq(narrow.restoration, { "auto": { width: 150, height: 50, } })
  let restored = adapt_policy_ok(
    ws.adapt(
      { width: 150, height: 50, },
      divider=4,
      priorities~,
      previous=narrow.hidden,
      margin=16,
      manual~,
    ),
  )
  assert_eq(restored.hidden, [])
  assert_true(restored.restoration.is_empty())
  assert_true(restored.rects.contains("auto-tab"))
  let wide = adapt_policy_ok(
    ws.adapt(
      required,
      divider=4,
      priorities~,
      previous=restored.hidden,
      margin=16,
      manual~,
    ),
  )
  assert_eq(wide.hidden, [])
  assert_true(wide.restoration.is_empty())
  assert_true(wide.visible.find_node("manual") is None)
  assert_true(wide.visible.find_node("protected") is None)
  let explicit_show = adapt_policy_ok(
    ws.adapt(required, divider=4, priorities~, previous=wide.hidden, margin=16),
  )
  assert_true(explicit_show.rects.contains("manual-tab"))
  assert_true(explicit_show.rects.contains("pin-tab"))
  assert_eq(ws.save_json(), saved)
}

///|
test "adapt reports one-group restore thresholds against the final visible layout" {
  let root : @moondock.Node = Split(
    "root",
    Vertical,
    5000,
    Split(
      "row",
      Horizontal,
      5000,
      policy_leaf("editor", "main-tab", 100, 50),
      Split(
        "side",
        Horizontal,
        5000,
        policy_leaf("low", "low-tab", 20, 40),
        policy_leaf("high", "high-tab", 34, 40),
      ),
    ),
    policy_leaf("bottom", "bottom-tab", 60, 30),
  )
  let ws = adapt_policy_ok(@moondock.Workspace::new(Some(root)))
  let priorities = { "low": 1, "high": 2, "bottom": 3 }
  let layout = adapt_policy_ok(
    ws.adapt(
      { width: 150, height: 99, },
      divider=4,
      priorities~,
      previous=["low", "high", "bottom"],
      margin=16,
    ),
  )
  assert_eq(layout.hidden, ["high", "bottom"])
  assert_eq(layout.minimum, { width: 124, height: 50, })
  // 'low' was restored after both failed trials. Its width must be included
  // in both hints, and only the axis each restoration grows gets extra slack.
  assert_eq(layout.restoration, {
    "high": { width: 178, height: 50, },
    "bottom": { width: 124, height: 100, },
  })
  let previous = layout.hidden
  let below = adapt_policy_ok(
    ws.adapt(
      { width: 177, height: 99, },
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(below.hidden, previous)
  let width_fit = adapt_policy_ok(
    ws.adapt(
      layout.restoration["high"],
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(width_fit.hidden, ["bottom"])
  let height_fit = adapt_policy_ok(
    ws.adapt(
      layout.restoration["bottom"],
      divider=4,
      priorities~,
      previous~,
      margin=16,
    ),
  )
  assert_eq(height_fit.hidden, ["high"])
}

///|
test "adapt omits only unrepresentable restore thresholds and leaves unchanged axes alone" {
  let limit : Int32 = 2147483647
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    5000,
    policy_leaf("editor", "main-tab", 10, limit),
    Split(
      "side",
      Horizontal,
      5000,
      policy_leaf("huge", "huge-tab", limit - 13, 5),
      policy_leaf("small", "small-tab", 2, 5),
    ),
  )
  let ws = adapt_policy_ok(@moondock.Workspace::new(Some(root)))
  let priorities = { "small": 1, "huge": 2 }
  for margin in [-5, 0, 3, 4] {
    let layout = adapt_policy_ok(
      ws.adapt(
        { width: 10, height: limit, },
        divider=0,
        priorities~,
        previous=[],
        margin~,
      ),
    )
    assert_eq(layout.required, { width: limit - 1, height: limit, })
    assert_eq(layout.hidden, ["small", "huge"])
    assert_eq(layout.restoration["small"], {
      width: 12 + margin.max(0),
      height: limit,
    })
    if margin == 4 {
      assert_false(layout.restoration.contains("huge"))
    } else {
      assert_eq(layout.restoration["huge"], {
        width: limit - 3 + margin.max(0),
        height: limit,
      })
    }
  }
}

///|
test "fixed sizing folds agree with equivalent explicit minima across resizes and stale history" {
  let ws = adapt_policy_ok(
    @moondock.Workspace::new(
      Some(
        Split(
          "root",
          Horizontal,
          5500,
          Split(
            "l",
            Vertical,
            5000,
            policy_leaf("a", "A", 0, 0),
            policy_leaf("b", "B", 40, 30),
          ),
          Split(
            "r",
            Vertical,
            4000,
            policy_leaf("c", "C", 60, 10),
            policy_leaf("d", "D", 20, 50),
          ),
        ),
      ),
    ),
  )
  let priorities = { "a": 1, "b": 0, "c": 1, "d": 2 }
  // Equivalent explicit minima use the ordinary measurement path. Pin only
  // the lower bound in the oracle: fixed rules may change final allocation.
  let explicit = adapt_policy_ok(
    ws.set_minimum("B", { width: 54, height: 30, }),
  )
  let rule : @moondock.GroupSizing = {
    max_width: Some(60),
    max_height: None,
    fixed_width: Some(54),
    fixed_height: None,
    preferred_width: None,
    preferred_height: Some(40),
  }
  // Without effective constraints, both allocation paths must agree.
  let neutral : @moondock.GroupSizing = {
    max_width: None,
    max_height: None,
    fixed_width: None,
    fixed_height: None,
    preferred_width: None,
    preferred_height: None,
  }
  for manual in [[], ["c"]] {
    let mut previous = ["d", "missing", "a"]
    for width in [110, 38, 4, 40, 80, 103, 104, 120] {
      for height in [75, 24, 10, 60, 97] {
        let size : @moondock.Size = { width, height, }
        let plain = adapt_policy_ok(
          ws.adapt(size, divider=4, priorities~, previous~, margin=5, manual~),
        )
        let sized = adapt_policy_ok(
          ws.adapt(size, divider=4, priorities~, previous~, margin=5, manual~, rules={
            "unused": neutral,
          }),
        )
        assert_eq(plain.rects, sized.rects)
        assert_eq(plain.restoration, sized.restoration)
        assert_eq(plain.hidden, sized.hidden)
        assert_true(plain.visible.same_layout(sized.visible))
        let fast = adapt_policy_ok(
          explicit.adapt(
            size,
            divider=4,
            priorities~,
            previous~,
            margin=5,
            manual~,
          ),
        )
        let full = adapt_policy_ok(
          ws.adapt(size, divider=4, priorities~, previous~, margin=5, manual~, rules={
            "b": rule,
          }),
        )
        assert_eq(fast.hidden, full.hidden)
        assert_eq(fast.minimum, full.minimum)
        assert_eq(fast.required, full.required)
        assert_eq(fast.restoration, full.restoration)
        assert_eq(fast.rects.length(), full.rects.length())
        previous = fast.hidden
      }
    }
  }
}
