///|
test "API example: one atomic batch with bounded history and non-reentrant notifications" {
  guard @dock.Workspace::new(None) is Ok(initial) else { fail("empty") }
  let manager = Manager::new(initial, limit=1)
  let changes = []
  let unsubscribe = manager.subscribe(fn(change, _) {
    changes.push(change)
    ignore(manager.undo())
  })
  let size : @dock.Size = { width: 120, height: 80, }
  assert_true(
    manager.batch([
      Add("main", "a", size),
      Add("main", "b", size),
      Split("b", "main", Right, "s", "tools", 6500),
    ])
    is Ok(true),
  )
  let saved = manager.snapshot()
  assert_eq(saved.group_of_tab("b"), Some("tools"))
  assert_true(
    manager.batch([Remove("a"), Activate("missing")]) is Err(UnknownTab(_)),
  )
  assert_true(saved.same_layout(manager.snapshot()))
  assert_true(manager.undo())
  assert_true(manager.snapshot().same_layout(initial))
  assert_true(manager.execute(Replace(initial)) is Ok(false))
  assert_true(manager.redo())
  unsubscribe()
  assert_true(manager.execute(Close("a")) is Ok(true))
  assert_true(manager.undo())
  assert_false(manager.undo())
  assert_true(manager.execute(Resize("s", 4000)) is Ok(true))
  assert_false(manager.redo())
  assert_eq(changes.length(), 3)
}
