# MoonDock

MoonDock 是一个用 MoonBit 编写的停靠布局引擎，适用于代码编辑器、调试器等多面板应用。它负责计算面板的位置和尺寸，应用负责绘制界面和管理面板内容。核心不依赖 DOM。

例如，编辑器可以在窗口变窄时先收起检查器，再收起文件目录，为代码区保留空间。窗口放宽后，MoonDock 会按可用空间恢复面板，不会把用户主动关闭的标签重新打开。

如果只需要固定两栏，用 CSS Grid 就够了。需要让用户拖动标签、拆分工作区、撤销操作或保存布局时，可以把这些工作交给 MoonDock。

## 选择接入方式

| 你的目标 | 从这里开始 |
| --- | --- |
| 在网页中直接使用标签栏、拖动停靠和浮窗 | [Web 便笺示例](#web)：`createDock`，只需编写面板内容 |
| 在 MoonBit 中使用自己的 UI（如 Rabbita） | [独立模块示例](#moonbit)：`Workspace` 管理树，`adapt` 返回矩形，应用负责绘制和输入 |
| 只计算固定布局的坐标 | [布局示例](#布局示例)：`Layout.solve` |
| 为 MoonBit 工作区增加批量操作和撤销 | [Manager 示例](src/manager/manager_test.mbt) |
| Web 应用自绘全部界面 | `createWorkspace` 管理文档和历史；只需底层挂载回调或跨宿主转移时用 `createHost`。见 [类型定义](packages/web/index.d.ts) |

## 快速开始

安装 [MoonBit](https://www.moonbitlang.com/download/)，在仓库根目录运行：

```sh
moon run src/cmd/main
```

[四面板示例](src/cmd/main/main.mbt) 会依次缩小和恢复窗口，打印每个面板的坐标和尺寸。要查看标签切换、关闭和重开的示例，运行 `moon run src/cmd/workspace`。

<a id="moonbit"></a>
## 在另一个 MoonBit 项目中使用

仓库包含一个[独立模块](examples/moonbit)，不需要先发布到 Mooncakes。在仓库根目录运行：

```sh
moon -C examples/moonbit run main
moon -C examples/moonbit test main
```

[完整程序](examples/moonbit/main/main.mbt)从两栏开始，把窗口缩到 550px，再放宽，最后把目录停靠到右边。观察三处：

1. 保留原 `Workspace`。每次容器变化调用 `adapt`，将上一次成功的 `view.hidden` 作为 `previous`，第一次用 `[]`。不要把 `view.visible` 覆盖回原树，否则折叠组会丢失。
2. `priorities` 用**组 ID** `sidebar`，`view.rects` 用**活动标签 ID** `Explorer`。目录折叠后，即使宽度达到 `180 + 4 + 400 = 584`，仍需再留 `margin=16`，到 600px 才恢复。输入内容由应用按标签 ID 保存，矩形消失不等于关闭。
3. `preview_dock` 指定目标**组** `editor`，边缘拆分的 `new_ids` 依次为新分割和新组的 ID。用 `plan.rect()` 画预览，取消时丢弃计划，松手时用 `plan.commit()` 返回的新工作区。示例最后打印 `preview.x=602 committed.x=602`。实际应用应处理 `Err` 并保留原状态，而不是像固定用例一样中止。

**接到自己的项目**：假设 `my-app/` 和 `moondock/` 同级，将下列内容合入对应文件。仓库内示例的 `moon.work` 使用 `../..`，复制到同级后要改为 `../moondock`。

```text
// my-app/moon.work
members = [".", "../moondock"]

// my-app/moon.mod 的模块依赖
import { "local/moondock@0.0.2", }

// 使用 API 的包，例如 my-app/main/moon.pkg
import { "local/moondock" @dock, "moonbitlang/core/debug", }
```

若报 `E4192`，在应用目录运行 `moon tree`，确认解析到本地模块，并检查包导入。`@debug` 只用于打印示例诊断。不要把 `local/moondock` 当成已发布的包名。

## 布局示例

下面的代码将文件目录和编辑器左右排列。`@dock` 是核心包的[导入别名](src/cmd/main/moon.pkg)。

```moonbit
fn main {
  let layout : @dock.Layout = SplitRatio(
    Horizontal,
    2000,
    Panel("Explorer", { width: 180, height: 200 }),
    Panel("Editor", { width: 400, height: 240 }),
  )
  match layout.solve({ width: 1200, height: 800 }, divider=4) {
    Ok(panels) => println(panels["Explorer"].width)
    Err(InsufficientSpace(required~, ..)) => println(required.width)
    Err(_) => println("Invalid layout")
  }
}
```

`2000` 表示目录期望占可用宽度的 20%。扣除 4 像素的分隔条后，目录分到 239 像素，编辑器分到 957 像素。窗口缩窄时，目录最小宽度为 180 像素；如果总宽度不足 584 像素，`solve` 会返回 `InsufficientSpace`。

<a id="web"></a>
## 在网页中复用工作区

需要 MoonBit、PowerShell 7 和一个静态服务器。以下命令用 Python 3，不需要 npm：

```sh
pwsh -NoProfile -File playground/build.ps1
python -m http.server 4173 --bind 127.0.0.1 --directory playground
```

打开[发布便笺](http://127.0.0.1:4173/dist/examples/minimal/)，在两个标签中输入不同内容，缩窄窗口再放宽，或把「发布提示」拖到编辑区中央。关闭便笺再重开，检查草稿是否还在。[示例源码](examples/minimal/main.js)将布局和折叠规则一起加载，所以首次打开窄窗口也能折叠。

**嵌入自己的网页**：把生成的 `playground/dist/web/` 整个目录复制到页面旁，不用复制 Playground。将下面内容保存为 `index.html`，用 HTTP 打开。`index.js` 提供 UI，`engine.js` 是编译后的 MoonBit 引擎，`style.css` 提供工作区样式。容器必须有高度。

```html
<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="./web/style.css">
<div id="dock" style="height: 60vh"></div>
<script type="module">
  import { createDock } from './web/index.js';
  import { dispatch } from './web/engine.js';
  const dock = createDock({ container: document.querySelector('#dock'), dispatch });
  dock.registerPanel('note', {
    mount(node, { data }) {
      const input = document.createElement('textarea');
      input.value = data;
      node.append(input);
      return { save: () => input.value };
    },
  });
  for (const id of ['A', 'B']) dock.addPanel({ id, component: 'note', data: id });
</script>
```

`registerPanel` 注册组件类型，`addPanel` 创建独立实例。切换标签或自动折叠时保留实例；关闭时释放实例，重开时用 `save()` 返回的 JSON 数据重新挂载。`save()` 必须同步返回，不能靠它自动跨刷新保存。用 `dock.snapshot()` 保存文档，`dock.restore(doc)` 恢复；销毁页面组件时调用 `dock.dispose()`，在面板的 `dispose()` 中清理自己的订阅和定时器。

更多示例：[多文件编辑器与存档](http://127.0.0.1:4173/dist/examples/editor/) · [仪表盘与生命周期](http://127.0.0.1:4173/dist/examples/dashboard/) · [低层宿主](http://127.0.0.1:4173/host/) · [工作区演示](http://127.0.0.1:4173/)。

## 许可证

[Apache License 2.0](LICENSE)
