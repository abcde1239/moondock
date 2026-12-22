///|
fn fixture() -> Json raise {
  let root : @dock.Node = Split(
    "main-split",
    Horizontal,
    5000,
    Group(
      "dock-group-1",
      [{ id: "explorer", minimum: { width: 100, height: 40, }, closed: false, }],
      Some("explorer"),
    ),
    Group(
      "editor-group",
      [
        {
          id: "dock-split-1",
          minimum: { width: 120, height: 40, },
          closed: false,
        },
      ],
      Some("dock-split-1"),
    ),
  )
  guard @dock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid bridge test fixture")
  }
  @json.parse(workspace.save_json())
}

///|
fn request(
  workspace : Json,
  width : Int32,
  action~ : Json = { "type": "solve" },
  previous~ : Json = [],
) -> Map[String, Json] {
  {
    "workspace": workspace,
    "width": @json.to_json(width),
    "height": @json.to_json(80),
    "divider": @json.to_json(6),
    "priorities": { "dock-group-1": 0 },
    "previous": previous,
    "action": action,
  }
}

///|
fn send(fields : Map[String, Json]) -> Map[String, Json] raise {
  let result = @json.parse(dispatch(Json::object(fields).stringify()))
  guard result is Object(reply) else { fail("expected a JSON object") }
  reply
}

///|
test "dispatch rejects malformed requests and invalid edits" {
  for source in ["{", "null", "{}", "{\"width\":0,\"width\":1}"] {
    assert_true(@json.parse(dispatch(source)) is { "error": String(_), .. })
  }
  let req = request(fixture(), 330)
  for
    invalid_width in [
      @json.to_json(2.5),
      @json.to_json(2147483648.0),
      Json::string("330"),
    ] {
    req["width"] = invalid_width
    assert_true(send(req) is { "error": String(_), .. })
  }
  assert_true(send(request({}, 330)) is { "error": String(_), .. })
  assert_true(
    send(request(fixture(), 330, action={ "type": "unknown" }))
    is { "error": String(_), .. },
  )
  assert_true(
    send(request(fixture(), 330, action={ "type": "close", "id": "absent" }))
    is { "error": String(_), .. },
  )
}

///|
test "dispatch round trips saved workspace through folding and hysteresis" {
  let saved = fixture()
  let expanded = send(request(saved, 330))
  assert_eq(expanded["workspace"], saved)
  assert_eq(expanded["required"], { "width": 226, "height": 40 })
  assert_true(
    expanded["groups"]
    is { "dock-group-1": Object(_), "editor-group": Object(_), .. },
  )
  assert_true(expanded["dividers"] is { "main-split": Object(_), .. })
  let narrow = send(
    request(expanded["workspace"], 180, previous=expanded["hidden"]),
  )
  assert_eq(narrow["workspace"], saved)
  assert_eq(narrow["hidden"], ["dock-group-1"])
  assert_eq(narrow["minimum"], { "width": 120, "height": 40 })
  assert_eq(narrow["dividers"], Json::empty_object())
  let near = send(request(narrow["workspace"], 241, previous=narrow["hidden"]))
  assert_eq(near["hidden"], narrow["hidden"])
  let restored = send(request(near["workspace"], 242, previous=near["hidden"]))
  assert_eq(restored["workspace"], saved)
  assert_eq(restored["hidden"], [])
  assert_eq(restored["minimum"], restored["required"])
  assert_true(
    restored["groups"]
    is { "dock-group-1": Object(_), "editor-group": Object(_), .. },
  )
}

///|
test "dispatch saves edits to the original tree instead of its projection" {
  let saved = fixture()
  let closed = send(
    request(saved, 180, action={ "type": "close", "id": "explorer" }),
  )
  assert_eq(closed["hidden"], [])
  assert_false(closed["workspace"] == saved)
  let reopened = send(
    request(closed["workspace"], 180, action={
      "type": "reopen",
      "id": "explorer",
    }),
  )
  assert_eq(reopened["workspace"], saved)
  assert_eq(reopened["hidden"], ["dock-group-1"])
  let minimum = send(
    request(saved, 330, action={
      "type": "minimum",
      "id": "explorer",
      "width": 130,
      "height": 50,
    }),
  )
  assert_eq(minimum["required"], { "width": 256, "height": 50 })
  let activated = send(
    request(minimum["workspace"], 330, action={
      "type": "activate",
      "id": "explorer",
    }),
  )
  assert_eq(activated["workspace"], minimum["workspace"])
  let resized = send(
    request(reopened["workspace"], 330, action={
      "type": "drag",
      "id": "main-split",
      "delta": 20,
    }),
  )
  assert_true(
    resized["dividers"] is { "main-split": { "x": Number(182.0, ..), .. }, .. },
  )
}

///|
test "dispatch previews and commits a dock with collision-free IDs" {
  let saved = fixture()
  let divider_hit = send(
    request(saved, 330, action={
      "type": "preview",
      "id": "explorer",
      "x": 163,
      "y": 40,
    }),
  )
  assert_true(divider_hit is { "error": String(_), .. })
  for kind in ["preview", "dock"] {
    let folded_hit = send(
      request(saved, 180, action={
        "type": @json.to_json(kind),
        "id": "explorer",
        "x": 170,
        "y": 40,
      }),
    )
    guard folded_hit is { "error": String(message), .. } else {
      fail("cannot dock a tab from a folded group")
    }
    assert_true(message.contains("HiddenGroup"))
    assert_true(message.contains("dock-group-1"))
    assert_false(folded_hit.contains("workspace"))
  }
  let preview = send(
    request(saved, 330, action={
      "type": "preview",
      "id": "explorer",
      "x": 320,
      "y": 40,
    }),
  )
  assert_eq(preview["workspace"], saved)
  assert_eq(preview["zone"], Json::string("right"))
  let docked = send(
    request(saved, 330, action={
      "type": "dock",
      "id": "explorer",
      "x": 320,
      "y": 40,
    }),
  )
  assert_true(docked["groups"] is { "dock-group-2": Object(_), .. })
  assert_true(docked["dividers"] is { "dock-split-2": Object(_), .. })
  assert_eq(
    preview["preview"],
    docked["groups"]
    |> value => {
      guard value is { "dock-group-2": rect, .. } else {
        fail("missing docked group")
      }
      rect
    },
  )
}

///|
fn hysteresis_fixture() -> Json raise {
  fn group(id : String, tab : String, width : Int32) -> @dock.Node {
    Group(
      id,
      [{ id: tab, minimum: { width, height: 20, }, closed: false, }],
      Some(tab),
    )
  }
  let root : @dock.Node = Split(
    "outer",
    Horizontal,
    5000,
    group("dock-group-1", "explorer", 100),
    Split(
      "inner",
      Vertical,
      5000,
      group("editor-group", "editor", 130),
      group("terminal-group", "terminal", 130),
    ),
  )
  guard @dock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid hysteresis fixture")
  }
  @json.parse(workspace.save_json())
}

///|
test "dock preview uses the committed geometry while another group stays folded" {
  let saved = hysteresis_fixture()
  let narrow = send(request(saved, 180))
  let previous = narrow["hidden"]
  assert_eq(previous, ["dock-group-1"])
  // Full width is 236; 251 fits the original tree but misses the 16px margin.
  let preview = send(
    request(saved, 251, previous~, action={
      "type": "preview",
      "id": "terminal",
      "x": 125,
      "y": 18,
    }),
  )
  let docked = send(
    request(saved, 251, previous~, action={
      "type": "dock",
      "id": "terminal",
      "x": 125,
      "y": 18,
    }),
  )
  assert_eq(preview["workspace"], saved)
  assert_eq(preview["zone"], Json::string("center"))
  assert_eq(docked["hidden"], previous)
  guard docked["groups"] is { "editor-group": rect, .. } else {
    fail("missing destination group")
  }
  assert_eq(rect, { "x": 0, "y": 0, "width": 251, "height": 80 })
  assert_eq(preview["preview"], rect)
}

///|
test "preview and dock both reject when the candidate hides the target" {
  let saved = hysteresis_fixture()
  let previous = send(request(saved, 180))["hidden"]
  let restored = send(request(saved, 270, previous~))
  assert_eq(restored["hidden"], [])
  assert_true(restored["groups"] is { "dock-group-1": Object(_), .. })
  // The destination now needs 130px, making the full width 266. The
  // candidate fits at 270 but the destination no longer passes hysteresis.
  for kind in ["preview", "dock"] {
    let reply = send(
      request(saved, 270, previous~, action={
        "type": @json.to_json(kind),
        "id": "terminal",
        "x": 65,
        "y": 40,
      }),
    )
    guard reply is { "error": String(message), .. } else {
      fail("accepted a dock whose destination is hidden in the candidate")
    }
    assert_true(message.contains("HiddenGroup"))
    assert_true(message.contains("dock-group-1"))
    assert_false(reply.contains("workspace"))
  }
}

///|
test "dispatch docks below full minimum and preserves hidden groups in the source tree" {
  let saved = hysteresis_fixture()
  for manual in [false, true] {
    let req = request(saved, 180, action={
      "type": "preview",
      "id": "terminal",
      "x": 90,
      "y": 18,
    })
    if manual {
      req["manual"] = ["dock-group-1"]
    }
    let preview = send(req)
    assert_eq(preview["workspace"], saved)
    assert_eq(preview["zone"], Json::string("center"))
    req["action"] = { "type": "dock", "id": "terminal", "x": 90, "y": 18 }
    let docked = send(req)
    guard docked["groups"] is { "editor-group": rect, .. } else {
      fail("missing docked editor group")
    }
    assert_eq(preview["preview"], rect)
    assert_eq(rect, { "x": 0, "y": 0, "width": 180, "height": 80 })
    assert_eq(docked["required"], { "width": 236, "height": 20 })
    assert_eq(docked["hidden"], if manual { [] } else { ["dock-group-1"] })
    assert_eq(
      docked["restoration"],
      if manual {
        {}
      } else {
        { "dock-group-1": { "width": 252, "height": 20 } }
      },
    )
    let expanded = send(request(docked["workspace"], 330))
    assert_true(
      expanded["groups"]
      is { "dock-group-1": Object(_), "editor-group": Object(_), .. },
    )
    assert_true(
      expanded["workspace"]
      is {
        "root": {
          "first": { "id": String("dock-group-1"), .. },
          "second": {
            "id": String("editor-group"),
            "active": String("terminal"),
            ..
          },
          ..
        },
        ..
      },
    )
  }
}

///|
test "dispatch validates optional manual groups and keeps them hidden across edits" {
  let req = request(fixture(), 330, previous=["editor-group"])
  for invalid in [Json::null(), Json::string("editor-group"), [1]] {
    req["manual"] = invalid
    let reply = send(req)
    assert_true(reply is { "error": String(_), .. })
  }
  req["manual"] = ["editor-group"]
  req["action"] = {
    "type": "minimum",
    "id": "dock-split-1",
    "width": 140,
    "height": 40,
  }
  let reply = send(req)
  assert_eq(reply["hidden"], [])
  assert_eq(reply["restoration"], {})
  assert_eq(reply["required"], { "width": 246, "height": 40 })
  assert_eq(reply["groups"], {
    "dock-group-1": { "x": 0, "y": 0, "width": 330, "height": 80 },
  })
}
