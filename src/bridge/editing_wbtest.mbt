///|
fn editing_fixture() -> Json {
  {
    "schema": 1,
    "root": {
      "type": "split",
      "id": "root",
      "axis": "horizontal",
      "ratio": 5500,
      "first": {
        "type": "group",
        "id": "left",
        "active": "a",
        "tabs": [
          { "id": "a", "width": 20, "height": 10, "closed": false },
          { "id": "b", "width": 20, "height": 10, "closed": true },
        ],
      },
      "second": {
        "type": "group",
        "id": "right",
        "active": "c",
        "tabs": [
          { "id": "c", "width": 20, "height": 10, "closed": false },
          { "id": "d", "width": 20, "height": 10, "closed": false },
        ],
      },
    },
  }
}

///|
fn editing_node(reply : Map[String, Json], id : String) -> @dock.Node raise {
  guard reply.get("workspace") is Some(saved) &&
    @dock.Workspace::load_json(saved.stringify()) is Ok(workspace) &&
    workspace.find_node(id) is Some(node) else {
    fail(
      "expected node \{id} in the edited workspace: \{Json::object(reply).stringify()}",
    )
  }
  node
}

///|
test "editing wire maps move, merge and atomic batch close to the original tree" {
  let req = request(editing_fixture(), 330)
  req["manual"] = ["left"]
  req["action"] = { "type": "move", "id": "a", "target": "right", "index": 1 }
  let moved = send(req)
  guard editing_node(moved, "right") is Group(_, tabs, Some("a")) else {
    fail("expected the moved tab to become active")
  }
  assert_eq(tabs.map(tab => tab.id), ["c", "a", "d"])
  guard editing_node(moved, "left") is Group(_, [closed], None) else {
    fail("the closed slot must stay in the source")
  }
  assert_true(closed.id == "b" && closed.closed)
  req["workspace"] = moved["workspace"]
  req["action"] = { "type": "merge", "source": "left", "target": "right" }
  let merged = send(req)
  assert_true(
    merged["workspace"] is { "root": { "id": String("right"), .. }, .. },
  )
  assert_eq(merged["dividers"], {})
  req["workspace"] = merged["workspace"]
  req["action"] = { "type": "closeMany", "ids": ["a", "d"] }
  guard editing_node(send(req), "right") is Group(_, tabs, Some("c")) else {
    fail("batch close must preserve a valid active tab")
  }
  assert_eq(tabs.filter(tab => !tab.closed).map(tab => tab.id), ["c"])
  req["action"] = { "type": "closeMany", "ids": ["a", "unknown"] }
  assert_eq(send(req).length(), 1)
  tools_expect_error(send(req), "UnknownTab")
  req["action"] = { "type": "solve" }
  assert_eq(send(req)["workspace"], merged["workspace"])
}

///|
test "editing wire uses first-child basis points and rejects non-edge zones" {
  let req = request(editing_fixture(), 330, action={
    "type": "splitTab",
    "id": "a",
    "target": "right",
    "zone": "right",
    "splitId": "branch",
    "groupId": "new-group",
    "ratio": 3100,
  })
  assert_true(
    editing_node(send(req), "branch")
    is Split(
      _,
      Horizontal,
      3100,
      Group("right", _, _),
      Group("new-group", _, Some("a")),
    ),
  )
  req["action"] = {
    "type": "splitGroup",
    "target": "right",
    "zone": "top",
    "splitId": "branch",
    "groupId": "new-group",
    "id": "new-tab",
    "width": 25,
    "height": 12,
    "ratio": 3000,
  }
  let split = send(req)
  guard editing_node(split, "branch")
    is Split(
      _,
      Vertical,
      3000,
      Group("new-group", [tab], Some("new-tab")),
      Group("right", _, _),
    ) else {
    fail("expected the new top group to be the first child")
  }
  assert_eq(tab.minimum, @dock.Size::{ width: 25, height: 12, })
  req["workspace"] = split["workspace"]
  req["action"] = { "type": "ratio", "id": "branch", "ratio": 6200 }
  let resized = send(req)
  assert_true(editing_node(resized, "branch") is Split(_, Vertical, 6200, _, _))
  req["workspace"] = resized["workspace"]
  req["action"] = { "type": "equalize" }
  let equalized = send(req)
  assert_true(
    editing_node(equalized, "root") is Split(_, Horizontal, 5000, _, _),
  )
  assert_true(
    editing_node(equalized, "branch") is Split(_, Vertical, 5000, _, _),
  )
  req["action"] = {
    "type": "splitTab",
    "id": "a",
    "target": "right",
    "zone": "center",
    "splitId": "other",
    "groupId": "other-group",
    "ratio": 3100,
  }
  tools_expect_error(send(req), "Invalid zone")
  req["action"] = { "type": "ratio", "id": "branch", "ratio": 10001 }
  tools_expect_error(send(req), "InvalidRatio")
}

///|
test "editing locks are read from hidden and closed slots in the original tree" {
  let saved = editing_fixture()
  let req = request(saved, 330)
  req["manual"] = ["left"]
  req["locked"] = ["left"]
  let blocked : Array[Json] = [
    { "type": "closeMany", "ids": ["c", "b"] },
    { "type": "move", "id": "a", "target": "right", "index": 0 },
    { "type": "move", "id": "c", "target": "left", "index": 0 },
    { "type": "merge", "source": "left", "target": "right" },
    { "type": "merge", "source": "right", "target": "left" },
    { "type": "ratio", "id": "root", "ratio": 5000 },
    { "type": "equalize" },
    {
      "type": "splitTab",
      "id": "a",
      "target": "right",
      "zone": "right",
      "splitId": "branch",
      "groupId": "new-group",
      "ratio": 5000,
    },
    {
      "type": "splitTab",
      "id": "c",
      "target": "left",
      "zone": "right",
      "splitId": "branch",
      "groupId": "new-group",
      "ratio": 5000,
    },
    {
      "type": "splitGroup",
      "target": "left",
      "zone": "top",
      "splitId": "branch",
      "groupId": "new-group",
      "id": "new",
      "width": 10,
      "height": 10,
      "ratio": 5000,
    },
  ]
  for action in blocked {
    req["action"] = action
    let reply = send(req)
    assert_eq(Json::object(reply), { "error": "Locked group: left." })
  }
  // Reopening into the original slot keeps the historical lock exception.
  req["action"] = { "type": "reopen", "id": "b" }
  assert_true(editing_node(send(req), "left") is Group(_, _, Some("b")))
  req["locked"] = ["gone"]
  req["action"] = { "type": "equalize" }
  assert_true(
    editing_node(send(req), "root") is Split(_, Horizontal, 5000, _, _),
  )
}

///|
test "tab permission decoding requires objects and booleans and defaults per field" {
  let req = request(editing_fixture(), 330)
  for
    bad in [
      Json::null(),
      [],
      { "a": null },
      { "a": [] },
      { "a": { "movable": "false" } },
      { "a": { "closable": 0 } },
      { "a": { "splittable": null } },
      { "a": { "pinned": 1 } },
    ] {
    req["permissions"] = bad
    tools_expect_error(send(req), "permissions")
  }
  req["permissions"] = {
    "a": {},
    "gone": { "closable": false, "movable": false },
  }
  req["action"] = { "type": "close", "id": "a" }
  assert_true(editing_node(send(req), "left") is Group(_, _, None))
}

///|
test "tab permissions protect closure and structural moves including closed slots" {
  let req = request(editing_fixture(), 330)
  let auditions : Array[(Json, Json, String)] = [
    (
      { "type": "close", "id": "a" },
      { "a": { "closable": false } },
      "a is not closable",
    ),
    (
      { "type": "remove", "id": "b" },
      { "b": { "pinned": true } },
      "Pinned tab: b",
    ),
    (
      { "type": "closeRight", "id": "c" },
      { "d": { "pinned": true } },
      "Pinned tab: d",
    ),
    (
      { "type": "closeOthers", "id": "d" },
      { "c": { "closable": false } },
      "c is not closable",
    ),
    (
      { "type": "closeMany", "ids": ["a", "d"] },
      { "d": { "pinned": true } },
      "Pinned tab: d",
    ),
    (
      { "type": "reorder", "id": "d", "index": 0 },
      { "d": { "movable": false } },
      "d is not movable",
    ),
    (
      { "type": "move", "id": "a", "target": "right", "index": 0 },
      { "a": { "movable": false } },
      "a is not movable",
    ),
    (
      { "type": "merge", "source": "left", "target": "right" },
      { "b": { "movable": false } },
      "b is not movable",
    ),
    (
      { "type": "swap", "first": "left", "second": "right" },
      { "b": { "movable": false } },
      "b is not movable",
    ),
    (
      { "type": "swap", "first": "left", "second": "right" },
      { "d": { "movable": false } },
      "d is not movable",
    ),
    (
      {
        "type": "splitTab",
        "id": "a",
        "target": "right",
        "zone": "right",
        "splitId": "branch",
        "groupId": "new-group",
        "ratio": 5000,
      },
      { "a": { "splittable": false } },
      "a is not splittable",
    ),
    (
      {
        "type": "splitTab",
        "id": "a",
        "target": "right",
        "zone": "right",
        "splitId": "branch",
        "groupId": "new-group",
        "ratio": 5000,
      },
      { "a": { "movable": false } },
      "a is not movable",
    ),
    (
      {
        "type": "splitTab",
        "id": "c",
        "target": "left",
        "zone": "right",
        "splitId": "branch",
        "groupId": "new-group",
        "ratio": 5000,
      },
      { "b": { "splittable": false } },
      "b is not splittable",
    ),
    (
      {
        "type": "splitGroup",
        "target": "left",
        "zone": "top",
        "splitId": "branch",
        "groupId": "new-group",
        "id": "new",
        "width": 10,
        "height": 10,
        "ratio": 5000,
      },
      { "b": { "splittable": false } },
      "b is not splittable",
    ),
  ]
  for trial in auditions {
    let (action, permissions, diagnostic) = trial
    req["action"] = action
    req["permissions"] = permissions
    let reply = send(req)
    tools_expect_error(reply, diagnostic)
    assert_eq(reply.length(), 1)
  }
  // Pinning protects closure, not explicit movement. Target tabs aren't moved.
  req["action"] = { "type": "move", "id": "a", "target": "right", "index": 0 }
  req["permissions"] = { "a": { "pinned": true }, "c": { "movable": false } }
  assert_true(editing_node(send(req), "right") is Group(_, _, Some("a")))
}

///|
test "docking preview and commit enforce the same center and edge permissions" {
  let request = request(editing_fixture(), 330)
  // Right group begins at x=184. x=250,y=40 hits Center; y=6 hits Top.
  let failures : Array[(Int32, Json, String)] = [
    (40, { "a": { "movable": false } }, "a is not movable"),
    (6, { "a": { "splittable": false } }, "a is not splittable"),
    (6, { "d": { "splittable": false } }, "d is not splittable"),
  ]
  for trial in failures {
    let (y, permissions, diagnostic) = trial
    request["permissions"] = permissions
    request["action"] = {
      "type": "preview",
      "id": "a",
      "x": 250,
      "y": @json.to_json(y),
    }
    let preview = send(request)
    tools_expect_error(preview, diagnostic)
    request["action"] = {
      "type": "dock",
      "id": "a",
      "x": 250,
      "y": @json.to_json(y),
    }
    assert_eq(send(request), preview)
  }
  // Center docking is movement, not splitting, even when both ends opt out of splits.
  request["permissions"] = {
    "a": { "pinned": true, "splittable": false },
    "d": { "splittable": false },
  }
  request["action"] = { "type": "preview", "id": "a", "x": 250, "y": 40 }
  let preview = send(request)
  assert_eq(preview["workspace"], editing_fixture())
  request["action"] = { "type": "dock", "id": "a", "x": 250, "y": 40 }
  assert_eq(
    object_fields(send(request)["groups"], "groups")["right"],
    preview["preview"],
  )
}

///|
test "explicit root preview and commit agree; closed slots and locked descendants participate in permissions" {
  let req = request(editing_fixture(), 330)
  for kind in ["previewTo", "dockTo"] {
    req["action"] = {
      "type": @json.to_json(kind),
      "sourceKind": "group",
      "id": "left",
      "placement": "root",
      "zone": "bottom",
      "ratio": 5000,
    }
    let reply = send(req)
    let expected : Json = { "x": 0, "y": 43, "width": 330, "height": 37 }
    if kind == "previewTo" {
      assert_eq(reply["workspace"], editing_fixture())
      assert_eq(reply["preview"], expected)
    } else {
      assert_eq(object_fields(reply["groups"], "groups")["left"], expected)
      assert_true(
        editing_node(reply, "left")
        is Group(_, [_, { closed: true, .. }], Some("a")),
      )
    }
    req["permissions"] = { "b": { "movable": false } }
    tools_expect_error(send(req), "not movable")
    req["permissions"] = { "d": { "splittable": false } }
    tools_expect_error(send(req), "not splittable")
    req["permissions"] = Json::object({})
    req["locked"] = ["right"]
    tools_expect_error(send(req), "Locked group")
    req["locked"] = []
  }
}

///|
test "explicit node edge and indexed insertion use visible destination geometry" {
  let req = request(editing_fixture(), 330)
  req["action"] = {
    "type": "dockTo",
    "sourceKind": "tab",
    "id": "d",
    "placement": "node",
    "target": "left",
    "zone": "top",
    "ratio": 5000,
  }
  assert_true(editing_node(send(req), "dock-group-1") is Group(_, _, Some("d")))
  req["action"] = {
    "type": "dockTo",
    "sourceKind": "group",
    "id": "left",
    "placement": "insert",
    "target": "right",
    "index": 1,
  }
  guard editing_node(send(req), "right") is Group(_, tabs, Some("a")) else {
    fail("missing inserted group")
  }
  assert_eq(tabs.map(t => t.id), ["c", "a", "b", "d"])
  req["manual"] = ["right"]
  tools_expect_error(send(req), "HiddenGroup")
}

///|
test "pointer group docking rejects unrelated ancestors, divider hits and locked targets" {
  let req = request(editing_fixture(), 330)
  for kind in ["previewTo", "dockTo"] {
    req["action"] = {
      "type": @json.to_json(kind),
      "sourceKind": "group",
      "placement": "pointer",
      "id": "left",
      "x": 320,
      "y": 40,
      "anchor": "left",
    }
    tools_expect_error(send(req), "Invalid dock ancestor")
    req["action"] = {
      "type": @json.to_json(kind),
      "sourceKind": "group",
      "placement": "pointer",
      "id": "left",
      "x": 180,
      "y": 40,
    }
    tools_expect_error(send(req), "visible group")
    req["action"] = {
      "type": @json.to_json(kind),
      "sourceKind": "group",
      "placement": "pointer",
      "id": "left",
      "x": 250,
      "y": 40,
    }
    req["locked"] = ["right"]
    tools_expect_error(send(req), "Locked group")
    req["locked"] = []
  }
}
