///|
test "direction policy matches pointer, explicit and programmatic docking" {
  let req = request(editing_fixture(), 330)
  req["permissions"] = { "a": { "zones": ["left", "center"] } }
  for kind in ["preview", "dock"] {
    req["action"] = {
      "type": @json.to_json(kind),
      "id": "a",
      "x": 320,
      "y": 40,
    }
    tools_expect_error(send(req), "cannot dock right")
  }
  for kind in ["previewTo", "dockTo"] {
    req["action"] = {
      "type": @json.to_json(kind),
      "sourceKind": "group",
      "id": "left",
      "placement": "root",
      "zone": "right",
      "ratio": 5000,
    }
    tools_expect_error(send(req), "cannot dock right")
  }
  req["action"] = {
    "type": "splitTab",
    "id": "a",
    "target": "right",
    "zone": "right",
    "splitId": "s",
    "groupId": "g",
    "ratio": 5000,
  }
  tools_expect_error(send(req), "cannot dock right")
  req["permissions"] = { "c": { "splittable": false } }
  tools_expect_error(send(req), "Tab c is not splittable")
  req["permissions"] = { "a": { "blockedTargets": [""] } }
  tools_expect_error(send(req), "Invalid permissions.blockedTargets")
  req["permissions"] = { "a": { "zones": ["outside"] } }
  tools_expect_error(send(req), "Invalid permissions.zones")
}

///|
test "group movement veto, blocked merges and receiving policy are independent" {
  let req = request(editing_fixture(), 330)
  req["action"] = { "type": "merge", "source": "left", "target": "right" }
  req["permissions"] = { "b": { "groupMovable": false } }
  tools_expect_error(send(req), "Group movement disabled")
  req["permissions"] = { "b": { "blockedTargets": ["right"] } }
  tools_expect_error(send(req), "cannot merge into")
  req["permissions"] = { "b": { "acceptsDrop": false } }
  req["action"] = { "type": "move", "id": "c", "target": "left", "index": 0 }
  tools_expect_error(send(req), "rejects incoming")
  req["action"] = { "type": "move", "id": "a", "target": "right", "index": 0 }
  assert_true(send(req).contains("workspace"))
  req["permissions"] = { "a": { "blockedTargets": ["right"] } }
  tools_expect_error(send(req), "cannot merge into")
  req["action"] = { "type": "move", "id": "a", "target": "left", "index": 0 }
  assert_true(send(req).contains("workspace"))
}

///|
test "divider lock prevents direct, interactive and collective ratio edits without locking tabs" {
  let req = request(editing_fixture(), 330)
  req["dividerLocks"] = ["root"]
  let edits : Array[Json] = [
    { "type": "ratio", "id": "root", "ratio": 5000 },
    { "type": "drag", "id": "root", "delta": 15 },
    { "type": "equalize" },
    { "type": "equalizeSubtree", "id": "root" },
  ]
  for action in edits {
    req["action"] = action
    tools_expect_error(send(req), "Locked divider")
  }
  req["action"] = { "type": "activate", "id": "d" }
  assert_true(send(req).contains("workspace"))
  req["dividerLocks"] = []
  req["action"] = { "type": "equalizeSubtree", "id": "root" }
  assert_true(editing_node(send(req), "root") is Split(_, _, 5000, _, _))
}
