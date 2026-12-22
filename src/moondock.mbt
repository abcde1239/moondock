///|
#derive(Eq, Debug)
pub(all) struct Size {
  width : Int32
  height : Int32
}

///|
pub(all) enum Axis {
  Horizontal
  Vertical
}

///|
pub(all) enum Layout {
  Panel(String, Size)
  Split(Axis, Layout, Layout)
  // First child's preferred share of the span after subtracting the divider.
  SplitRatio(Axis, Int32, Layout, Layout)
}

///|
#derive(Eq, Debug)
pub(all) struct Rect {
  x : Int32
  y : Int32
  width : Int32
  height : Int32
}

///|
#derive(Eq, Debug)
pub(all) enum LayoutError {
  InvalidSize(Size)
  InvalidDivider(Int32)
  InvalidRatio(Int32)
  DuplicateId(String)
  MinimumOverflow
  InsufficientSpace(required~ : Size, available~ : Size)
}

///|
priv enum Measured {
  Leaf(String, Size)
  Branch(Axis, Int32, Size, Measured, Measured)
}

///|
fn Measured::minimum(self : Measured) -> Size {
  match self {
    Leaf(_, s) | Branch(_, _, s, _, _) => s
  }
}

///|
fn combined(
  a : Int32,
  b : Int32,
  divider : Int32,
) -> Result[Int32, LayoutError] {
  if a > 2147483647 - divider - b {
    Err(MinimumOverflow)
  } else {
    Ok(a + divider + b)
  }
}

///|
fn measure(
  tree : Layout,
  divider : Int32,
  seen : Map[String, Unit],
) -> Result[Measured, LayoutError] {
  match tree {
    Panel(id, s) => {
      if s.width < 0 || s.height < 0 {
        return Err(InvalidSize(s))
      }
      if seen.contains(id) {
        return Err(DuplicateId(id))
      }
      seen[id] = ()
      Ok(Leaf(id, s))
    }
    Split(axis, left, right) =>
      measure_split(axis, 5000, left, right, divider, seen)
    SplitRatio(axis, ratio, left, right) => {
      if ratio < 0 || ratio > 10000 {
        return Err(InvalidRatio(ratio))
      }
      measure_split(axis, ratio, left, right, divider, seen)
    }
  }
}

///|
fn measure_split(
  axis : Axis,
  ratio : Int32,
  left : Layout,
  right : Layout,
  divider : Int32,
  seen : Map[String, Unit],
) -> Result[Measured, LayoutError] {
  let a = match measure(left, divider, seen) {
    Ok(value) => value
    Err(e) => return Err(e)
  }
  let b = match measure(right, divider, seen) {
    Ok(value) => value
    Err(e) => return Err(e)
  }
  let sa = a.minimum()
  let sb = b.minimum()
  let size : Size = match axis {
    Horizontal => {
      let width = match combined(sa.width, sb.width, divider) {
        Ok(value) => value
        Err(e) => return Err(e)
      }
      { width, height: sa.height.max(sb.height), }
    }
    Vertical => {
      let height = match combined(sa.height, sb.height, divider) {
        Ok(value) => value
        Err(e) => return Err(e)
      }
      { width: sa.width.max(sb.width), height, }
    }
  }
  Ok(Branch(axis, ratio, size, a, b))
}

///|
// Clamp the preference without changing it; the second child takes the remainder.
fn cut(span : Int32, ratio : Int32, first : Int32, second : Int32) -> Int32 {
  let preferred = (span.to_int64() * ratio.to_int64() / 10000L).to_int()
  preferred.max(first).min(span - second)
}

///|
fn place(
  node : Measured,
  r : Rect,
  divider : Int32,
  out : Map[String, Rect],
) -> Unit {
  match node {
    Leaf(id, _) => out[id] = r
    Branch(axis, ratio, _, a, b) => {
      let (first, second) : (Rect, Rect) = match axis {
        Horizontal => {
          let span = r.width - divider
          let n = cut(span, ratio, a.minimum().width, b.minimum().width)
          ({ ..r, width: n, }, { ..r, x: r.x + n + divider, width: span - n, })
        }
        Vertical => {
          let span = r.height - divider
          let n = cut(span, ratio, a.minimum().height, b.minimum().height)
          (
            { ..r, height: n, },
            { ..r, y: r.y + n + divider, height: span - n, },
          )
        }
      }
      place(a, first, divider, out)
      place(b, second, divider, out)
    }
  }
}

///|
fn validate_layout_inputs(
  available : Size,
  divider : Int32,
) -> Result[Unit, LayoutError] {
  if divider < 0 {
    return Err(InvalidDivider(divider))
  }
  if available.width < 0 || available.height < 0 {
    return Err(InvalidSize(available))
  }
  Ok(())
}

///|
/// Measure before placing any panel. Coordinates start at the top left.
pub fn Layout::solve(
  self : Layout,
  available : Size,
  divider~ : Int32,
) -> Result[Map[String, Rect], LayoutError] {
  if validate_layout_inputs(available, divider) is Err(error) {
    return Err(error)
  }
  let root = match measure(self, divider, {}) {
    Ok(value) => value
    Err(e) => return Err(e)
  }
  let required = root.minimum()
  if available.width < required.width || available.height < required.height {
    return Err(InsufficientSpace(required~, available~))
  }
  let out : Map[String, Rect] = Map([])
  place(
    root,
    { x: 0, y: 0, width: available.width, height: available.height, },
    divider,
    out,
  )
  Ok(out)
}
