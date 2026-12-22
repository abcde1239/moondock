///|
priv struct SizingBounds {
  width : @sizing.Band
  height : @sizing.Band
}

///|
priv enum SizedTree {
  SizedGroup(String, SizingBounds)
  SizedSplit(String, Axis, Int32, SizingBounds, SizedTree, SizedTree)
}

///|
fn SizedTree::bounds(self : SizedTree) -> SizingBounds {
  match self {
    SizedGroup(_, bounds) | SizedSplit(_, _, _, bounds, _, _) => bounds
  }
}

///|
fn SizedTree::minimum(self : SizedTree) -> Size {
  let limits = self.bounds()
  { width: limits.width.min, height: limits.height.min, }
}

///|
fn SizingBounds::along(self : SizingBounds, axis : Axis) -> @sizing.Band {
  match axis {
    Horizontal => self.width
    Vertical => self.height
  }
}

///|
fn sizing_leaf_band(
  id : String,
  axis : String,
  minimum : Int32,
  maximum : Int32?,
  preferred : Int32?,
  fixed : Int32?,
) -> Result[@sizing.Band, String] {
  let cap = maximum.unwrap_or(2147483647)
  if cap < minimum {
    return Err(
      "Group \{id}: max \{axis} \{cap} is below the minimum \{minimum}.",
    )
  }
  if preferred is Some(pixels) && pixels < 0 {
    return Err("Group \{id}: preferred \{axis} must be nonnegative.")
  }
  if fixed is Some(pixels) {
    if pixels < minimum {
      return Err(
        "Group \{id}: fixed \{axis} \{pixels} is below the minimum \{minimum}.",
      )
    }
    if pixels > cap {
      return Err(
        "Group \{id}: fixed \{axis} \{pixels} exceeds the maximum \{cap}.",
      )
    }
    // A fixed child has no soft preference: its interval already pins it.
    return Ok({ min: pixels, cap: pixels, preferred: None, })
  }
  Ok({
    min: minimum,
    cap,
    preferred: preferred.map(p => p.max(minimum).min(cap)),
  })
}

///|
fn sizing_sum(
  a : @sizing.Band,
  b : @sizing.Band,
  divider : Int32,
  id : String,
) -> Result[@sizing.Band, String] {
  match @sizing.merge_serial(a, b, divider) {
    Some(band) => Ok(band)
    None => Err("Split \{id}: required span exceeds the Int32 size limit.")
  }
}

///|
fn sizing_split_bounds(
  id : String,
  axis : Axis,
  a : SizingBounds,
  b : SizingBounds,
  divider : Int32,
) -> Result[SizingBounds, String] {
  match axis {
    Horizontal =>
      sizing_sum(a.width, b.width, divider, id).map(width => {
        width,
        height: @sizing.merge_parallel(a.height, b.height),
      })
    Vertical =>
      sizing_sum(a.height, b.height, divider, id).map(height => {
        width: @sizing.merge_parallel(a.width, b.width),
        height,
      })
  }
}

///|
fn sizing_unbounded(minimum : Int32) -> @sizing.Band {
  { min: minimum, cap: 2147483647, preferred: None, }
}

///|
fn sizing_deferred_band(
  minimum : Int32,
  maximum : Int32?,
  fixed : Int32?,
) -> @sizing.Band {
  // Count valid fixed minima in the full required size without letting a
  // contradictory manual rule (including a huge fixed value) break the view.
  let requested = fixed.unwrap_or(minimum)
  if requested <= maximum.unwrap_or(2147483647) {
    sizing_unbounded(minimum.max(requested))
  } else {
    sizing_unbounded(minimum)
  }
}

///|
fn measure_sized(
  node : Node,
  divider : Int32,
  rules : Map[String, GroupSizing],
  nodes~ : Map[String, SnapshotNode]? = None,
  deferred~ : Map[String, Unit]? = None,
) -> Result[SizedTree?, String] {
  match node {
    Group(id, _, _) => {
      if nodes is Some(nodes) {
        nodes[id] = GroupNode
      }
      guard project_workspace_node(node) is Some(Panel(_, minimum)) else {
        return Ok(None)
      }
      let (width, height) = match rules.get(id) {
        Some(rule) if deferred is Some(groups) && groups.contains(id) =>
          (
            Ok(
              sizing_deferred_band(
                minimum.width,
                rule.max_width,
                rule.fixed_width,
              ),
            ),
            Ok(
              sizing_deferred_band(
                minimum.height,
                rule.max_height,
                rule.fixed_height,
              ),
            ),
          )
        Some(rule) =>
          (
            sizing_leaf_band(
              id,
              "width",
              minimum.width,
              rule.max_width,
              rule.preferred_width,
              rule.fixed_width,
            ),
            sizing_leaf_band(
              id,
              "height",
              minimum.height,
              rule.max_height,
              rule.preferred_height,
              rule.fixed_height,
            ),
          )
        None =>
          (
            Ok(sizing_unbounded(minimum.width)),
            Ok(sizing_unbounded(minimum.height)),
          )
      }
      match (width, height) {
        (Ok(width), Ok(height)) => Ok(Some(SizedGroup(id, { width, height, })))
        (Err(error), _) | (_, Err(error)) => Err(error)
      }
    }
    Split(id, axis, ratio, first, second) => {
      let a = match measure_sized(first, divider, rules, nodes~, deferred~) {
        Ok(child) => child
        Err(error) => return Err(error)
      }
      let b = match measure_sized(second, divider, rules, nodes~, deferred~) {
        Ok(child) => child
        Err(error) => return Err(error)
      }
      match (a, b) {
        (Some(a), Some(b)) =>
          sizing_split_bounds(id, axis, a.bounds(), b.bounds(), divider).map(bounds => {
            Some(SizedSplit(id, axis, ratio, bounds, a, b))
          })
        _ => {
          if nodes is Some(nodes) {
            nodes[id] = HiddenSplitNode
          }
          Ok(if a is Some(_) { a } else { b })
        }
      }
    }
  }
}

///|
// Fold trials use only lower bounds. Fixed dimensions are already included;
// caps and preferences still apply when allocating the final visible tree.
fn SizedTree::fold_measurement(self : SizedTree) -> Measured {
  match self {
    SizedGroup(id, _) => Leaf(id, self.minimum())
    SizedSplit(_, axis, ratio, _, a, b) =>
      Branch(
        axis,
        ratio,
        self.minimum(),
        a.fold_measurement(),
        b.fold_measurement(),
      )
  }
}
