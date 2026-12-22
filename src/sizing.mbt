///|
/// Optional pixel constraints for an open group's allocation. Maximums and
/// fixed sizes are hard constraints. Preferred sizes bias split allocation;
/// they do not prevent resizing or cap the cross axis.
pub(all) struct GroupSizing {
  max_width : Int32?
  max_height : Int32?
  preferred_width : Int32?
  preferred_height : Int32?
  fixed_width : Int32?
  fixed_height : Int32?
}

///|
fn sizing_insufficient(required : Size, available : Size) -> String {
  "Insufficient space: workspace requires \{required.width}×\{required.height}, available \{available.width}×\{available.height}."
}

///|
fn sizing_snapshot_error(error : WorkspaceError) -> String {
  match error {
    Geometry(InvalidSize(size)) =>
      "Invalid viewport size: \{size.width}×\{size.height}."
    Geometry(InvalidDivider(divider)) => "Invalid divider size: \{divider}."
    Geometry(InsufficientSpace(required~, available~)) =>
      sizing_insufficient(required, available)
    Geometry(MinimumOverflow) =>
      "The required workspace size exceeds the Int32 limit."
    _ => "Cannot solve workspace geometry."
  }
}

///|
/// Solve a workspace view with optional constraints keyed by open group ID.
/// Supply `adapt.visible` to constrain only visible groups. Unused rules are
/// ignored; the source tree and its split ratios are not modified. Capped
/// allocations are aligned to the top/left, leaving any excess at the end.
/// Soft preferences set the 5000bp midpoint, sharing surplus or shortage
/// evenly when both sides have a preference. Dragging still spans the full
/// occupied range and respects hard constraints when the view is re-solved.
pub fn Workspace::sized_snapshot(
  self : Workspace,
  size : Size,
  divider~ : Int32,
  rules~ : Map[String, GroupSizing],
) -> Result[LayoutSnapshot, String] {
  if rules.is_empty() {
    return self.snapshot(size, divider~).map_err(sizing_snapshot_error)
  }
  if validate_layout_inputs(size, divider) is Err(error) {
    return Err(sizing_snapshot_error(Geometry(error)))
  }
  let out = empty_snapshot()
  guard self.root is Some(root) else { return Ok(out) }
  match measure_sized(root, divider, rules, nodes=Some(out.nodes)) {
    Err(error) => Err(error)
    Ok(None) => Ok(out)
    Ok(Some(measured)) => {
      let required = measured.minimum()
      if required.width > size.width || required.height > size.height {
        return Err(sizing_insufficient(required, size))
      }
      place_sized(
        measured,
        { x: 0, y: 0, width: size.width, height: size.height, },
        divider,
        out,
      )
      Ok(out)
    }
  }
}
