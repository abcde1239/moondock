///|
fn[T] persistence_ok(value : Result[T, String]) -> T raise {
  match value {
    Ok(value) => value
    Err(message) => fail(message)
  }
}

///|
fn persistence_group(id : String) -> String {
  "{\"type\":\"group\",\"id\":\"\{id}\",\"tabs\":[],\"active\":null}"
}

///|
fn persistence_document(root : String) -> String {
  "{\"schema\":1,\"root\":\{root}}"
}

///|
fn persistence_group_with_tab(
  width : String,
  height : String,
  closed : String,
  active : String,
) -> String {
  "{\"type\":\"group\",\"id\":\"group\",\"tabs\":[{\"id\":\"tab\",\"width\":\{width},\"height\":\{height},\"closed\":\{closed}}],\"active\":\{active}}"
}

///|
fn persistence_split(
  id : String,
  axis : String,
  ratio : String,
  first : String,
  second : String,
) -> String {
  "{\"type\":\"split\",\"id\":\"\{id}\",\"axis\":\"\{axis}\",\"ratio\":\{ratio},\"first\":\{first},\"second\":\{second}}"
}

///|
test "workspace persistence distinguishes an absent root from an empty group" {
  let empty = persistence_ok(
    @moondock.Workspace::load_json(" { \"root\": null, \"schema\": 1 } "),
  )
  assert_eq(empty.save_json(), persistence_document("null"))
  let group = persistence_ok(
    @moondock.Workspace::load_json(
      persistence_document(persistence_group("empty")),
    ),
  )
  assert_true(group.find_node("empty") is Some(Group("empty", [], None)))
  assert_eq(group.save_json(), persistence_document(persistence_group("empty")))
}

///|
test "workspace persistence preserves original splits, escaped IDs, order, and closed tabs" {
  let tab_id = "编辑 \"\\\n[]{} 😀" + "[".repeat(80)
  let open : @moondock.Tab = {
    id: tab_id,
    minimum: { width: 13, height: 8, },
    closed: false,
  }
  let inactive : @moondock.Tab = {
    id: "inactive",
    minimum: { width: 20, height: 9, },
    closed: false,
  }
  let hidden : @moondock.Tab = {
    id: "hidden",
    minimum: { width: 2147483647, height: 0, },
    closed: true,
  }
  let root : @moondock.Node = Split(
    "root",
    Horizontal,
    2718,
    Group("visible", [inactive, open], Some(tab_id)),
    Split(
      "hidden-branch",
      Vertical,
      10000,
      Group("closed", [hidden], None),
      Group("empty", [], None),
    ),
  )
  let original = @moondock.Workspace::new(Some(root)).unwrap()
  let encoded = original.save_json()
  let loaded = persistence_ok(@moondock.Workspace::load_json(encoded))
  assert_eq(loaded.save_json(), encoded)
  guard loaded.find_node("root")
    is Some(
      Split(
        "root",
        Horizontal,
        2718,
        Group("visible", [first, second], Some(active)),
        Split(
          "hidden-branch",
          Vertical,
          10000,
          Group("closed", [third], None),
          Group("empty", [], None),
        ),
      ),
    ) else {
    fail("original node shape was not restored")
  }
  assert_eq(active, tab_id)
  assert_eq(first.id, "inactive")
  assert_eq(second.id, tab_id)
  assert_eq(second.minimum, open.minimum)
  assert_true(third.closed)
  assert_eq(third.minimum, hidden.minimum)
  assert_true(
    loaded.reopen("hidden").unwrap().find_tab("hidden")
    is Some({ closed: false, .. }),
  )
  let size : @moondock.Size = { width: 50, height: 40, }
  assert_eq(
    loaded.solve(size, divider=2).unwrap(),
    original.solve(size, divider=2).unwrap(),
  )
}

///|
test "workspace persistence rejects malformed JSON and schema objects" {
  for
    text in [
      "", "[]", "null", "{}", "{\"schema\":1}", "{\"root\":null}", "{\"schema\":2,\"root\":null}",
      "{\"schema\":\"1\",\"root\":null}", "{\"schema\":1.0,\"root\":null}", "{\"schema\":1e0,\"root\":null}",
      "{\"schema\":1,\"root\":false}", "{\"schema\":1,\"root\":null,\"extra\":0}",
      "{\"schema\":1,\"root\":null,\"root\":null}", "{\"schema\":1,\"root\":null} []",
      "{'schema':1,'root':null}", "{\"schema\":1,\"root\":null,}", "{\"schema\":1,\"root\":{\"type\":\"group\",\"id\":\"a\",\"id\":\"b\",\"tabs\":[],\"active\":null}}",
      "{\"schema\":1,\"root\":{\"type\":\"other\"}}",
    ] {
    assert_true(
      @moondock.Workspace::load_json(text) is Err(message) && message != "",
      msg=text,
    )
  }
}

///|
test "workspace persistence rejects non-integers, overflow and invalid field types" {
  for
    number in [
      "0.1", "1.00000000000000000001", "1e-400", "2147483648", "-2147483649", "999999999999999999999999999",
      "\"0\"", "true", "null",
    ] {
    assert_true(
      @moondock.Workspace::load_json(
        persistence_document(
          persistence_group_with_tab(number, "0", "false", "\"tab\""),
        ),
      )
      is Err(_),
      msg=number,
    )
    assert_true(
      @moondock.Workspace::load_json(
        persistence_document(
          persistence_split(
            "split",
            "horizontal",
            number,
            persistence_group("a"),
            persistence_group("b"),
          ),
        ),
      )
      is Err(_),
      msg=number,
    )
  }
  for
    root in [
      persistence_group_with_tab("0", "-1", "true", "null"),
      persistence_group_with_tab("0", "0", "0", "null"),
      persistence_group_with_tab("0", "0", "true", "false"),
      persistence_split(
        "split",
        "diagonal",
        "5000",
        persistence_group("a"),
        persistence_group("b"),
      ),
      persistence_split(
        "split",
        "vertical",
        "10001",
        persistence_group("a"),
        persistence_group("b"),
      ),
      persistence_split(
        "split",
        "vertical",
        "0",
        "null",
        persistence_group("b"),
      ),
    ] {
    assert_true(
      @moondock.Workspace::load_json(persistence_document(root)) is Err(_),
      msg=root,
    )
  }
}

///|
test "workspace persistence uses workspace ID and active-tab invariants" {
  for
    root in [
      persistence_group(""),
      persistence_group_with_tab("0", "0", "false", "null"),
      persistence_group_with_tab("0", "0", "true", "\"tab\""),
      persistence_group_with_tab("0", "0", "false", "\"missing\""),
      persistence_split(
        "split",
        "horizontal",
        "5000",
        persistence_group("a"),
        persistence_group("a"),
      ),
      persistence_split(
        "tab",
        "horizontal",
        "5000",
        persistence_group("a"),
        persistence_group_with_tab("0", "0", "true", "null"),
      ),
    ] {
    assert_true(
      @moondock.Workspace::load_json(persistence_document(root)) is Err(_),
      msg=root,
    )
  }
}

///|
test "workspace persistence enforces bounded depth before decoding" {
  let mut root = persistence_group_with_tab("0", "0", "false", "\"tab\"")
  for i in 1..<64 {
    root = persistence_split(
      "split-\{i}",
      "horizontal",
      "5000",
      root,
      persistence_group("peer-\{i}"),
    )
  }
  assert_true(
    @moondock.Workspace::load_json(persistence_document(root)) is Ok(_),
  )
  root = persistence_split(
    "too-deep",
    "vertical",
    "5000",
    root,
    persistence_group("peer"),
  )
  assert_true(
    @moondock.Workspace::load_json(persistence_document(root)) is Err(_),
  )
  // Empty groups at level 65 fit the JSON cap, but exceed the node cap.
  let mut empty_chain = persistence_group("deep-empty")
  for i in 1..<=64 {
    empty_chain = persistence_split(
      "empty-split-\{i}",
      "vertical",
      "0",
      empty_chain,
      persistence_group("empty-peer-\{i}"),
    )
  }
  assert_true(
    @moondock.Workspace::load_json(persistence_document(empty_chain))
    is Err(message) &&
    message.contains("tree depth"),
  )

  let deeply_nested_array = "[".repeat(4096) + "0" + "]".repeat(4096)
  assert_true(
    @moondock.Workspace::load_json(persistence_document(deeply_nested_array))
    is Err(_),
  )
}

///|
fn persistence_wrap_node(
  node : @moondock.Node,
  levels : Int32,
) -> @moondock.Node {
  let mut root = node
  for i in 0..<levels {
    root = Split(
      "wrap-\{i}",
      Horizontal,
      5000,
      root,
      Group("peer-\{i}", [], None),
    )
  }
  root
}

///|
fn persistence_assert_round_trip(workspace : @moondock.Workspace) -> Unit raise {
  assert_eq(workspace.validate(), Ok(()))
  let json = workspace.save_json()
  assert_eq(
    persistence_ok(@moondock.Workspace::load_json(json)).save_json(),
    json,
  )
}

///|
test "workspace creation shares the persistence depth limit but plain Layout does not" {
  let leaf : @moondock.Node = Group("leaf", [], None)
  let at_limit = @moondock.Workspace::new(Some(persistence_wrap_node(leaf, 63))).unwrap()
  persistence_assert_round_trip(at_limit)
  assert_true(
    @moondock.Workspace::new(Some(persistence_wrap_node(leaf, 64)))
    is Err(DepthLimit(64)),
  )

  let minimum : @moondock.Size = { width: 0, height: 0, }
  let mut layout : @moondock.Layout = Panel("deep", minimum)
  for i in 0..<64 {
    layout = Split(Horizontal, layout, Panel("panel-\{i}", minimum))
  }
  assert_eq(
    layout.solve({ width: 128, height: 1, }, divider=0).unwrap().length(),
    65,
  )
}

///|
test "edge dock may reach depth 64 but rejects depth 65 without changing the workspace" {
  let leaf : @moondock.Node = Group(
    "target",
    [
      { id: "moving", minimum: { width: 0, height: 0, }, closed: false, },
      { id: "staying", minimum: { width: 0, height: 0, }, closed: false, },
    ],
    Some("moving"),
  )
  let request : @moondock.DockRequest = {
    tab_id: "moving",
    target_group: "target",
    zone: Left,
    new_ids: Some(("new-split", "new-group")),
  }
  let size : @moondock.Size = { width: 64, height: 64, }
  let at_63 = @moondock.Workspace::new(Some(persistence_wrap_node(leaf, 62))).unwrap()
  let plan = at_63.preview_dock(request, size, divider=0).unwrap()
  assert_eq(plan.rect(), { x: 0, y: 0, width: 32, height: 64, })
  persistence_assert_round_trip(plan.commit())

  let at_64 = @moondock.Workspace::new(Some(persistence_wrap_node(leaf, 63))).unwrap()
  let before = at_64.save_json()
  assert_true(
    at_64.preview_dock(request, size, divider=0) is Err(DepthLimit(64)),
  )
  assert_eq(at_64.save_json(), before)
  persistence_assert_round_trip(at_64)
}

///|
test "edge dock checks final depth after pruning an empty source" {
  let source : @moondock.Node = Group(
    "source",
    [{ id: "moving", minimum: { width: 0, height: 0, }, closed: false, }],
    Some("moving"),
  )
  let target : @moondock.Node = Group(
    "target",
    [{ id: "staying", minimum: { width: 0, height: 0, }, closed: false, }],
    Some("staying"),
  )
  let root = persistence_wrap_node(
    Split("old-split", Horizontal, 5000, source, target),
    62,
  )
  let workspace = @moondock.Workspace::new(Some(root)).unwrap()
  let request : @moondock.DockRequest = {
    tab_id: "moving",
    target_group: "target",
    zone: Right,
    new_ids: Some(("new-split", "new-group")),
  }
  let plan = workspace
    .preview_dock(request, { width: 64, height: 64, }, divider=0)
    .unwrap()
  let candidate = plan.commit()
  assert_true(candidate.find_node("old-split") is None)
  assert_true(candidate.find_node("new-split") is Some(_))
  persistence_assert_round_trip(candidate)
}

///|
test "embedded workspace values round trip and reject invalid numeric values" {
  let source = persistence_document(
    persistence_group_with_tab("64", "48", "false", "\"tab\""),
  )
  let workspace = persistence_ok(@moondock.Workspace::load_json(source))
  let embedded = workspace.to_json_value()
  let restored = persistence_ok(@moondock.Workspace::from_json_value(embedded))
  assert_eq(restored.save_json(), workspace.save_json())
  assert_true(
    @moondock.Workspace::from_json_value({ "schema": 1.5, "root": Json::null() })
    is Err(_),
  )
  assert_true(
    @moondock.Workspace::from_json_value({
      "schema": 1,
      "root": Json::null(),
      "extra": true,
    })
    is Err(_),
  )
}
