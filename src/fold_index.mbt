///|
// Cache one setter per eligible group for this adaptation only. The measured
// tree is the full, validated upper bound: pruning cannot overflow a dimension.
// None means absent; a visible zero-sized child still needs a divider.
fn fold_index(
  baseline : AdaptiveProjection,
  priorities : Map[String, Int32],
  divider : Int32,
) -> Map[String, (Bool) -> Size] {
  let setters : Map[String, (Bool) -> Size] = Map([])
  fn visit(
    node : Node,
    measured : Measured,
    publish : (Size?) -> Size,
  ) -> Unit {
    match (node, measured) {
      (Group(id, _, _), Leaf(_, size)) =>
        if priorities.contains(id) {
          setters[id] = fn(show) {
            publish(if show { Some(size) } else { None })
          }
        }
      (Split(_, axis, _, a, b), Branch(_, _, _, left, right)) => {
        let mut first = Some(left.minimum())
        let mut second = Some(right.minimum())
        fn update() -> Size {
          let total : Size? = match (first, second) {
            (None, other) | (other, None) => other
            (Some(x), Some(y)) =>
              match axis {
                Horizontal =>
                  Some({
                    width: x.width + divider + y.width,
                    height: x.height.max(y.height),
                  })
                Vertical =>
                  Some({
                    width: x.width.max(y.width),
                    height: x.height + divider + y.height,
                  })
              }
          }
          publish(total)
        }
        visit(a, left, fn(value) {
          first = value
          update()
        })
        visit(b, right, fn(value) {
          second = value
          update()
        })
      }
      _ => abort("inconsistent measured projection")
    }
  }
  let measurement = match baseline.sized {
    Some(tree) => Some(tree.fold_measurement())
    None => baseline.measured
  }
  if baseline.visible.root is Some(root) && measurement is Some(tree) {
    visit(root, tree, fn(value) { value.unwrap_or({ width: 0, height: 0, }) })
  }
  setters
}
