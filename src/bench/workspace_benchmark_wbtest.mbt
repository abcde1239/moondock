///|
fn split_id(boundary : Int32) -> String {
  "split-\{boundary}"
}

///|
fn balanced_tree(start : Int32, count : Int32, axis : @dock.Axis) -> @dock.Node {
  if count == 1 {
    let id = "tab-\{start}"
    return Group(
      "group-\{start}",
      [{ id, minimum: { width: 64, height: 48, }, closed: false, }],
      Some(id),
    )
  }
  let half = count / 2
  let middle = start + half
  let next : @dock.Axis = match axis {
    Horizontal => Vertical
    Vertical => Horizontal
  }
  Split(
    split_id(middle),
    axis,
    5000,
    balanced_tree(start, half, next),
    balanced_tree(middle, half, next),
  )
}

///|
test "Workspace release baseline" (bencher : @bench.T) {
  let size : @dock.Size = { width: 4096, height: 4096, }
  let divider = 4
  let request : @dock.DockRequest = {
    tab_id: "tab-0",
    target_group: "group-1",
    zone: Bottom,
    new_ids: Some(("new-split", "new-group")),
  }
  for groups in [8, 64, 256] {
    guard @dock.Workspace::new(Some(balanced_tree(0, groups, Horizontal)))
      is Ok(workspace) else {
      fail("invalid benchmark fixture for \{groups} groups")
    }
    // Choose the rightmost leaf parent to fix lookup position as well as depth.
    let target = split_id(groups - 1)
    let bp = 6250
    guard workspace.solve(size, divider~) is Ok(rects) else {
      fail("benchmark fixture does not fit the viewport")
    }
    assert_eq(rects.length(), groups)
    guard workspace.resize_ratio(target, bp) is Ok(resized) &&
      resized.find_node(target) is Some(Split(_, _, ratio, _, _)) else {
      fail("benchmark resize target is not a split")
    }
    assert_eq(ratio, bp)
    guard workspace.preview_dock(request, size, divider~) is Ok(plan) else {
      fail("benchmark dock preview failed for \{groups} groups")
    }
    let preview = plan.rect()
    assert_true(preview.width > 0 && preview.height > 0)
    let priorities : Map[String, Int32] = Map([])
    for i in 0..<groups {
      priorities["group-\{i}"] = i
    }
    let narrow : @dock.Size = { width: 180, height: 100, }
    guard workspace.adapt(narrow, divider~, priorities~, previous=[], margin=16)
      is Ok(folded) else {
      fail("fold benchmark failed")
    }
    assert_true(!folded.hidden.is_empty())
    bencher.bench(name="Workspace::adapt folded / \{groups} groups", count=10, () => {
      bencher.keep(
        workspace.adapt(
          narrow,
          divider~,
          priorities~,
          previous=folded.hidden,
          margin=16,
        ),
      )
    })
    let rules : Map[String, @dock.GroupSizing] = {
      "group-0": {
        fixed_width: Some(90),
        max_height: Some(90),
        preferred_height: Some(72),
        fixed_height: None,
        max_width: None,
        preferred_width: None,
      },
    }
    guard workspace.adapt(
        narrow,
        divider~,
        priorities~,
        previous=folded.hidden,
        margin=16,
        rules~,
      )
      is Ok(sized) else {
      fail("sized fold fixture failed")
    }
    assert_true(!sized.hidden.is_empty())
    bencher.bench(
      name="Workspace::adapt constrained / \{groups} groups",
      count=10,
      () => {
        bencher.keep(
          workspace.adapt(
            narrow,
            divider~,
            priorities~,
            previous=sized.hidden,
            margin=16,
            rules~,
          ),
        )
      },
    )
    bencher.bench(name="Workspace::solve / \{groups} groups", count=10, () => {
      bencher.keep(workspace.solve(size, divider~))
    })
    bencher.bench(name="Workspace::resize_ratio / \{groups} groups", count=10, () => {
      bencher.keep(workspace.resize_ratio(target, bp))
    })
    bencher.bench(name="Workspace::preview_dock / \{groups} groups", count=10, () => {
      bencher.keep(workspace.preview_dock(request, size, divider~))
    })
  }
}
