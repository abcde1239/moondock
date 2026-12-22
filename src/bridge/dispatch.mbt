///|
priv suberror DispatchError {
  DispatchError(String)
  PolicyDenied(String)
}

///|
fn[T] check(result : Result[T, @dock.WorkspaceError]) -> T raise DispatchError {
  match result {
    Ok(value) => value
    Err(Sizing(message)) => raise DispatchError(message)
    Err(error) => raise DispatchError(@debug.to_string(error))
  }
}

///|
fn dispatch_request(input : String) -> Json raise {
  let request = decode_request(input)
  dispatch_action(request) catch {
    PolicyDenied(message) =>
      // Legacy consumers expect exactly one error field.
      if request.action.get("diagnostics") is Some(True) {
        { "error": @json.to_json(message), "reason": "POLICY" }
      } else {
        { "error": @json.to_json(message) }
      }
    error => raise error
  }
}

///|
fn dispatch_action(request : DispatchRequest) -> Json raise {
  let { workspace, viewport, action, .. } = request
  let kind : String = read(action, "type")
  let updated = match kind {
    "previewTo" | "dockTo" => return request.explicit_dock(kind == "previewTo")
    "transfer" => return request.transfer()
    "floatEdit" => request.float_edit()
    "solve" =>
      if action.get("geometryOnly") is Some(True) {
        return response(
          workspace,
          viewport.project(workspace),
          geometry_only=true,
        )
      } else {
        workspace
      }
    "drag" => {
      let id : String = read(action, "id")
      let delta : Int32 = read(action, "delta")
      request.check_divider(id)
      let view = viewport.project(workspace)
      let (_, snapshot) = view
      let ratio = check(snapshot.drag_ratio(id, delta))
      let candidate = check(workspace.resize_ratio(id, ratio))
      if !viewport.sizing.is_empty() {
        let candidate_view = viewport.project(candidate)
        let (_, candidate_snapshot) = candidate_view
        // A constraint can pin the divider even when its requested ratio changes.
        // Retain the original tree and view so this is not recorded in history.
        if snapshot.dividers.get(id) == candidate_snapshot.dividers.get(id) {
          return response(workspace, view)
        }
        return response(candidate, candidate_view)
      }
      candidate
    }
    "preview" | "dock" => {
      // Measure the pointer hit on the visible projection, but preview and edit
      // the original tree so that auto-folded groups and closed tabs survive.
      let view = viewport.project(workspace)
      let (_, snapshot) = view
      let (plan, candidate_view, rect, zone) = request.plan_dock(snapshot)
      if kind == "preview" {
        return response(workspace, view, preview=(rect, zone))
      }
      return response(plan.commit(), candidate_view)
    }
    _ => request.edit(kind)
  }
  // Only an exact ratio replacement can be replayed by the SDK. Keep all
  // validation, including divider locks and viewport feasibility, here.
  response(
    updated,
    viewport.project(updated),
    geometry_only=kind == "ratio" && action.get("geometryOnly") is Some(True),
  )
}

///|
/// JSON boundary for the playground; rejected edits return no modified workspace.
#export_name("dispatch")
pub fn dispatch(input : String) -> String {
  let output = dispatch_request(input) catch {
    DispatchError(message) => { "error": @json.to_json(message) }
    error => { "error": @json.to_json("Invalid JSON: \{error}") }
  }
  output.stringify()
}
