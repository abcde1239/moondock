///|
fn actions_workspace() -> Json {
  {
    "schema": 1,
    "root": {
      "type": "split",
      "id": "root",
      "axis": "horizontal",
      "ratio": 5000,
      "first": {
        "type": "group",
        "id": "left",
        "active": "a",
        "tabs": [
          { "id": "a", "width": 100, "height": 30, "closed": false },
          { "id": "closed", "width": 10, "height": 10, "closed": true },
          { "id": "b", "width": 100, "height": 30, "closed": false },
        ],
      },
      "second": {
        "type": "group",
        "id": "right",
        "active": "c",
        "tabs": [{ "id": "c", "width": 120, "height": 40, "closed": false }],
      },
    },
  }
}

///|
fn send_action(
  action : Json,
  workspace~ : Json = actions_workspace(),
  width~ : Int32 = 330,
  previous~ : Json = [],
) -> Json raise {
  let request : Json = {
    "workspace": workspace,
    "width": @json.to_json(width),
    "height": 80,
    "divider": 6,
    "priorities": { "left": 0 },
    "previous": previous,
    "action": action,
  }
  @json.parse(@bridge.dispatch(request.stringify()))
}

///|
test "dispatch reorder persists open-tab order even when the source group is folded" {
  let reply = send_action(
    { "type": "reorder", "id": "a", "index": 1 },
    width=180,
  )
  guard reply is { "workspace": workspace, "hidden": [String("left")], .. } &&
    workspace
    is {
      "root": {
        "first": {
          "active": String("a"),
          "tabs": [
            { "id": String("b"), .. },
            { "id": String("closed"), "closed": True, .. },
            { "id": String("a"), .. },
          ],
          ..
        },
        ..
      },
      ..
    } else {
    fail("reorder did not preserve the source workspace: \{reply.stringify()}")
  }
  let restored = send_action({ "type": "solve" }, workspace~, previous=["left"])
  assert_true(
    restored is { "hidden": [], "workspace": saved, .. } && saved == workspace,
  )
}

///|
test "dispatch swap persists both leaves and projects rectangles under their original IDs" {
  let initial = send_action({ "type": "solve" })
  let reply = send_action({ "type": "swap", "first": "right", "second": "left" })
  guard initial
    is {
      "workspace": { "root": { "first": left, "second": right, .. }, .. },
      ..
    } &&
    reply
    is {
      "workspace": { "root": { "first": first, "second": second, .. }, .. },
      "groups": groups,
      ..
    } else {
    fail(
      "swap did not return a workspace and projected groups: \{reply.stringify()}",
    )
  }
  assert_eq(first, right)
  assert_eq(second, left)
  assert_eq(groups, {
    "right": { "x": 0, "y": 0, "width": 162, "height": 80 },
    "left": { "x": 168, "y": 0, "width": 162, "height": 80 },
  })
}

///|
test "dispatch rejects malformed actions and reports core errors without a workspace" {
  let invalid : Array[(Json, String)] = [
    ({ "type": "reorder", "id": "a" }, "Missing field: index"),
    ({ "type": "reorder", "id": "a", "index": 0.5 }, "Invalid index"),
    ({ "type": "reorder", "id": "a", "index": 2 }, "InvalidTabIndex"),
    ({ "type": "reorder", "id": "closed", "index": 0 }, "ClosedTab"),
    ({ "type": "swap", "first": "left" }, "Missing field: second"),
    ({ "type": "swap", "first": "left", "second": "root" }, "NotGroup"),
    ({ "type": "swap", "first": "left", "second": "missing" }, "UnknownNode"),
  ]
  for entry in invalid {
    let (action, expected) = entry
    guard send_action(action) is Object(fields) &&
      fields.get("error") is Some(String(message)) else {
      fail("expected error for \{action.stringify()}")
    }
    assert_true(message.contains(expected))
    assert_false(fields.contains("workspace"))
  }
}
