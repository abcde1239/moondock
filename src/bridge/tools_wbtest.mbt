///|
fn tools_expect_error(
  reply : Map[String, Json],
  expected : String,
) -> Unit raise {
  guard reply.get("error") is Some(String(message)) else {
    fail("expected an error containing \{expected}")
  }
  if !message.contains(expected) {
    fail("expected error containing \{expected}, got \{message}")
  }
  assert_false(reply.contains("workspace"))
  assert_false(reply.contains("preview"))
}

///|
test "dispatch checks the sizing and locked request shapes" {
  let req = request(fixture(), 330)
  for
    invalid in [
      Json::null(),
      Json::string("editor-group"),
      [],
      { "editor-group": [] },
    ] {
    req["sizing"] = invalid
    tools_expect_error(send(req), "sizing")
  }
  for
    key in [
      "maxWidth", "maxHeight", "preferredWidth", "preferredHeight", "fixedWidth",
      "fixedHeight",
    ] {
    for invalid in [Json::null(), Json::string("140"), 0, -1, 1.5, 2147483648.0] {
      req["sizing"] = Json::object({
        "editor-group": Json::object(Map([(key, invalid)])),
      })
      tools_expect_error(send(req), key)
    }
  }
  req.remove("sizing")
  for invalid in [Json::null(), Json::string("editor-group"), {}, [1]] {
    req["locked"] = invalid
    tools_expect_error(send(req), "locked")
  }
}

///|
test "dispatch previews and commits using the same sized candidate and hit geometry" {
  let saved = fixture()
  let req = request(saved, 330)
  req["sizing"] = { "editor-group": { "maxWidth": 140, "maxHeight": 65 } }
  let initial = send(req)
  assert_eq(initial["workspace"], saved)
  let expected : Json = { "x": 0, "y": 0, "width": 140, "height": 65 }
  let expected_current : Json = { "x": 190, "y": 0, "width": 140, "height": 65 }
  guard initial["groups"] is { "editor-group": editor, .. } else {
    fail("editor is missing from sized view")
  }
  assert_eq(editor, expected_current)
  // y=70 would hit the unsized editor, but is outside the sized editor.
  req["action"] = { "type": "preview", "id": "explorer", "x": 260, "y": 70 }
  tools_expect_error(send(req), "visible tab group")
  req["action"] = { "type": "preview", "id": "explorer", "x": 260, "y": 30 }
  let preview = send(req)
  assert_eq(preview["workspace"], saved)
  assert_eq(preview["preview"], expected)
  req["action"] = { "type": "dock", "id": "explorer", "x": 260, "y": 30 }
  let committed = send(req)
  guard committed["groups"] is { "editor-group": rect, .. } else {
    fail("editor is missing from docked view")
  }
  assert_eq(rect, preview["preview"])
  assert_false(committed["workspace"] == saved)
}

///|
test "dispatch rejects sizing conflicts in the candidate in both preview and dock" {
  let saved = fixture()
  let req = request(saved, 330)
  req["sizing"] = { "dock-group-1": { "fixedWidth": 110 } }
  // Explorer fits its fixed width; moving the 120px editor into it does not.
  let solved = send(req)
  assert_false(solved.contains("error"))
  for kind in ["preview", "dock"] {
    req["action"] = {
      "type": @json.to_json(kind),
      "id": "dock-split-1",
      "x": 55,
      "y": 40,
    }
    let reply = send(req)
    tools_expect_error(reply, "dock-group-1")
    assert_eq(
      reply["error"],
      Json::string(
        "Group dock-group-1: fixed width 110 is below the minimum 120.",
      ),
    )
  }
}

///|
test "dispatch rejects locked tab edits, swaps, docks and ancestor drags" {
  let saved = hysteresis_fixture()
  let req = request(saved, 330)
  req["locked"] = ["dock-group-1"]
  let blocked : Array[Json] = [
    { "type": "close", "id": "explorer" },
    { "type": "reorder", "id": "explorer", "index": 0 },
    { "type": "minimum", "id": "explorer", "width": 110, "height": 20 },
    { "type": "swap", "first": "dock-group-1", "second": "editor-group" },
    { "type": "swap", "first": "editor-group", "second": "dock-group-1" },
    { "type": "drag", "id": "outer", "delta": 5 },
    { "type": "preview", "id": "explorer", "x": 246, "y": 18 },
    { "type": "dock", "id": "explorer", "x": 246, "y": 18 },
    { "type": "preview", "id": "editor", "x": 81, "y": 40 },
    { "type": "dock", "id": "editor", "x": 81, "y": 40 },
  ]
  for action in blocked {
    req["action"] = action
    tools_expect_error(send(req), "Locked group: dock-group-1")
  }
  let merged = send(
      request(saved, 330, action={
        "type": "dock",
        "id": "editor",
        "x": 81,
        "y": 40,
      }),
    )["workspace"]
  req["workspace"] = merged
  req["action"] = { "type": "activate", "id": "explorer" }
  let activated = send(req)["workspace"]
  assert_false(activated == merged)
  assert_true(
    activated
    is {
      "root": {
        "first": {
          "id": String("dock-group-1"),
          "active": String("explorer"),
          ..
        },
        ..
      },
      ..
    },
  )
  req["workspace"] = saved
  req["action"] = { "type": "drag", "id": "inner", "delta": 5 }
  assert_false(send(req)["workspace"] == saved)

  // A locked group still blocks its original ancestors if manually hidden.
  req["locked"] = ["terminal-group"]
  req["manual"] = ["terminal-group"]
  req["action"] = { "type": "drag", "id": "outer", "delta": 5 }
  tools_expect_error(send(req), "Locked group: terminal-group")
}

///|
fn tools_zero_workspace(axis : @dock.Axis, ratio~ : Int32 = 5000) -> Json raise {
  fn group(id : String, tab : String) -> @dock.Node {
    Group(
      id,
      [{ id: tab, minimum: { width: 0, height: 0, }, closed: false, }],
      Some(tab),
    )
  }

  let root : @dock.Node = Split(
    "split",
    axis,
    ratio,
    group("source", "moved"),
    group("anchor", "stays"),
  )
  guard @dock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid fixture")
  }
  @json.parse(workspace.save_json())
}

///|
test "dispatch rejects zero-area source, candidate target and candidate destination after sizing" {
  for kind in ["preview", "dock"] {
    let req = request(tools_zero_workspace(Horizontal), 100, action={
      "type": @json.to_json(kind),
      "id": "moved",
      "x": 50,
      "y": 40,
    })
    // The source exists in the unconstrained projection but is no longer visible.
    req["sizing"] = { "anchor": { "fixedWidth": 94 } }
    tools_expect_error(send(req), "HiddenGroup(\"source\")")

    req["workspace"] = tools_zero_workspace(Vertical)
    req["action"] = {
      "type": @json.to_json(kind),
      "id": "moved",
      "x": 92,
      "y": 61,
    }
    // Before the drop both vertical leaves have area. After a right-edge drop,
    // the target consumes all horizontal space except the divider.
    tools_expect_error(send(req), "HiddenGroup(\"dock-group-1\")")

    // The now-created destination can instead reserve the whole net span.
    req["sizing"] = { "dock-group-1": { "fixedWidth": 94 } }
    tools_expect_error(send(req), "HiddenGroup(\"anchor\")")
  }
}

///|
test "dispatch drags sized dividers from their preferred positions" {
  let cases : Array[(@dock.Axis, Json, String, String, Int32)] = [
    (
      Horizontal,
      {
        "source": { "preferredWidth": 80 },
        "anchor": { "preferredWidth": 120, "fixedHeight": 60 },
      },
      "x",
      "height",
      100,
    ),
    (
      Vertical,
      {
        "source": { "preferredHeight": 20 },
        "anchor": { "preferredHeight": 40, "fixedWidth": 60 },
      },
      "y",
      "width",
      27,
    ),
  ]
  for entry in cases {
    let (axis, sizing, coord, cross, initial) = entry
    let req = request(tools_zero_workspace(axis), 246)
    req["sizing"] = sizing
    let solved = send(req)
    guard solved["dividers"] is { "split": Object(divider), .. } &&
      solved["groups"] is { "anchor": Object(anchor), .. } else {
      fail("missing sized geometry")
    }
    assert_eq(divider[coord], @json.to_json(initial))
    assert_eq(anchor[cross], @json.to_json(60))
    req["action"] = { "type": "drag", "id": "split", "delta": 5 }
    guard send(req)["dividers"] is { "split": Object(divider), .. } else {
      fail("missing sized divider after drag")
    }
    assert_eq(divider[coord], @json.to_json(initial + 5))
  }
}

///|
fn tools_develop_workspace() -> Json raise {
  fn group(
    id : String,
    tab : String,
    width : Int32,
    height : Int32,
  ) -> @dock.Node {
    Group(
      id,
      [{ id: tab, minimum: { width, height, }, closed: false, }],
      Some(tab),
    )
  }

  let root : @dock.Node = Split(
    "root-split",
    Horizontal,
    2050,
    group("explorer-group", "files", 145, 110),
    Split(
      "main-split",
      Horizontal,
      7650,
      Split(
        "editor-split",
        Vertical,
        6800,
        group("editor-group", "main.mbt", 260, 165),
        group("terminal-group", "terminal", 190, 88),
      ),
      group("inspector-group", "inspector", 155, 120),
    ),
  )
  guard @dock.Workspace::new(Some(root)) is Ok(workspace) else {
    fail("invalid develop fixture")
  }
  @json.parse(workspace.save_json())
}

///|
test "dispatch folds a fixed-width inspector at 580 pixels even without previous history" {
  let saved = tools_develop_workspace()
  let req = request(saved, 438)
  req["height"] = 320
  req["priorities"] = {
    "explorer-group": 45,
    "terminal-group": 30,
    "inspector-group": 10,
  }
  req["sizing"] = { "inspector-group": { "fixedWidth": 200 } }
  let narrow = send(req)
  assert_eq(narrow["hidden"], ["inspector-group"])
  req["width"] = 580
  for previous in [narrow["hidden"], []] {
    req["previous"] = previous
    let reply = send(req)
    guard reply.get("workspace") is Some(workspace) else {
      fail(
        "580px should fit by folding the inspector: \{Json::object(reply).stringify()}",
      )
    }
    assert_eq(workspace, saved)
    assert_eq(reply["hidden"], ["inspector-group"])
    assert_eq(reply["restoration"], {
      "inspector-group": { "width": 633, "height": 259 },
    })
  }
  req["previous"] = narrow["hidden"]
  req["width"] = 632
  assert_eq(send(req)["hidden"], ["inspector-group"])
  req["width"] = 633
  let restored = send(req)
  assert_eq(restored["hidden"], [])
  assert_true(
    restored["groups"]
    is { "inspector-group": { "width": Number(200.0, ..), .. }, .. },
  )
}

///|
test "dispatch can dock from a zero-minimum zero-ratio group made visible by a fixed width" {
  let saved = tools_zero_workspace(Horizontal, ratio=0)
  let req = request(saved, 330)
  req["sizing"] = { "source": { "fixedWidth": 150 } }
  let initial = send(req)
  assert_true(
    initial["groups"] is { "source": { "width": Number(150.0, ..), .. }, .. },
  )
  req["action"] = { "type": "preview", "id": "moved", "x": 243, "y": 40 }
  let preview = send(req)
  guard preview.get("workspace") is Some(workspace) else {
    fail(
      "the fixed-width source is visible: \{Json::object(preview).stringify()}",
    )
  }
  assert_eq(workspace, saved)
  assert_eq(preview["preview"], { "x": 0, "y": 0, "width": 330, "height": 80 })
  req["action"] = { "type": "dock", "id": "moved", "x": 243, "y": 40 }
  let docked = send(req)
  assert_eq(docked["groups"], { "anchor": preview["preview"] })
  assert_true(
    docked["workspace"]
    is { "root": { "id": String("anchor"), "active": String("moved"), .. }, .. },
  )
}

///|
test "dispatch returns the original complete response when a fixed divider cannot move" {
  let saved = tools_zero_workspace(Horizontal)
  let req = request(saved, 600)
  req["sizing"] = { "source": { "fixedWidth": 220 } }
  let before = send(req)
  assert_true(
    before["dividers"] is { "split": { "x": Number(220.0, ..), .. }, .. },
  )
  for delta in [12, -12] {
    req["action"] = {
      "type": "drag",
      "id": "split",
      "delta": @json.to_json(delta),
    }
    let after = send(req)
    assert_eq(after["dividers"], before["dividers"])
    assert_eq(after["workspace"], saved)
    assert_eq(after, before)
  }
}

///|
test "dispatch reports sizing conflicts before restoring or folding an open group" {
  let req = request(fixture(), 180, previous=["dock-group-1"])
  req["sizing"] = { "dock-group-1": { "fixedWidth": 90 } }
  let reply = send(req)
  tools_expect_error(reply, "dock-group-1")
  assert_eq(
    reply["error"],
    Json::string("Group dock-group-1: fixed width 90 is below the minimum 100."),
  )
}
