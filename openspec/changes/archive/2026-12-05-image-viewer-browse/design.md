# 设计 — image-viewer-browse

来源：用户 2026-12-05 需求与拍板（窗格核心、全屏呈现、三项默认）。

## Context

现有 `PreviewView.ImagePreview` 是窗格内查看器（960/缩放/旋转/平移/控制条）。旧全屏浮层已在 `image-pane-viewer` 删除。本变更在同一组件上增加「全屏呈现、同目录切换、缩略图抽屉」，避免第二套实现。

## Goals / Non-Goals

**Goals:** 单组件双形态；同目录切图（按钮 + ←/→）；缩略图抽屉与尺寸滑块；全屏 Esc 退出；内联图片只读浏览。

**Non-Goals:** 重新引入第二套缩放/平移；改文档内容；给内联图片加就地切图；缩略图跨目录/搜索；缩略图缓存落盘。

## Decisions

### D1 单组件双形态

- 抽出 `ImageViewer`：props `{ path, mode: "pane" | "fullscreen", onExit?, onPathChange? }`。
- `pane`：现状容器；`fullscreen`：`createPortal(document.body)` + `position: fixed; inset: 0` + 更高 z-index；两者共用同一套控制条、缩放/平移/手势/缩略图状态。
- 全屏**不**用浏览器 Fullscreen API（WKWebView 不可靠），用应用内 fixed 层；`Esc` 退出；背景点击不退出。

### D2 状态与数据源

- `currentPath`、`folderImages: {path,name}[]`、`index`、`fullscreen`、`thumbsOpen`、`thumbSize`。
- 目录列表：`invoke("list_media_in_dir", { path })` → 过滤 `kind === "image"` → `localeCompare(name, {numeric:true})`（与视频播放列表一致）。
- 上限 500 张；读取失败/单图 → 隐藏切换与缩略图按钮（保留提示）。
- 独立图片页签：切图通过 `onPathChange` 更新页签 path/title（store 既有 API）；文档内联图片不提供全屏入口（本变更范围外）。

### D3 切图语义

- 切图 → `zoom=1`、`rotation=0`、`scroll=0`；重新测量基准宽。
- 单图隐藏「上一张/下一张」；首尾不循环（禁用对应按钮）。
- 缩略图双击 = 切到该图（单击只高亮/聚焦）。

### D4 键盘

- `←/→` 切图；`↑/↓` 平移（原四向改为上下）；`Esc` 退全屏（pane 内无动作）；`T` 开关缩略图；`⌘±0` 缩放/复位不变。
- 仅当焦点在查看器内生效；不拦截输入框/其他面板。

### D5 缩略图抽屉

- 底部抽屉，浮在内容上（不改变布局高度）；网格自适应，单元格 = 滑块值（96–240px，默认 132px），文件名在下方、单行省略。
- 尺寸持久化：`localStorage["biaoyue:image-thumb-size"]`，读取时夹取；不写配置文件。
- 懒加载：`loading="lazy"` + `convertFileSrc`；当前项高亮 + `scrollIntoView({block:"nearest"})`。
- 开关用 `T` 或工具条按钮；抽屉打开时 `Esc` 先关抽屉再退全屏。

### D6 工具条

- 同一浮层控制条，顺序：`[全屏/退出] [上一张] [−] [百分比] [+] [左旋] [右旋] [复位] [缩略图]`；显隐与 #1603 一致（默认 0，热区 0.9，条上 1.0，200ms，淡出可点）。
- 新增图标：`FullscreenOutlined`/`ExitFullscreenOutlined`、`ThumbnailsOutlined`、`PrevOutlined`、`NextOutlined`（14px 密集档，§2.1/§2.2 面形，成对可逆）。

## 视觉锚点

- `design-system:§2.1`、`design-system:§2.2`（新增 4 图标，14px 密集档，成对）
- `design-system:§5`（`--shadow-panel`、`--radius-12`）
- `design-system:§7.1`（`--sf-ctrl-height`）
- 新增部件「缩略图抽屉」→ 收尾时 `docs/design/system/decisions.md` 追加一行

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2.2 | 4 个新图标 14px | 面形档、成对（全屏/退出、上一张/下一张）、不新增语义歧义 |
| 存储 | localStorage | `biaoyue:image-thumb-size` | 仅缩略图尺寸；不写配置文件；缺省 132 |
| 校验 | PreviewView.tsx | `clampThumbSize` | 96–240 夹取，非法值回落 132 |
| 桥接 | src-tauri（既有） | `list_media_in_dir` | 复用既有命令，无新 IPC；失败降级隐藏切换 |
| 消费 | PreviewView.tsx | `ImageViewer` | 窗格与全屏共用；切图重置缩放 |
| 回滚 | 无持久视图状态 | 仅 thumb-size | 缺省回落：删 localStorage 即回默认 |

## 风险

- 大目录缩略图（500 张）解码压力 → `loading="lazy"` + 上限 + 可后续虚拟化。
- 内联图片切图后退出：必须丢弃，不得写回文档。
- 方向键语义变更影响存量用户 → 票面写清；保留拖拽平移。
- 与 #2138（捏合跳动）同文件 → 必须等其合并后开工。
