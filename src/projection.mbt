///|
fn project_workspace_node(node : Node) -> Layout? {
  match node {
    Group(_, tabs, active) => {
      // A validated group has an active tab exactly when it has open tabs.
      guard active is Some(id) else { return None }
      let mut width = 0
      let mut height = 0
      for tab in tabs {
        if !tab.closed {
          width = width.max(tab.minimum.width)
          height = height.max(tab.minimum.height)
        }
      }
      Some(Panel(id, { width, height, }))
    }
    Split(_, axis, ratio, first, second) =>
      match (project_workspace_node(first), project_workspace_node(second)) {
        (Some(a), Some(b)) => Some(SplitRatio(axis, ratio, a, b))
        (Some(layout), None) | (None, Some(layout)) => Some(layout)
        (None, None) => None
      }
  }
}

///|
/// Project the visible layout without changing the workspace tree.
pub fn Workspace::normalize(self : Workspace) -> Layout? {
  match self.root {
    Some(root) => project_workspace_node(root)
    None => None
  }
}

///|
/// Solve for active panels; inactive open tabs still contribute minimum sizes.
pub fn Workspace::solve(
  self : Workspace,
  available : Size,
  divider~ : Int32,
) -> Result[Map[String, Rect], WorkspaceError] {
  let result = match self.normalize() {
    Some(layout) => layout.solve(available, divider~)
    None => validate_layout_inputs(available, divider).map(fn(_) { {} })
  }
  result.map_err(fn(error) { Geometry(error) })
}
