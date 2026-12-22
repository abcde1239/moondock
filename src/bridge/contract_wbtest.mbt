///|
test "dispatch contract keeps the solve envelope for an empty workspace" {
  let saved : Json = { "schema": 1, "root": null }
  let actual = Json::object(send(request(saved, 330)))
  let expected : Json = {
    "workspace": saved,
    "groups": {},
    "dividers": {},
    "hidden": [],
    "restoration": {},
    "required": { "width": 0, "height": 0 },
    "minimum": { "width": 0, "height": 0 },
  }
  assert_eq(actual, expected)
}

///|
test "dispatch contract preserves validation order and error-only replies" {
  let fields = request(fixture(), 330)
  fields.remove("action")
  fields.remove("width")
  assert_eq(Json::object(send(fields)), { "error": "Missing field: width." })
  fields["width"] = 330
  assert_eq(Json::object(send(fields)), { "error": "Missing field: action." })
  fields["action"] = { "type": "unknown" }
  assert_eq(Json::object(send(fields)), { "error": "Unknown action: unknown." })
}

///|
test "dispatch add creates the first group and remove returns to an empty workspace" {
  let empty : Json = { "schema": 1, "root": null }
  let req = request(empty, 330, action={
    "type": "add",
    "group": "new-group",
    "id": "new-tab",
    "width": 110,
    "height": 40,
  })
  req["sizing"] = { "stale": { "fixedWidth": 1000 } }
  req["manual"] = ["stale"]
  req["locked"] = ["stale"]
  let added = send(req)
  assert_eq(added["workspace"], {
    "schema": 1,
    "root": {
      "type": "group",
      "id": "new-group",
      "active": "new-tab",
      "tabs": [{ "id": "new-tab", "width": 110, "height": 40, "closed": false }],
    },
  })
  assert_eq(added["groups"], {
    "new-group": { "x": 0, "y": 0, "width": 330, "height": 80 },
  })
  req["workspace"] = added["workspace"]
  req["action"] = { "type": "close", "id": "new-tab" }
  let closed = send(req)
  assert_eq(closed["groups"], {})
  req["workspace"] = closed["workspace"]
  req["action"] = { "type": "remove", "id": "new-tab" }
  let removed = send(req)
  assert_eq(removed, send(request(empty, 330)))
}

///|
test "dispatch add and remove edit original hidden groups and apply their locks" {
  let saved : Json = {
    "schema": 1,
    "root": {
      "type": "split",
      "id": "split",
      "axis": "horizontal",
      "ratio": 5000,
      "first": {
        "type": "group",
        "id": "left",
        "active": "a",
        "tabs": [
          { "id": "a", "width": 100, "height": 30, "closed": false },
          { "id": "closed", "width": 10, "height": 10, "closed": true },
        ],
      },
      "second": {
        "type": "group",
        "id": "right",
        "active": "b",
        "tabs": [{ "id": "b", "width": 120, "height": 40, "closed": false }],
      },
    },
  }
  let req = request(saved, 180, action={
    "type": "add",
    "group": "left",
    "id": "extra",
    "width": 90,
    "height": 30,
  })
  req["priorities"] = { "left": 0 }
  for manual in [false, true] {
    req["workspace"] = saved
    req["manual"] = if manual { ["left"] } else { [] }
    let add : Json = {
      "type": "add",
      "group": "left",
      "id": "extra",
      "width": 90,
      "height": 30,
    }
    let remove : Json = { "type": "remove", "id": "closed" }
    req["locked"] = ["left"]
    for action in [add, remove] {
      req["action"] = action
      assert_eq(Json::object(send(req)), { "error": "Locked group: left." })
    }
    req["locked"] = []
    req["action"] = add
    let added = send(req)
    assert_eq(added["hidden"], if manual { [] } else { ["left"] })
    assert_eq(added["groups"], {
      "right": { "x": 0, "y": 0, "width": 180, "height": 80 },
    })
    guard added["workspace"]
      is { "root": { "first": { "tabs": Array(tabs), .. }, .. }, .. } else {
      fail("hidden group must remain in the source tree")
    }
    assert_true(
      tabs.any(tab => tab is { "id": String("extra"), "closed": False, .. }),
    )
    req["workspace"] = added["workspace"]
    req["action"] = remove
    let removed = send(req)
    assert_eq(removed["hidden"], added["hidden"])
    guard removed["workspace"]
      is { "root": { "first": { "tabs": Array(tabs), .. }, .. }, .. } else {
      fail("removing one tab must retain its group")
    }
    assert_eq(tabs.length(), 2)
    assert_false(tabs.any(tab => tab is { "id": String("closed"), .. }))
  }
}

///|
test "dispatch remove projects only the surviving tree after pruning the last tab" {
  let saved = fixture()
  let req = request(saved, 330, previous=["dock-group-1"], action={
    "type": "remove",
    "id": "explorer",
  })
  req["sizing"] = {
    "dock-group-1": { "fixedWidth": 1 },
    "editor-group": { "fixedWidth": 150 },
  }
  req["locked"] = ["editor-group", "stale"]
  let removed = send(req)
  req["manual"] = ["dock-group-1"]
  assert_eq(send(req), removed)
  assert_true(
    removed["workspace"]
    is {
      "root": { "type": String("group"), "id": String("editor-group"), .. },
      ..
    },
  )
  assert_eq(removed["groups"], {
    "editor-group": { "x": 0, "y": 0, "width": 150, "height": 80 },
  })
  assert_eq(removed["dividers"], {})
  assert_eq(removed["hidden"], [])
  assert_eq(removed["restoration"], {})
}

///|
test "dispatch add and remove return errors without publishing invalid candidates" {
  let saved = fixture()
  let req = request(saved, 330)
  req["sizing"] = { "editor-group": { "fixedWidth": 130 } }
  let before = send(req)
  let invalid : Array[(Json, String)] = [
    (
      {
        "type": "add",
        "group": "editor-group",
        "id": "new",
        "width": 140,
        "height": 40,
      },
      "Group editor-group: fixed width 130 is below the minimum 140.",
    ),
    (
      {
        "type": "add",
        "group": "editor-group",
        "id": "explorer",
        "width": 120,
        "height": 40,
      },
      "DuplicateId",
    ),
    (
      {
        "type": "add",
        "group": "editor-group",
        "id": "new",
        "width": -1,
        "height": 40,
      },
      "InvalidSize",
    ),
    (
      { "type": "add", "group": "editor-group", "id": "new", "width": 120 },
      "Missing field: height.",
    ),
    ({ "type": "remove", "id": "missing" }, "UnknownTab"),
    ({ "type": "remove" }, "Missing field: id."),
  ]
  for entry in invalid {
    let (action, error) = entry
    req["action"] = action
    let reply = send(req)
    tools_expect_error(reply, error)
    assert_eq(reply.length(), 1)
  }
  req["action"] = { "type": "solve" }
  assert_eq(send(req), before)
  assert_eq(before["workspace"], saved)
}

///|
test "policy diagnostics are opt-in and never decorate unrelated engine errors" {
  let req = request(fixture(), 330)
  req["locked"] = ["dock-group-1"]
  req["action"] = { "type": "close", "id": "explorer" }
  assert_eq(Json::object(send(req)), { "error": "Locked group: dock-group-1." })
  req["action"] = { "type": "close", "id": "explorer", "diagnostics": true }
  assert_eq(Json::object(send(req)), {
    "error": "Locked group: dock-group-1.",
    "reason": "POLICY",
  })
  req["action"] = { "type": "bad", "diagnostics": true }
  assert_eq(Json::object(send(req)), { "error": "Unknown action: bad." })
}

///|
test "compact solve omits only the unchanged tree and cannot suppress edit results" {
  let req = request(fixture(), 190)
  let full = send(req)
  req["action"] = { "type": "solve", "geometryOnly": true }
  full.remove("workspace")
  full["geometryOnly"] = @json.to_json(true)
  assert_eq(send(req), full)
  req["action"] = { "type": "close", "id": "explorer", "geometryOnly": true }
  let result = send(req)
  assert_true(result.contains("workspace"))
  assert_false(result.contains("geometryOnly"))
}
