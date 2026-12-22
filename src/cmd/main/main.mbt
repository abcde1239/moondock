///|
fn main {
  let center : @dock.Layout = SplitRatio(
    Vertical,
    7000,
    Panel("Editor", { width: 400, height: 240, }),
    Panel("Terminal", { width: 240, height: 120, }),
  )
  let tree : @dock.Layout = SplitRatio(
    Horizontal,
    2000,
    Panel("Explorer", { width: 180, height: 200, }),
    SplitRatio(
      Horizontal,
      7500,
      center,
      Panel("Inspector", { width: 200, height: 180, }),
    ),
  )
  for
    available in (
      [
        { width: 1200, height: 800, },
        { width: 788, height: 364, },
        { width: 760, height: 350, },
        { width: 1200, height: 800, },
      ] : Array[@dock.Size]) {
    println("Viewport \{available.width}x\{available.height}, divider=4")
    match tree.solve(available, divider=4) {
      Ok(panels) =>
        for id in ["Explorer", "Editor", "Terminal", "Inspector"] {
          let r = panels[id]
          println("  \{id}: (\{r.x}, \{r.y}) \{r.width}x\{r.height}")
        }
      Err(InsufficientSpace(required~, ..)) =>
        println(
          "  InsufficientSpace: need at least \{required.width}x\{required.height}",
        )
      Err(_) => println("  Invalid layout")
    }
  }
}
