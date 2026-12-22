///|
fn ratio_panel(id : String, width : Int32) -> @moondock.Layout {
  Panel(id, { width, height: 0, })
}

///|
fn ratio_pair(ratio : Int32, a : Int32, b : Int32) -> @moondock.Layout {
  SplitRatio(Horizontal, ratio, ratio_panel("a", a), ratio_panel("b", b))
}

///|
test "default split equals 5000 bp; odd distributable pixel goes to second panel" {
  let tree : @moondock.Layout = Split(
    Horizontal,
    ratio_panel("a", 0),
    ratio_panel("b", 0),
  )
  let size : @moondock.Size = { width: 19, height: 5, }
  let result = ratio_pair(5000, 0, 0).solve(size, divider=4)
  assert_eq(tree.solve(size, divider=4), result)
  guard result is Ok(p) else { fail("expected a feasible split") }
  assert_eq(p["a"], { x: 0, y: 0, width: 7, height: 5, })
  assert_eq(p["b"], { x: 11, y: 0, width: 8, height: 5, })
}

///|
test "ratio endpoints are inclusive and out-of-range values are diagnosed" {
  let size : @moondock.Size = { width: 19, height: 5, }
  for ratio in [0, 10000] {
    guard ratio_pair(ratio, 0, 0).solve(size, divider=4) is Ok(p) else {
      fail("valid endpoint rejected")
    }
    let cut = if ratio == 0 { 0 } else { 15 }
    assert_eq(p["a"], { x: 0, y: 0, width: cut, height: 5, })
    assert_eq(p["b"], { x: cut + 4, y: 0, width: 15 - cut, height: 5, })
  }
  for ratio in [-1, 10001] {
    assert_eq(
      ratio_pair(ratio, 0, 0).solve(size, divider=4),
      Err(InvalidRatio(ratio)),
    )
  }
}

///|
test "ratio increases the first width monotonically without breaking geometry" {
  for d in [0, 3, 8] {
    for w in (5 + d)..<(25 + d) {
      let mut previous = 0
      for ratio in [0, 1, 2000, 3333, 5000, 7500, 9999, 10000] {
        guard ratio_pair(ratio, 2, 3).solve({ width: w, height: 5, }, divider=d)
          is Ok(p) else {
          fail("feasible layout rejected")
        }
        let a = p["a"]
        let b = p["b"]
        assert_true(a.width >= previous && a.width >= 2 && b.width >= 3)
        assert_true(a.x == 0 && a.y == 0 && a.height == 5)
        assert_true(b.x == a.width + d && b.x + b.width == w)
        assert_true(b.y == 0 && b.height == 5)
        if ratio == 0 {
          assert_eq(a.width, 2)
        }
        if ratio == 10000 {
          assert_eq(b.width, 3)
        }
        previous = a.width
      }
    }
  }
}

///|
test "ratio handles Int32 max and a divider-only extent" {
  let tree = ratio_pair(9999, 0, 0)
  guard tree.solve({ width: 2147483647, height: 1, }, divider=0) is Ok(p) else {
    fail("Int32 max viewport rejected")
  }
  assert_eq(p["a"], { x: 0, y: 0, width: 2147268898, height: 1, })
  assert_eq(p["b"], { x: 2147268898, y: 0, width: 214749, height: 1, })
  guard tree.solve({ width: 8, height: 1, }, divider=8) is Ok(z) else {
    fail("zero distributable span rejected")
  }
  assert_eq(z["a"], { x: 0, y: 0, width: 0, height: 1, })
  assert_eq(z["b"], { x: 8, y: 0, width: 0, height: 1, })
}

///|
test "resize clamps to minima, diagnoses shortage, and restores the requested ratio" {
  let tree = ratio_pair(2000, 200, 300)
  for entry in [(1508, 300), (708, 200), (508, 200), (507, 0), (1508, 300)] {
    let (width, cut) = entry
    let available : @moondock.Size = { width, height: 32, }
    let result = tree.solve(available, divider=8)
    if width == 507 {
      assert_eq(
        result,
        Err(InsufficientSpace(required={ width: 508, height: 0, }, available~)),
      )
    } else {
      guard result is Ok(p) else { fail("feasible resize rejected") }
      assert_eq(p["a"], { x: 0, y: 0, width: cut, height: 32, })
      assert_eq(p["b"], {
        x: cut + 8,
        y: 0,
        width: width - cut - 8,
        height: 32,
      })
    }
  }
}

///|
test "nested docking ratios use each split's local extent" {
  let tree : @moondock.Layout = SplitRatio(
    Horizontal,
    2000,
    ratio_panel("Explorer", 0),
    SplitRatio(
      Horizontal,
      7500,
      SplitRatio(
        Vertical,
        7000,
        ratio_panel("Editor", 0),
        ratio_panel("Terminal", 0),
      ),
      ratio_panel("Inspector", 0),
    ),
  )
  guard tree.solve({ width: 1208, height: 808, }, divider=8) is Ok(p) else {
    fail("nested layout rejected")
  }
  assert_eq(p["Explorer"], { x: 0, y: 0, width: 240, height: 808, })
  assert_eq(p["Editor"], { x: 248, y: 0, width: 714, height: 560, })
  assert_eq(p["Terminal"], { x: 248, y: 568, width: 714, height: 240, })
  assert_eq(p["Inspector"], { x: 970, y: 0, width: 238, height: 808, })
}
