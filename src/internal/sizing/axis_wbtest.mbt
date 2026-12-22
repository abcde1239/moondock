///|
test "serial minimum checks the Int32 boundary while cap and preference saturate" {
  let limit : Int32 = 2147483647
  let a : Band = { min: limit - 5, cap: limit, preferred: Some(limit), }
  let b : Band = { min: 2, cap: 8, preferred: None, }
  guard merge_serial(a, b, 3) is Some(merged) else { fail("exact fit") }
  assert_eq(
    (merged.min, merged.cap, merged.preferred),
    (limit, limit, Some(limit)),
  )
  assert_true(merge_serial(a, b, 4) is None)
}

///|
test "merges preserve missing preferences and fall back to minima only when needed" {
  let a : Band = { min: 18, cap: 40, preferred: None, }
  let b : Band = { min: 8, cap: 70, preferred: None, }
  guard merge_serial(a, b, 3) is Some(serial) else { fail("serial fit") }
  let cross = merge_parallel(a, b)
  assert_eq((serial.min, serial.cap, serial.preferred), (29, 113, None))
  assert_eq((cross.min, cross.cap, cross.preferred), (18, 70, None))
  let preferred = { ..b, preferred: Some(12), }
  guard merge_serial(a, preferred, 3) is Some(serial) else {
    fail("serial fit")
  }
  assert_eq(serial.preferred, Some(33))
  assert_eq(merge_parallel(a, preferred).preferred, Some(18))
}

///|
test "allocation clamps the preference and cut to both children's intervals" {
  let a : Band = { min: 20, cap: 75, preferred: Some(25), }
  let b : Band = { min: 10, cap: 80, preferred: None, }
  assert_eq(allocate(120, 0, a, b), (40, Some(40)))
  assert_eq(allocate(120, 5000, a, b), (40, Some(40)))
  assert_eq(allocate(120, 10000, a, b), (75, Some(40)))
  assert_eq(
    allocate(120, 5000, { ..a, preferred: None, }, { ..b, preferred: Some(15), }),
    (75, Some(75)),
  )
  assert_eq(
    allocate(101, 5000, { ..a, preferred: Some(40), }, {
      ..b,
      preferred: Some(30),
    }),
    (55, Some(55)),
  )
  let zero : Band = { min: 0, cap: 0, preferred: Some(0), }
  assert_eq(allocate(0, 10000, zero, zero), (0, Some(0)))
}

///|
test "linear and piecewise maps round down in placement and up in reverse" {
  let limit : Int32 = 2147483647
  let a : Band = { min: 0, cap: limit, preferred: Some(limit), }
  let b : Band = { min: 0, cap: limit, preferred: Some(1), }
  assert_eq(allocate(limit, 5000, a, b), (limit - 1, Some(limit - 1)))
  assert_eq(pixels_for_ratio(limit, 5000, None), 1073741823)
  assert_eq(ratio_for_extent(limit, 1), 1)
  assert_eq(ratio_for_extent(limit, limit), 10000)
  assert_eq(ratio_for_extent(7, 2), 2858)
  assert_eq(pixels_for_ratio(7, 2857, None), 1)
  assert_eq(pixels_for_ratio(7, 2858, None), 2)
  let mid = Some(3)
  assert_eq(ratio_for_extent(10, 2, midpoint=mid), 3334)
  assert_eq(ratio_for_extent(10, 5, midpoint=mid), 6429)
  assert_eq(pixels_for_ratio(10, 6428, mid), 4)
  for extent in 0..<=10 {
    assert_eq(
      pixels_for_ratio(10, ratio_for_extent(10, extent, midpoint=mid), mid),
      extent,
    )
  }
}

///|
test "collapsed midpoint segments keep full-range drag endpoints" {
  assert_eq(ratio_for_extent(7, 0, midpoint=Some(0)), 0)
  assert_eq(ratio_for_extent(7, 1, midpoint=Some(0)), 5715)
  assert_eq(ratio_for_extent(7, 1, midpoint=Some(7)), 715)
  assert_eq(ratio_for_extent(7, 7, midpoint=Some(7)), 10000)
  for mid in [0, 7] {
    for extent in 0..<=7 {
      let ratio = ratio_for_extent(7, extent, midpoint=Some(mid))
      assert_eq(pixels_for_ratio(7, ratio, Some(mid)), extent)
    }
  }
}
