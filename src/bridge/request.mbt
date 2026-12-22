///|
fn object_fields(
  value : Json,
  name : String,
) -> Map[String, Json] raise DispatchError {
  guard value is Object(fields) else {
    raise DispatchError("Expected an object for \{name}.")
  }
  fields
}

///|
fn field(fields : Map[String, Json], name : String) -> Json raise DispatchError {
  guard fields.get(name) is Some(value) else {
    raise DispatchError("Missing field: \{name}.")
  }
  value
}

///|
fn[T : @json.FromJson] read(
  fields : Map[String, Json],
  name : String,
) -> T raise DispatchError {
  let value = field(fields, name)
  @json.from_json(value) catch {
    error => raise DispatchError("Invalid \{name}: \{error}")
  }
}

///|
fn sizing_value(
  fields : Map[String, Json],
  key : String,
) -> Int32? raise DispatchError {
  match fields.get(key) {
    None => None
    Some(Number(value, repr=Some(repr))) if value >= 1.0 &&
      value <= 2147483647.0 &&
      !repr.contains(".") &&
      !repr.contains("e") &&
      !repr.contains("E") => Some(value.to_int())
    _ =>
      raise DispatchError(
        "Invalid sizing \{key}: expected a positive 32-bit integer.",
      )
  }
}

///|
fn read_sizing(
  fields : Map[String, Json],
) -> Map[String, @dock.GroupSizing] raise DispatchError {
  let rules : Map[String, @dock.GroupSizing] = Map([])
  if fields.get("sizing") is Some(value) {
    for id, rule in object_fields(value, "sizing") {
      let rule = object_fields(rule, "sizing.\{id}")
      rules[id] = {
        max_width: sizing_value(rule, "maxWidth"),
        max_height: sizing_value(rule, "maxHeight"),
        preferred_width: sizing_value(rule, "preferredWidth"),
        preferred_height: sizing_value(rule, "preferredHeight"),
        fixed_width: sizing_value(rule, "fixedWidth"),
        fixed_height: sizing_value(rule, "fixedHeight"),
      }
    }
  }
  rules
}

///|
priv struct DispatchRequest {
  workspace : @dock.Workspace
  root_id : String?
  locked : Map[String, Unit]
  floating : Map[String, Unit]
  divider_locks : Map[String, Unit]
  permissions : Map[String, TabPermissions]
  viewport : Viewport
  action : Map[String, Json]
}

///|
fn read_lock_set(
  fields : Map[String, Json],
  key : String,
) -> Map[String, Unit] raise DispatchError {
  let result : Map[String, Unit] = Map([])
  if fields.contains(key) {
    let ids : Array[String] = read(fields, key)
    for id in ids {
      result[id] = ()
    }
  }
  result
}

///|
fn decode_request(input : String) -> DispatchRequest raise {
  let fields = object_fields(
    @json.parse(input, reject_duplicate_keys=true, preserve_number_repr=true),
    "request",
  )
  decode_fields(fields)
}

///|
fn decode_fields(fields : Map[String, Json]) -> DispatchRequest raise {
  let floating = read_lock_set(fields, "floating")
  let saved = field(fields, "workspace")
  let saved_fields = object_fields(saved, "workspace")
  let workspace = match @dock.Workspace::from_json_value(saved) {
    Ok(workspace) => workspace
    Err(error) => raise DispatchError("Invalid workspace: \{error}")
  }
  let root_id = match saved_fields.get("root") {
    Some({ "id": String(id), .. }) => Some(id)
    _ => None
  }
  let locked = read_lock_set(fields, "locked")
  let viewport : Viewport = {
    size: { width: read(fields, "width"), height: read(fields, "height"), },
    divider: read(fields, "divider"),
    priorities: read(fields, "priorities"),
    previous: read(fields, "previous"),
    sizing: read_sizing(fields),
    manual: if fields.contains("manual") {
      read(fields, "manual")
    } else {
      []
    },
  }
  let action = object_fields(field(fields, "action"), "action")
  let permissions = read_permissions(fields)
  let divider_locks = read_lock_set(fields, "dividerLocks")
  {
    workspace,
    root_id,
    locked,
    floating,
    divider_locks,
    permissions,
    viewport,
    action,
  }
}
