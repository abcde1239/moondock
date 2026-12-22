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
