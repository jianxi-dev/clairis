# 设计 — image-viewer-ux-refine

来源：用户 2026-12-05 真机反馈（#2139 后续）。

## Context

`ImageViewer` 的键盘监听挂在滚动容器上，需容器聚焦；点击页签不会把焦点移入查看器，焦点留在编辑器 → 方向键被 CodeMirror 消费。缩略图用 `onDoubleClick`，抽屉 `maxHeight: 40vh` 且滑块在滚动区内。

## Decisions

### D1 键盘无需聚焦（双保险）

- 图片页签激活时主动 `containerRef.current.focus()`（切 tab、进入全屏、关闭抽屉后）。
- 同时在窗口级注册 `keydown` **捕获**监听（查看器挂载期间）：仅当 `activeTabId` 指向本查看器的页签（或全屏）时处理；`←/→` 切图、`↑/↓` 平移、`T` 缩略图、`Esc` 关抽屉/退全屏；`preventDefault + stopPropagation`，防止落到编辑器/其他面板。
- 保护：事件目标为 `INPUT/TEXTAREA/contenteditable` 或任一 `[role="dialog"]`/菜单内时不拦截；带 `Ctrl/⌘/Alt` 修饰不拦截。
- 卸载/失活即移除监听。

### D2 缩略图：单击 + 外点关闭 + 焦点恢复

- 缩略图 `onClick` → `switchTo(path)`；移除 `onDoubleClick` 语义（保留可无双击误判）。
- 抽屉打开时挂 `pointerdown`（捕获）：目标不在抽屉内、也不是「缩略图」开关按钮 → 关闭抽屉；关闭后 `containerRef.focus()`。
- 全屏内同一逻辑（抽屉在 portal 内，背景即抽屉外）。
- `Esc` 顺序不变：先关抽屉，再退全屏。

### D3 抽屉高度与滑块

- 去掉 `maxHeight: 40vh`；抽屉 `maxHeight: 100%`、`display:flex; flex-direction:column`。
- 头部（尺寸滑块）`flex: none`，网格 `flex:1; min-height:0; overflow-y:auto`。
- 滑块永远在可视区；网格滚动不影响滑块。
- 缩略图尺寸上限仍 240px（滑块范围不变）。

## 视觉锚点

- `design-system:§2.2`（图标 14px）、`§5`（阴影/圆角）、`§7.1`（控件高）
- 无新增部件；抽屉样式沿用既有 token

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.1 | 控件密度沿用 | 不新增视觉数值 |
| 存储 | localStorage | `biaoyue:image-thumb-size` | 复用既有键，范围不变 |
| 校验 | PreviewView.tsx | `readThumbSize` | 96–240 夹取不变 |
| 桥接 | 无 | 无新 IPC | 复用 `list_media_in_dir` |
| 消费 | PreviewView.tsx | `ImageViewer` | 窗口级键盘路由 + 抽屉外点 |
| 回滚 | 无持久视图状态 | 仅 thumb-size | 缺省回落 132 |

## 风险

- 窗口级捕获可能吞键：严格限定活动图片页签 + 输入态/修饰键保护；e2e 覆盖「搜索框内按 → 不切图」。
- 外点关闭与控制条点击的冲突：点击控制条按钮会关抽屉（可接受，先关后操作）。
- 自动聚焦可能与搜索框抢焦点：仅在图片页签激活/进入全屏/关抽屉时聚焦。
