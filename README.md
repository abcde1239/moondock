# MoonDock

MoonDock 是用 MoonBit 编写的停靠布局引擎。核心库负责计算布局和管理工作区，不依赖 DOM。需要在浏览器中使用标签栏、分隔条和浮窗时，可以直接使用 [Web SDK](#web-sdk)。

## 功能

- 水平和垂直分割，支持嵌套布局与尺寸约束
- 标签分组、固定、排序、批量关闭和重开
- 单个标签或整组停靠，支持合并、四向拆分和落点预览
- 浮窗移动与八方向缩放、面板组最大化和自动隐藏侧栏
- 按优先级折叠面板组，在空间充足时恢复
- 批量编辑、撤销、重做和布局持久化

## 快速开始

安装 [MoonBit](https://www.moonbitlang.com/download/)，在仓库根目录运行：

```sh
moon -C examples/moonbit run main
```

[示例程序](examples/moonbit/main/main.mbt) 在终端输出不同窗口宽度下的布局，并将文件目录从编辑器左侧移到右侧。

## MoonBit

### 引入本地依赖

假设 `my-app/` 和 `moondock/` 位于同一目录。

`my-app/moon.work`

```text
members = [".", "../moondock"]
```

`my-app/moon.mod`

```text
name = "local/my-app"
version = "0.0.1"

import {
  "local/moondock@0.0.3",
}
```

`my-app/main/moon.pkg`

```text
import {
  "local/moondock" @dock,
}

pkgtype(kind: "executable")
```

### 计算布局

将以下代码保存为 `my-app/main/main.mbt`：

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

在 `my-app/` 下运行 `moon run main`，输出为 `239`。`2000` 表示左栏占可用宽度的 20%。扣除 4 像素的分隔条后，左栏分到 239 像素，右栏分到 957 像素。

### 管理工作区

`Workspace` 保存分割树和标签组。编辑成功时，方法返回 `Ok(next)`，其中 `next` 是新的工作区。操作失败时，原工作区保持不变。

- **停靠**：调用 `preview_dock` 生成计划，用 `plan.rect()` 绘制预览。松开鼠标时调用 `plan.commit()` 获取新工作区，取消时直接丢弃计划。
- **自动折叠**：对原工作区调用 `adapt`。首次传入 `previous=[]`，之后传入上次结果的 `hidden`。折叠优先级按组 ID 设置，矩形按活动标签 ID 读取。
- **撤销和重做**：使用 `Manager` 管理编辑历史。一次 `batch` 调用中的所有修改可以一起撤销。

API 参考：[核心库](src/pkg.generated.mbti) · [Manager](src/manager/pkg.generated.mbti)

## Web SDK

### 运行示例

在仓库根目录使用 PowerShell 7 构建 SDK，再用 Python 3 启动静态服务器：

```sh
pwsh -NoProfile -File playground/build.ps1
python -m http.server 4173 --bind 127.0.0.1 --directory playground
```

服务启动后，打开 [Playground](http://127.0.0.1:4173/) 或 [便笺示例](http://127.0.0.1:4173/dist/examples/minimal/)。

### 创建工作区

将生成的 `playground/dist/web/` 目录复制到 `index.html` 旁边，通过 HTTP 加载页面。容器需要有明确的高度。

```html
<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="./web/style.css">
<div id="dock" style="height: 60vh"></div>
<script type="module">
  import { createDock } from './web/index.js';
  import { dispatch } from './web/engine.js';

  const dock = createDock({
    container: document.querySelector('#dock'),
    dispatch,
  });

  dock.registerPanel('note', {
    mount(node, { data }) {
      const input = document.createElement('textarea');
      input.value = data ?? '';
      node.append(input);
      return { save: () => input.value };
    },
  });

  for (const id of ['A', 'B']) {
    dock.addPanel({ id, component: 'note', data: id });
  }
</script>
```

`registerPanel` 注册面板类型，`addPanel` 创建面板实例。上例中的 A 和 B 各有一个输入框。切换标签时，两个输入框都保留各自的内容。

### 操作面板

右键单击标签可以固定标签、批量关闭标签或将整组收起到侧栏。双击标签栏可最大化当前组，按 Esc 还原。双击分隔条可将两侧的分割比例重置为 1:1。

```js
dock.updatePanel('A', { title: '草稿', dirty: true });
dock.focusPanel('A');
```

`updatePanel` 只更新标签，不会重新创建输入框。要阻止关闭未保存的面板，可以在 `mount` 返回的对象中实现 `beforeClose()`，同步返回 `false` 即可取消整次操作。

### 保存与恢复

`save()` 同步返回面板数据。要在刷新页面后恢复工作区，还需由应用保存 `snapshot()` 返回的文档。

```js
// 保存时
const snapshot = dock.snapshot();
localStorage.setItem('moondock', JSON.stringify(snapshot));

// 下次加载时，先注册面板类型，再恢复工作区
const saved = localStorage.getItem('moondock');
if (saved !== null) dock.restore(JSON.parse(saved));
```

快照包含已关闭面板的数据。请勿在面板数据中保存凭证。切换账号时，调用 `dock.dispose()` 销毁旧工作区，避免共用撤销历史。更多选项和方法见 [Web SDK 类型定义](packages/web/index.d.ts)。

## 示例

| 示例 | 位置 |
| --- | --- |
| MoonBit 布局与停靠 | [examples/moonbit](examples/moonbit) |
| 嵌套分割和尺寸约束 | [src/cmd/main](src/cmd/main) |
| 标签操作 | [src/cmd/workspace](src/cmd/workspace) |
| Web 便笺 | [examples/minimal](examples/minimal) |
| Web 编辑器 | [examples/editor](examples/editor) |
| Web 仪表盘 | [examples/dashboard](examples/dashboard) |
| 自定义宿主 | [playground/host](playground/host) |

## 测试

```sh
moon test
moon -C examples/moonbit test main
```

构建 Web SDK 后，运行 `node --test tests/*.test.mjs` 检查 JavaScript 模块。

## 许可证

[Apache License 2.0](LICENSE)
