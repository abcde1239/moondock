///|
test "manager quickstart" {
  guard @dock.Workspace::new(None) is Ok(initial) else { fail("empty") }
  let m = @manager.Manager::new(initial, limit=20)
  let size : @dock.Size = { width: 120, height: 80, }
  assert_true(
    m.batch([
      Add("main", "editor", size),
      Add("main", "outline", size),
      Split("outline", "main", Right, "columns", "tools", 7000),
    ])
    is Ok(true),
  )
  assert_eq(m.snapshot().group_of_tab("outline"), Some("tools"))
  assert_true(m.undo())
}

///|
fn tab_command_manager() -> @manager.Manager raise {
  let size : @dock.Size = { width: 120, height: 80, }
  let root : @dock.Node = Group(
    "main",
    [
      { id: "left", minimum: size, closed: false, },
      { id: "anchor", minimum: size, closed: false, },
      { id: "closed", minimum: size, closed: true, },
      { id: "right", minimum: size, closed: false, },
      { id: "last", minimum: size, closed: false, },
    ],
    Some("last"),
  )
  guard @dock.Workspace::new(Some(root)) is Ok(initial) else { fail("initial") }
  @manager.Manager::new(initial)
}

///|
test "manager scoped close commands each publish once and undo in one step" {
  let m = tab_command_manager()
  let changes = []
  let unsubscribe = m.subscribe(fn(change, _) { changes.push(change) })
  assert_true(m.open_tab_ids("main") is Ok(["left", "anchor", "right", "last"]))
  assert_true(m.execute(CloseTabsToRight("anchor")) is Ok(true))
  assert_true(m.open_tab_ids("main") is Ok(["left", "anchor"]))
  assert_true(m.execute(CloseOtherTabs("anchor")) is Ok(true))
  assert_true(m.open_tab_ids("main") is Ok(["anchor"]))
  assert_true(m.undo())
  assert_true(m.open_tab_ids("main") is Ok(["left", "anchor"]))
  assert_true(m.undo())
  assert_true(m.open_tab_ids("main") is Ok(["left", "anchor", "right", "last"]))
  assert_false(m.undo())
  assert_true(m.redo())
  assert_true(m.redo())
  assert_true(m.open_tab_ids("main") is Ok(["anchor"]))
  assert_true(changes is [Committed, Committed, Undone, Undone, Redone, Redone])
  unsubscribe()
}

///|
test "manager scoped close uses the batch candidate and keeps redo on errors or no-ops" {
  let m = tab_command_manager()
  let changes = []
  let unsubscribe = m.subscribe(fn(change, _) { changes.push(change) })
  let original = m.snapshot()
  assert_true(m.execute(CloseOtherTabs("anchor")) is Ok(true))
  assert_true(m.undo())
  assert_true(m.execute(CloseTabsToRight("last")) is Ok(false))
  assert_true(
    m.batch([CloseTabsToRight("anchor"), CloseOtherTabs("right")])
    is Err(ClosedTab("right")),
  )
  assert_true(m.snapshot().same_layout(original))
  assert_true(m.open_tab_ids("missing") is Err(UnknownNode("missing")))
  assert_true(changes is [Committed, Undone])
  assert_true(m.redo())
  assert_true(m.execute(CloseOtherTabs("anchor")) is Ok(false))
  assert_true(changes is [Committed, Undone, Redone])
  assert_true(m.undo())
  let size : @dock.Size = { width: 120, height: 80, }
  assert_true(
    m.batch([Add("main", "new", size), CloseTabsToRight("last")]) is Ok(true),
  )
  assert_true(m.snapshot().find_tab("new") is Some({ closed: true, .. }))
  assert_false(m.redo())
  assert_true(m.undo())
  assert_true(m.snapshot().same_layout(original))
  unsubscribe()
}
