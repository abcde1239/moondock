///|
const PersistenceMaxNodeDepth : Int32 = 64

///|
priv suberror PersistenceError {
  InvalidPersistence(String)
}

///|
fn encode_persistence_tab(tab : Tab) -> Json {
  Json::object({
    "id": Json::string(tab.id),
    "width": Json::number(tab.minimum.width.to_double()),
    "height": Json::number(tab.minimum.height.to_double()),
    "closed": Json::boolean(tab.closed),
  })
}

///|
fn encode_persistence_node(node : Node) -> Json {
  match node {
    Group(id, tabs, active) =>
      Json::object({
        "type": Json::string("group"),
        "id": Json::string(id),
        "tabs": Json::array(tabs.map(encode_persistence_tab)),
        "active": match active {
          Some(id) => Json::string(id)
          None => Json::null()
        },
      })
    Split(id, axis, ratio, first, second) =>
      Json::object({
        "type": Json::string("split"),
        "id": Json::string(id),
        "axis": Json::string(
          match axis {
            Horizontal => "horizontal"
            Vertical => "vertical"
          },
        ),
        "ratio": Json::number(ratio.to_double()),
        "first": encode_persistence_node(first),
        "second": encode_persistence_node(second),
      })
  }
}

///|
/// Serialize the full workspace tree, including hidden groups and closed tabs.
pub fn Workspace::save_json(self : Workspace) -> String {
  self.to_json_value().stringify()
}

///|
/// Build a fresh schema 1 value for embedding in a larger JSON envelope.
pub fn Workspace::to_json_value(self : Workspace) -> Json {
  Json::object({
    "schema": Json::number(1),
    "root": match self.root {
      Some(node) => encode_persistence_node(node)
      None => Json::null()
    },
  })
}

///|
// The core parser switches to a heap stack at its nesting threshold. Cap input
// nesting before parsing, ignoring delimiters inside JSON strings.
fn check_persistence_json_depth(text : String) -> Unit raise PersistenceError {
  let mut depth = 0
  let mut in_string = false
  let mut escaped = false
  for ch in text {
    if in_string {
      if escaped {
        escaped = false
      } else if ch == '\\' {
        escaped = true
      } else if ch == '"' {
        in_string = false
      }
    } else {
      match ch {
        '"' => in_string = true
        '{' | '[' => {
          depth += 1
          // Envelope, node objects, tab array, and tab object.
          if depth > PersistenceMaxNodeDepth + 3 {
            raise InvalidPersistence("workspace JSON nesting limit exceeded")
          }
        }
        '}' | ']' => {
          if depth == 0 {
            raise InvalidPersistence("unexpected closing JSON delimiter")
          }
          depth -= 1
        }
        _ => ()
      }
    }
  }
}

///|
fn persistence_integer(
  value : Json,
  field : String,
) -> Int32 raise PersistenceError {
  if value is Number(number, repr=Some(repr)) &&
    !repr.contains(".") &&
    !repr.contains("e") &&
    !repr.contains("E") &&
    number >= -2147483648.0 &&
    number <= 2147483647.0 {
    return number.to_int()
  }
  // Programmatically built values have no token spelling to check.
  if value is Number(number, repr=None) &&
    number >= -2147483648.0 &&
    number <= 2147483647.0 &&
    number.to_int().to_double() == number {
    return number.to_int()
  }
  raise InvalidPersistence("\{field} must be a signed 32-bit JSON integer")
}

///|
fn decode_persistence_tab(value : Json) -> Tab raise PersistenceError {
  guard value is Object(fields) &&
    fields.length() == 4 &&
    fields
    is {
      "id": String(id),
      "width": width,
      "height": height,
      "closed": closed,
      ..
    } else {
    raise InvalidPersistence("invalid workspace tab")
  }
  let closed = match closed {
    True => true
    False => false
    _ => raise InvalidPersistence("tab.closed must be a boolean")
  }
  {
    id,
    minimum: {
      width: persistence_integer(width, "tab.width"),
      height: persistence_integer(height, "tab.height"),
    },
    closed,
  }
}

///|
fn decode_persistence_node(
  value : Json,
  depth : Int32,
) -> Node raise PersistenceError {
  if depth > PersistenceMaxNodeDepth {
    raise InvalidPersistence(
      "workspace tree depth exceeds \{PersistenceMaxNodeDepth}",
    )
  }
  guard value is Object(fields) else {
    raise InvalidPersistence("workspace node must be an object")
  }
  match fields {
    {
      "type": String("group"),
      "id": String(id),
      "tabs": Array(tabs),
      "active": active,
      ..
    } if fields.length() == 4 => {
      let active = match active {
        Null => None
        String(id) => Some(id)
        _ => raise InvalidPersistence("group.active must be a string or null")
      }
      let decoded = []
      for tab in tabs {
        decoded.push(decode_persistence_tab(tab))
      }
      Group(id, decoded, active)
    }
    {
      "type": String("split"),
      "id": String(id),
      "axis": String(axis),
      "ratio": ratio,
      "first": first,
      "second": second,
      ..
    } if fields.length() == 6 => {
      let axis = match axis {
        "horizontal" => Horizontal
        "vertical" => Vertical
        _ => raise InvalidPersistence("invalid split.axis: \{axis}")
      }
      Split(
        id,
        axis,
        persistence_integer(ratio, "split.ratio"),
        decode_persistence_node(first, depth + 1),
        decode_persistence_node(second, depth + 1),
      )
    }
    _ => raise InvalidPersistence("invalid workspace node")
  }
}

///|
/// Load schema 1, accepting at most 64 node levels (root at level 1).
pub fn Workspace::load_json(text : String) -> Result[Workspace, String] {
  try {
    check_persistence_json_depth(text)
    let value = @json.parse(
      text,
      reject_duplicate_keys=true,
      preserve_number_repr=true,
    )
    Workspace::from_json_value(value)
  } catch {
    InvalidPersistence(message) => Err(message)
    error => Err("invalid workspace JSON: \{error}")
  }
}

///|
/// Decode an embedded workspace. Parse external text with duplicate-key rejection
/// and preserved number spellings, or use load_json for standalone documents.
pub fn Workspace::from_json_value(value : Json) -> Result[Workspace, String] {
  try {
    guard value is Object(fields) &&
      fields.length() == 2 &&
      fields is { "schema": schema, "root": root, .. } else {
      raise InvalidPersistence(
        "expected a workspace object with schema and root",
      )
    }
    let schema = persistence_integer(schema, "schema")
    if schema != 1 {
      raise InvalidPersistence("unsupported workspace schema: \{schema}")
    }
    let root = match root {
      Null => None
      node => Some(decode_persistence_node(node, 1))
    }
    // Decoding creates fresh tab arrays; only caller-owned trees need a defensive copy.
    let workspace = Workspace::{ root, }
    match workspace.validate() {
      Ok(_) => Ok(workspace)
      Err(error) => Err("invalid workspace: \{Repr(error)}")
    }
  } catch {
    InvalidPersistence(message) => Err(message)
  }
}
