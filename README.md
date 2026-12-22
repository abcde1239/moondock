# MoonDock

MoonDock 是一个用 MoonBit 编写的停靠布局引擎，适用于代码编辑器、调试器等多面板应用。它负责计算面板的位置和尺寸，应用负责绘制界面和管理面板内容。核心不依赖 DOM。

例如，编辑器可以在窗口变窄时先收起检查器，再收起文件目录，为代码区保留空间。窗口放宽后，MoonDock 会按可用空间恢复面板，不会把用户主动关闭的标签重新打开。

## 主要功能

- **分割布局**：横向和纵向嵌套分割，支持拖动分隔条、设置比例和限制面板尺寸。
- **标签与停靠**：移动、排序和合并标签，支持中心合并、四向拆分和停靠预览。
- **自适应布局**：按优先级折叠面板组，计算恢复所需的空间。无法满足最小尺寸时返回诊断。
- **布局持久化**：用稳定 ID 标识标签和分组，将工作区保存为 JSON 并重新加载。

## 快速开始

安装 [MoonBit](https://www.moonbitlang.com/download/)，在仓库根目录运行：

```sh
moon run src/cmd/main
```

[四面板示例](src/cmd/main/main.mbt) 会依次缩小和恢复窗口，打印每个面板的坐标和尺寸。要查看标签切换、关闭和重开的示例，运行 `moon run src/cmd/workspace`。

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

## 浏览器示例

使用 PowerShell 7 和 Python 3 构建并启动本地示例：

```sh
pwsh -File playground/build.ps1
python -m http.server 4173 --bind 127.0.0.1 --directory playground
```

- [工作区演示](http://127.0.0.1:4173/)：拖动标签、调整分割比例，切换到窄屏观察自动折叠。
- [最小接入示例](http://127.0.0.1:4173/host/)：在笔记与预览之间切换，查看应用如何复用面板实例。

## 许可证

[Apache License 2.0](LICENSE)
