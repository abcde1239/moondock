///|
fn nested() -> @moondock.Layout {
  Split(
    Horizontal,
    Panel("left", { width: 5, height: 4, }),
    Split(
      Vertical,
      Panel("top", { width: 9, height: 7, }),
      Panel("bottom", { width: 6, height: 3, }),
    ),
  )
}

///|
test "nested splits: odd pixels go to second child" {
  guard nested().solve({ width: 25, height: 19, }, divider=2) is Ok(p) else {
    fail("unexpected error")
  }
  assert_eq(p["left"], { x: 0, y: 0, width: 11, height: 19, })
  assert_eq(p["top"], { x: 13, y: 0, width: 12, height: 8, })
  assert_eq(p["bottom"], { x: 13, y: 10, width: 12, height: 9, })
}

///|
test "exact minimum clamps both axes" {
  guard nested().solve({ width: 16, height: 12, }, divider=2) is Ok(p) else {
    fail("exact fit rejected")
  }
  assert_eq(p["left"], { x: 0, y: 0, width: 5, height: 12, })
  assert_eq(p["top"], { x: 7, y: 0, width: 9, height: 7, })
  assert_eq(p["bottom"], { x: 7, y: 9, width: 9, height: 3, })
}

///|
test "one pixel short on either axis returns both sizes" {
  for
    available in (
      [
        { width: 15, height: 12, },
        { width: 16, height: 11, },
        { width: 0, height: 0, },
      ] : Array[@moondock.Size]) {
    assert_eq(
      nested().solve(available, divider=2),
      Err(InsufficientSpace(required={ width: 16, height: 12, }, available~)),
    )
  }
}

///|
test "conservation, panel minima and disjoint bounds across viewport sizes" {
  let tree = nested()
  for d in 0..<5 {
    for w in (14 + d)..<(45 + d) {
      for h in (10 + d)..<(37 + d) {
        guard tree.solve({ width: w, height: h, }, divider=d) is Ok(p) else {
          fail("feasible layout rejected")
        }
        let a = p["left"]
        let b = p["top"]
        let c = p["bottom"]
        assert_true(
          a.width >= 5 &&
          a.height >= 4 &&
          b.width >= 9 &&
          b.height >= 7 &&
          c.width >= 6 &&
          c.height >= 3,
        )
        assert_true(a.x == 0 && a.y == 0 && a.height == h)
        assert_true(b.x == a.width + d && b.y == 0 && b.x + b.width == w)
        assert_true(
          c.x == b.x &&
          c.width == b.width &&
          c.y == b.height + d &&
          c.y + c.height == h,
        )
      }
    }
  }
}

///|
test "duplicate panel IDs cannot overwrite results" {
  let size : @moondock.Size = { width: 1, height: 1, }
  let leaf : @moondock.Layout = Panel("same", size)
  let tree : @moondock.Layout = Split(Vertical, leaf, leaf)
  assert_true(tree.solve(size, divider=0) is Err(DuplicateId("same")))
}

///|
test "negative inputs and overflow rejected" {
  let bad : @moondock.Size = { width: -1, height: 0, }
  let max : @moondock.Size = { width: 2147483647, height: 0, }
  let leaf : @moondock.Layout = Panel("bad", bad)
  assert_true(leaf.solve(max, divider=0) is Err(InvalidSize(_)))
  assert_true(nested().solve(bad, divider=0) is Err(InvalidSize(_)))
  assert_true(nested().solve(max, divider=-1) is Err(InvalidDivider(_)))
  let tree : @moondock.Layout = Split(
    Horizontal,
    Panel("big", max),
    Panel("small", { width: 0, height: 0, }),
  )
  assert_true(tree.solve(max, divider=1) is Err(MinimumOverflow))
}
