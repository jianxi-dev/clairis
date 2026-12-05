# 设计 — image-pane-pan

来源：用户 2026-12-04 真机反馈（方向键越界回弹、缺少拖动平移）。

## Context

`ImagePreview` 的滚动容器是原生 `overflow: auto`。方向键目前由浏览器处理：WebKit 的键盘滚动带缓动，在边界处可短暂越过再回弹（用户截图现象）。拖动平移尚未实现；容器只有滚动条与滚轮。

## Goals / Non-Goals

**Goals:** 方向键到边即停、无回弹；溢出时左键拖动平移且夹取；不破坏双击复位、右键菜单、控制条。

**Non-Goals:** 改缩放/旋转/控制条；给文档内联图片加拖动/键盘平移；惯性拖动。

## Decisions

### D1 键盘平移：接管 + 逐次夹取

- 容器 `tabIndex=-1`，点击已聚焦。`keydown` 命中 `ArrowUp/Down/Left/Right` 时 `preventDefault()`，按固定步长（水平/垂直各 48px；`Shift` 可 ×3，可选）平移。
- 每次移动后立即 `scrollLeft = clamp(scrollLeft ± step, 0, maxLeft)`，`scrollTop` 同理。夹取发生在每次按键，**不存在越界状态**，因此松手无回弹。
- 不拦截 Ctrl/⌘ 组合（`Ctrl/⌘+±/0` 走既有 `preview-scale` 通道）。

### D2 拖动平移：阈值 + 夹取 + 仅溢出

- `pointerdown`（`button===0`）在滚动容器内、且 `scrollWidth>clientWidth || scrollHeight>clientHeight` 时进入候选；记录起点与 `scrollLeft/Top`。
- 位移超过 4px 才标记为拖动；`pointermove` 时 `scrollLeft = clamp(startLeft - dx)`、`scrollTop = clamp(startTop - dy)`；`setPointerCapture` 保证拖出图片仍有效。
- `pointerup/cancel` 结束；若未超过阈值，不拦截事件，`dblclick` 复位照常。
- 光标：溢出时 `grab`，拖动中 `grabbing`；未溢出 `default`。控制条区域内不启动拖动。

### D3 回弹抑制

- 容器 `overscroll-behavior: contain`（WKWebView 现代版本支持），杜绝触控板/滚轮在边界的弹性越界。

## 视觉锚点

- 无新增视觉部件；光标与既有交互控件一致：`design-system:§6` 语义色不涉及，`§7.1` 控件密度不涉及。沿用控制条既有样式。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.1 | 控件密度不适用 | 纯交互，不新增控件与视觉数值 |
| 存储 | src/components/Content/PreviewView.tsx | ImagePreview 局部 ref | 不写 config/session |
| 校验 | src/components/Content/PreviewView.tsx | clampPanOffset | 每次移动夹取到边界 |
| 桥接 | src/components/Content/PreviewView.tsx | keydown/pointer 事件 | 无新 IPC |
| 消费 | src/components/Content/PreviewView.tsx | 滚动容器 scrollLeft/Top | 拖动/按键直接写滚动 |
| 回滚 | git revert | 纯前端改动 | 缺省回落：不持久化，重开即默认 |

## 风险

- 拖动吃掉双击：4px 阈值 + 未超阈值不 preventDefault。
- 方向键与全局快捷键/页签切换冲突：仅在图片容器聚焦时拦截。
- 旋转后拖拽方向：按滚动位移映射，天然正确。
