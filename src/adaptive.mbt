///|
/// A temporary view for rendering and hit testing. Keep the original workspace
/// as the source of truth for subsequent edits and adaptation.
pub struct Adapted {
  visible : Workspace
  hidden : Array[String]
  rects : Map[String, Rect]
  required : Size
  minimum : Size
  /// Total viewport size to restore one auto-hidden group alongside the final
  /// visible groups, with margin only on axes whose minimum grows. Thresholds
  /// outside the Int32 range are omitted. Other groups may compete for space,
  /// so reaching a threshold does not guarantee that group will be visible.
  restoration : Map[String, Size]
}

///|
fn adaptive_prune(node : Node, hidden : Map[String, Unit]) -> Node? {
  match node {
    Group(id, _, active) =>
      if active is Some(_) && !hidden.contains(id) {
        Some(node)
      } else {
        None
      }
    Split(id, axis, bp, first, second) =>
      match (adaptive_prune(first, hidden), adaptive_prune(second, hidden)) {
        (Some(a), Some(b)) => Some(Split(id, axis, bp, a, b))
        (Some(remaining), None) | (None, Some(remaining)) => Some(remaining)
        (None, None) => None
      }
  }
}

///|
priv struct AdaptiveProjection {
  visible : Workspace
  measured : Measured?
  minimum : Size
}

///|
fn adaptive_project(
  root : Node?,
  hidden : Map[String, Unit],
  divider : Int32,
  rules : Map[String, GroupSizing],
  deferred~ : Map[String, Unit]? = None,
) -> Result[AdaptiveProjection, WorkspaceError] {
  let visible = Workspace::{
    root: match root {
      Some(node) => adaptive_prune(node, hidden)
      None => None
    },
  }
  if !rules.is_empty() {
    return visible
      .sizing_minimum(divider, rules, deferred)
      .map(minimum => { visible, measured: None, minimum, })
      .map_err(message => Sizing(message))
  }
  match visible.normalize() {
    Some(layout) =>
      measure(layout, divider, {})
      .map(fn(measured) {
        { visible, measured: Some(measured), minimum: measured.minimum(), }
      })
      .map_err(error => Geometry(error))
    None => Ok({ visible, measured: None, minimum: { width: 0, height: 0, }, })
  }
}

///|
fn adaptive_tab_rects(
  node : Node,
  groups : Map[String, Rect],
  out : Map[String, Rect],
) -> Unit {
  match node {
    Group(id, _, active) =>
      if active is Some(tab) && groups.get(id) is Some(rect) {
        out[tab] = rect
      }
    Split(_, _, _, first, second) => {
      adaptive_tab_rects(first, groups, out)
      adaptive_tab_rects(second, groups, out)
    }
  }
}

///|
fn adaptive_candidates(
  root : Node,
  priorities : Map[String, Int32],
  out : Array[(Int32, String)],
) -> Unit {
  match root {
    Group(id, _, _) =>
      if priorities.get(id) is Some(priority) {
        out.push((priority, id))
      }
    Split(_, _, _, first, second) => {
      adaptive_candidates(first, priorities, out)
      adaptive_candidates(second, priorities, out)
    }
  }
}

///|
fn adaptive_fits(minimum : Size, size : Size) -> Bool {
  minimum.width <= size.width && minimum.height <= size.height
}

///|
fn adaptive_restore_size(before : Size, after : Size, margin : Int32) -> Size? {
  let extra_width = if after.width > before.width { margin } else { 0 }
  let extra_height = if after.height > before.height { margin } else { 0 }
  guard after.width <= 2147483647 - extra_width &&
    after.height <= 2147483647 - extra_height else {
    return None
  }
  Some({
    width: after.width + extra_width,
    height: after.height + extra_height,
  })
}

///|
/// Start with the auto-hidden groups in `previous`, then fold eligible groups
/// from lowest priority first until the layout fits. Retry all hidden groups
/// in reverse folding order, including groups folded in this call. Equal
/// priorities fold by group ID, and `hidden` is returned in folding order.
/// Restoration leaves `margin` pixels only on axes where the minimum grows
/// (a negative margin is treated as zero). Open groups in `manual` are
/// excluded from the view and from automatic folding/restoration history;
/// unknown, closed and non-group IDs are ignored. `required` still measures
/// all open groups before either kind of hiding. Fixed dimensions in `rules`
/// count toward every minimum and the final view uses the same sizing rules.
/// Rule conflicts are checked even for auto-hidden groups, but are deferred
/// for manually excluded groups until they are shown again.
pub fn Workspace::adapt(
  self : Workspace,
  size : Size,
  divider~ : Int32,
  priorities~ : Map[String, Int32],
  previous~ : Array[String],
  margin~ : Int32,
  manual~ : Array[String] = [],
  rules~ : Map[String, GroupSizing] = {},
) -> Result[Adapted, WorkspaceError] {
  if validate_layout_inputs(size, divider) is Err(error) {
    return Err(Geometry(error))
  }
  let hidden : Map[String, Unit] = Map([])
  let excluded : Map[String, Unit] = Map([])
  for id in manual {
    excluded[id] = ()
  }
  let full = match
    adaptive_project(self.root, hidden, divider, rules, deferred=Some(excluded)) {
    Ok(projected) => projected
    Err(error) => return Err(error)
  }
  // Only this baseline is used when folding or restoring. Manual exclusions
  // cannot be picked up from previous automatic history or revealed by a trial.
  let baseline = if manual.is_empty() {
    full
  } else {
    match adaptive_project(full.visible.root, excluded, divider, rules) {
      Ok(projected) => projected
      Err(error) => return Err(error)
    }
  }
  let candidates : Array[(Int32, String)] = []
  if baseline.visible.root is Some(node) {
    adaptive_candidates(node, priorities, candidates)
  }
  candidates.sort_by((a, b) => {
    let by_priority = a.0.compare(b.0)
    if by_priority == 0 {
      a.1.lexical_compare(b.1)
    } else {
      by_priority
    }
  })
  let was_hidden : Map[String, Unit] = Map([])
  for id in previous {
    was_hidden[id] = ()
  }
  // Stale IDs, closed groups and groups no longer eligible are not seeded.
  for (_, id) in candidates {
    if was_hidden.contains(id) {
      hidden[id] = ()
    }
  }
  let mut current = baseline
  if !hidden.is_empty() {
    match adaptive_project(baseline.visible.root, hidden, divider, rules) {
      Ok(projected) => current = projected
      Err(error) => return Err(error)
    }
  }
  for (_, id) in candidates {
    if adaptive_fits(current.minimum, size) {
      break
    }
    if !hidden.contains(id) {
      hidden[id] = ()
      match adaptive_project(baseline.visible.root, hidden, divider, rules) {
        Ok(projected) => current = projected
        Err(error) => return Err(error)
      }
    }
  }
  if !adaptive_fits(current.minimum, size) {
    return Err(
      Geometry(InsufficientSpace(required=current.minimum, available=size)),
    )
  }
  let margin = margin.max(0)
  // A rejected trial stays rejected: adding other groups never lowers its
  // minimum, and successful restores cannot grow an axis beyond its slack
  // limit to mask the rejected growth. One pass reaches a fixed point.
  for i = candidates.length() - 1; i >= 0; i = i - 1 {
    let (_, id) = candidates[i]
    if hidden.contains(id) {
      hidden.remove(id)
      let trial = match
        adaptive_project(baseline.visible.root, hidden, divider, rules) {
        Ok(projected) => projected
        Err(error) => return Err(error)
      }
      if adaptive_restore_size(current.minimum, trial.minimum, margin)
        is Some(threshold) &&
        adaptive_fits(threshold, size) {
        current = trial
      } else {
        hidden[id] = ()
      }
    }
  }
  let rects : Map[String, Rect] = Map([])
  if !rules.is_empty() {
    let snapshot = match
      current.visible.sized_snapshot(size, divider~, rules~) {
      Ok(snapshot) => snapshot
      Err(message) => return Err(Sizing(message))
    }
    if current.visible.root is Some(root) {
      adaptive_tab_rects(root, snapshot.groups, rects)
    }
  } else if current.measured is Some(measured) {
    place(
      measured,
      { x: 0, y: 0, width: size.width, height: size.height, },
      divider,
      rects,
    )
  }
  let ids : Array[String] = []
  let restoration : Map[String, Size] = Map([])
  for (_, id) in candidates {
    if hidden.contains(id) {
      ids.push(id)
      // Measure this group alongside the final view, not the partial view
      // from its failed restore attempt. Put it back before trying any other.
      hidden.remove(id)
      let trial = adaptive_project(
        baseline.visible.root,
        hidden,
        divider,
        rules,
      )
      hidden[id] = ()
      match trial {
        Ok(projected) =>
          if adaptive_restore_size(current.minimum, projected.minimum, margin)
            is Some(threshold) {
            restoration[id] = threshold
          }
        Err(error) => return Err(error)
      }
    }
  }
  Ok({
    visible: current.visible,
    hidden: ids,
    rects,
    required: full.minimum,
    minimum: current.minimum,
    restoration,
  })
}

///|
/// Update a tab's minimum size without changing its position or open state.
pub fn Workspace::set_minimum(
  self : Workspace,
  tab_id : String,
  size : Size,
) -> Result[Workspace, WorkspaceError] {
  if size.width < 0 || size.height < 0 {
    return Err(Geometry(InvalidSize(size)))
  }
  guard self.root is Some(root) &&
    locate_workspace_tab(root, tab_id) is Some(found) else {
    return Err(UnknownTab(tab_id))
  }
  let tab = found.tabs[found.index]
  if tab.minimum == size {
    return Ok(self)
  }
  let tabs = found.tabs.copy()
  tabs[found.index] = { ..tab, minimum: size, }
  let updated = replace_node(
    root,
    found.group_id,
    Group(found.group_id, tabs, found.active),
  )
  Ok(Workspace::{ root: Some(updated), })
}
