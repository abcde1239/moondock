///|
fn adaptive_dock_fixture() -> @moondock.Workspace raise {
  fn tab(id : String, width : Int32, closed : Bool) -> @moondock.Tab {
    { id, minimum: { width, height: 30, }, closed, }
  }

  let root : @moondock.Node = Split(
    "outer",
    Horizontal,
    5000,
    Group("inspector", [tab("inspect", 100, false)], Some("inspect")),
    Split(
      "inner",
      Vertical,
      5000,
      Group(
        "editor",
        [
          tab("edit", 130, false),
          tab("notes", 80, false),
          tab("closed", 400, true),
        ],
        Some("edit"),
      ),
      Group("terminal", [tab("term", 130, false)], Some("term")),
    ),
  )
  guard @moondock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid adaptive docking fixture")
  }
  workspace
}

///|
test "adaptive edge dock fits a folded projection and keeps the original tree intact" {
  let workspace = adaptive_dock_fixture()
  let saved = workspace.save_json()
  let size : @moondock.Size = { width: 180, height: 100, }
  let request : @moondock.DockRequest = {
    tab_id: "term",
    target_group: "editor",
    zone: Bottom,
    new_ids: Some(("docked-split", "docked")),
  }
  assert_true(
    workspace.preview_dock(request, size, divider=6)
    is Err(Geometry(InsufficientSpace(..))),
  )
  guard workspace.preview_adaptive_dock(
      request,
      size,
      divider=6,
      priorities={ "inspector": 0 },
      previous=["inspector"],
      margin=16,
    )
    is Ok((plan, adapted)) else {
    fail("edge dock should fit without the inspector")
  }
  assert_eq(workspace.save_json(), saved)
  assert_eq(adapted.hidden, ["inspector"])
  assert_true(adapted.visible.find_node("inspector") is None)
  let candidate = plan.commit()
  assert_true(candidate.find_node("inspector") is Some(Group(_, _, _)))
  assert_true(candidate.find_node("terminal") is None)
  assert_true(candidate.find_node("editor") is Some(Group(_, _, _)))
  assert_true(candidate.find_node("docked") is Some(Group(_, _, Some("term"))))
  let expected : @moondock.Rect = { x: 0, y: 53, width: 180, height: 47, }
  assert_eq(plan.rect(), expected)
  assert_eq(adapted.rects["term"], plan.rect())
}

///|
test "adaptive dock rejects hidden endpoints and insufficient candidates without edits" {
  let workspace = adaptive_dock_fixture()
  let saved = workspace.save_json()
  let size : @moondock.Size = { width: 180, height: 100, }
  let request : @moondock.DockRequest = {
    tab_id: "term",
    target_group: "editor",
    zone: Bottom,
    new_ids: Some(("docked-split", "docked")),
  }
  let cases : Array[(@moondock.DockRequest, Array[String], String)] = [
    ({ ..request, tab_id: "inspect", }, [], "inspector"),
    ({ ..request, target_group: "inspector", }, [], "inspector"),
    (request, ["terminal"], "terminal"),
    (request, ["docked"], "docked"),
  ]
  for entry in cases {
    let (request, manual, expected_hidden) = entry
    guard workspace.preview_adaptive_dock(
        request,
        size,
        divider=6,
        priorities={ "inspector": 0 },
        previous=[],
        margin=16,
        manual~,
      )
      is Err(HiddenGroup(id)) else {
      fail("expected a hidden endpoint error for \{expected_hidden}")
    }
    assert_eq(id, expected_hidden)
    assert_eq(workspace.save_json(), saved)
  }
  assert_true(
    workspace.preview_adaptive_dock(
      { ..request, zone: Right, },
      size,
      divider=6,
      priorities={ "inspector": 0 },
      previous=[],
      margin=16,
    )
    is Err(Geometry(InsufficientSpace(..))),
  )
  assert_eq(workspace.save_json(), saved)
}

///|
test "manual folding allows an inactive open tab to dock without losing closed tabs" {
  let workspace = adaptive_dock_fixture()
  let request : @moondock.DockRequest = {
    tab_id: "notes",
    target_group: "terminal",
    zone: Center,
    new_ids: None,
  }
  guard workspace.preview_adaptive_dock(
      request,
      { width: 180, height: 100, },
      divider=6,
      priorities={},
      previous=[],
      margin=16,
      manual=["inspector"],
    )
    is Ok((plan, adapted)) else {
    fail("inactive open tabs can dock from visible groups")
  }
  assert_eq(adapted.hidden, [])
  assert_true(adapted.visible.find_node("inspector") is None)
  let candidate = plan.commit()
  assert_true(candidate.find_node("inspector") is Some(Group(_, _, _)))
  guard candidate.find_node("editor") is Some(Group(_, tabs, Some("edit"))) else {
    fail("source group lost its active tab")
  }
  assert_eq(tabs.map(tab => tab.id), ["edit", "closed"])
  assert_true(tabs[1].closed)
  assert_eq(adapted.rects["notes"], plan.rect())
}

///|
fn zero_min_dock_tab(id : String) -> @moondock.Tab {
  { id, minimum: { width: 0, height: 0, }, closed: false, }
}

///|
test "adaptive dock rejects a zero-area source or target in the current projection" {
  let cases : Array[(@moondock.Axis, @moondock.Size)] = [
    (Horizontal, { width: 12, height: 20, }),
    (Vertical, { width: 20, height: 12, }),
  ]
  for entry in cases {
    let (axis, size) = entry
    let root : @moondock.Node = Split(
      "split",
      axis,
      0,
      Group("empty", [zero_min_dock_tab("empty-tab")], Some("empty-tab")),
      Group("shown", [zero_min_dock_tab("shown-tab")], Some("shown-tab")),
    )
    guard @moondock.Workspace::new(Some(root)) is Ok(workspace) else {
      fail("invalid fixture")
    }
    let saved = workspace.save_json()
    let requests : Array[@moondock.DockRequest] = [
      {
        tab_id: "empty-tab",
        target_group: "shown",
        zone: Center,
        new_ids: None,
      },
      {
        tab_id: "shown-tab",
        target_group: "empty",
        zone: Center,
        new_ids: None,
      },
    ]
    for request in requests {
      assert_true(workspace.preview_dock(request, size, divider=6) is Ok(_))
      assert_true(
        workspace.preview_adaptive_dock(
          request,
          size,
          divider=6,
          priorities={},
          previous=[],
          margin=16,
        )
        is Err(HiddenGroup("empty")),
      )
      assert_eq(workspace.save_json(), saved)
    }
  }
}

///|
test "adaptive edge dock checks both candidate groups after the target changes active tab" {
  let root : @moondock.Node = Group(
    "target",
    [zero_min_dock_tab("moved"), zero_min_dock_tab("stays")],
    Some("moved"),
  )
  guard @moondock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid fixture")
  }
  let saved = workspace.save_json()
  // The current target is positive. The candidate has only the divider, or
  // the divider and one pixel; one or both of the resulting groups vanish.
  let cases : Array[(Int32, @moondock.DockZone, Int32, String)] = [
    (6, Right, 0, "target"),
    (7, Right, 1, "target"),
    (7, Left, 0, "destination"),
  ]
  for entry in cases {
    let (width, zone, legacy_width, expected_group) = entry
    let size : @moondock.Size = { width, height: 20, }
    let request : @moondock.DockRequest = {
      tab_id: "moved",
      target_group: "target",
      zone,
      new_ids: Some(("split", "destination")),
    }
    guard workspace.preview_dock(request, size, divider=6) is Ok(legacy) else {
      fail("legacy docking accepts zero-area groups")
    }
    assert_eq(legacy.rect().width, legacy_width)
    guard workspace.preview_adaptive_dock(
        request,
        size,
        divider=6,
        priorities={},
        previous=[],
        margin=16,
      )
      is Err(HiddenGroup(id)) else {
      fail("expected rejection of zero-area group \{expected_group}")
    }
    assert_eq(id, expected_group)
    assert_eq(workspace.save_json(), saved)
  }
  // Zero minima do not prevent docking when both groups have actual area.
  assert_true(
    workspace.preview_adaptive_dock(
      {
        tab_id: "moved",
        target_group: "target",
        zone: Right,
        new_ids: Some(("split", "destination")),
      },
      { width: 8, height: 20, },
      divider=6,
      priorities={},
      previous=[],
      margin=16,
    )
    is Ok(_),
  )
}
