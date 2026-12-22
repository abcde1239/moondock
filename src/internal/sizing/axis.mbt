///|
/// A nonnegative allocation interval and its optional soft preference.
pub(all) struct Band {
  min : Int32
  cap : Int32
  preferred : Int32?
}

///|
fn sum(a : Int32, b : Int32, divider : Int32) -> Int64 {
  a.to_int64() + b.to_int64() + divider.to_int64()
}

///|
/// Combine split-axis intervals. Overflow in the required minimum is a
/// failure; caps and preferences saturate at the maximum representable span.
pub fn merge_serial(a : Band, b : Band, divider : Int32) -> Band? {
  let minimum = sum(a.min, b.min, divider)
  if minimum > 2147483647L {
    return None
  }
  let preferred = match (a.preferred, b.preferred) {
    (None, None) => None
    _ =>
      Some(
        sum(a.preferred.unwrap_or(a.min), b.preferred.unwrap_or(b.min), divider)
        .min(2147483647L)
        .to_int(),
      )
  }
  Some({
    min: minimum.to_int(),
    cap: sum(a.cap, b.cap, divider).min(2147483647L).to_int(),
    preferred,
  })
}

///|
/// On the cross axis, one capped child need not constrain its sibling.
pub fn merge_parallel(a : Band, b : Band) -> Band {
  let preferred = match (a.preferred, b.preferred) {
    (None, None) => None
    _ => Some(a.preferred.unwrap_or(a.min).max(b.preferred.unwrap_or(b.min)))
  }
  { min: a.min.max(b.min), cap: a.cap.max(b.cap), preferred, }
}

///|
fn preferred_midpoint(
  span : Int32,
  a : Band,
  b : Band,
  low : Int32,
  high : Int32,
) -> Int32? {
  let preferred = match (a.preferred, b.preferred) {
    (None, None) => return None
    (Some(x), None) => x
    (None, Some(y)) => span - y
    (Some(x), Some(y)) =>
      ((span.to_int64() + x.to_int64() - y.to_int64()) / 2L).to_int()
  }
  Some(preferred.max(low).min(high))
}

///|
fn pixels_for_ratio(span : Int32, ratio : Int32, midpoint : Int32?) -> Int32 {
  let bp = ratio.to_int64()
  match midpoint {
    None => (span.to_int64() * bp / 10000L).to_int()
    Some(mid) =>
      if ratio <= 5000 {
        (mid.to_int64() * bp / 5000L).to_int()
      } else {
        mid + ((span - mid).to_int64() * (bp - 5000L) / 5000L).to_int()
      }
  }
}

///|
/// Return the first child's extent and the optional 5000bp point for dragging.
/// The caller has already removed the divider and ensured the span is feasible.
pub fn allocate(
  span : Int32,
  ratio : Int32,
  a : Band,
  b : Band,
) -> (Int32, Int32?) {
  let low = a.min.max(span - b.cap)
  let high = a.cap.min(span - b.min)
  let midpoint = preferred_midpoint(span, a, b, low, high)
  (pixels_for_ratio(span, ratio, midpoint).max(low).min(high), midpoint)
}

///|
fn ceil_scale(extent : Int64, span : Int64, basis : Int64) -> Int64 {
  (extent * basis + span - 1L) / span
}

///|
/// Invert the placement map for a positive span and an in-range extent.
/// Round up to offset placement rounding down. At a collapsed segment's
/// endpoint, retain the full ratio range and avoid dividing by zero.
pub fn ratio_for_extent(
  span : Int32,
  extent : Int32,
  midpoint~ : Int32? = None,
) -> Int32 {
  let net = span.to_int64()
  let px = extent.to_int64()
  let ratio = match midpoint {
    Some(midpoint) => {
      let mid = midpoint.to_int64()
      if px == 0L {
        0L
      } else if px == net {
        10000L
      } else if px <= mid {
        ceil_scale(px, mid, 5000L)
      } else {
        5000L + ceil_scale(px - mid, net - mid, 5000L)
      }
    }
    None => ceil_scale(px, net, 10000L)
  }
  ratio.to_int()
}
