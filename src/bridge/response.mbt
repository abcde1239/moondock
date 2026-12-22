///|
fn size_json(size : @dock.Size) -> Json {
  { "width": @json.to_json(size.width), "height": @json.to_json(size.height) }
}

///|
fn rect_json(rect : @dock.Rect) -> Json {
  {
    "x": @json.to_json(rect.x),
    "y": @json.to_json(rect.y),
    "width": @json.to_json(rect.width),
    "height": @json.to_json(rect.height),
  }
}

///|
fn rects_json(rects : Map[String, @dock.Rect]) -> Json {
  let fields : Map[String, Json] = Map([])
  for id, rect in rects {
    fields[id] = rect_json(rect)
  }
  Json::object(fields)
}

///|
fn zone_name(zone : @dock.DockZone) -> String {
  match zone {
    Left => "left"
    Right => "right"
    Top => "top"
    Bottom => "bottom"
    Center => "center"
  }
}

///|
fn response(
  workspace : @dock.Workspace,
  view : (@dock.Adapted, @dock.LayoutSnapshot),
  geometry_only~ : Bool = false,
  preview? : (@dock.Rect, @dock.DockZone),
) -> Json {
  let (adapted, snapshot) = view
  let restoration : Map[String, Json] = Map([])
  for id, size in adapted.restoration {
    restoration[id] = size_json(size)
  }
  let fields = {
    "groups": rects_json(snapshot.groups),
    "dividers": rects_json(snapshot.dividers),
    "hidden": @json.to_json(adapted.hidden),
    "restoration": Json::object(restoration),
    "required": size_json(adapted.required),
    "minimum": size_json(adapted.minimum),
  }
  if geometry_only {
    fields["geometryOnly"] = @json.to_json(true)
  } else {
    fields["workspace"] = workspace.to_json_value()
  }
  if preview is Some((rect, zone)) {
    fields["preview"] = rect_json(rect)
    fields["zone"] = @json.to_json(zone_name(zone))
  }
  Json::object(fields)
}
