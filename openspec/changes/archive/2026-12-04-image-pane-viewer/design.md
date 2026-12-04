# 设计 — image-pane-viewer

来源：用户 2026-12-04 会话决定（去掉双击查看层）+ 逐条澄清（仅独立页签 / 保留缩放·复位·平移·旋转 / 960 基准 / 编辑态一并去掉）。

## Context

现有图片查看有两层：① 文档内联图片与编辑态图片双击 → `openImageMaximize` 全屏浮层；② 独立图片页签内嵌 `width:100%` 的 `<img>`，双击同样进浮层。浮层承载缩放/平移/旋转/下载/多图切换，并在 #2073–#2096 期间持续出现真机问题。用户要求把查看能力收敛到窗格内的图片，浮层整体删除。

## Goals / Non-Goals

**Goals:** 删除全屏查看层及其全部入口；独立图片页签在窗格内完成「默认 960px 宽 + 缩放 + 旋转 + 复位 + 滚动」；控制条与设计系统一致；行为可 e2e 断言。

**Non-Goals:** 不给文档内联图片加缩放（用户选 C）；不保留多图左/右切换；不在控制条放下载（走右键）；不做查看状态持久化；不改裁剪/对齐等编辑能力。

## Decisions

### D1 查看器落点：`PreviewView.ImagePreview`（独立图片页签）

不新建路由/组件层级；在既有 `data-testid="image-preview"` 容器内实现。内联图片与编辑态图片只做「双击不弹层」，不引入新交互。

### D2 尺寸模型

- 基准宽 `baseW = min(960, 容器 contentWidth)`（容差 ±1px），高度 `= baseW × (naturalH / naturalW)`。
- 渲染宽 `= round(baseW × scale)`；缩放不改基准，只改 scale。
- 旋转 90°/270° 时布局包围盒交换（宽高互换），按旋转后的尺寸参与滚动判定。
- 容器 `overflow: auto`；图片用 flex 居中，内容大于容器时可双向滚动到任意边。

### D3 缩放交互

- `Ctrl/⌘ + wheel`：`preventDefault`，按 `1.1` / `1/1.1` 步进；普通 wheel 不拦截（滚动）。
- 捏合：复用 WKWebView `gesturestart/gesturechange/gestureend`（`event.scale` 相对手势起点），与 #2085 同源做法。
- 范围 `0.25–4`；以图片中心为锚点（尺寸从中心变化，滚动位置按比例保持）。
- `⌘/Ctrl + ±/0` 沿用 `preview-scale` 事件通道。

### D4 复位

双击画面、点击百分比读数、`⌘0` 三个入口同义：`scale = 1`（渲染宽回到 baseW）、`rotation = 0`。复位不清空页面滚动以外的任何状态（无持久化）。

### D5 控制条

- 位置与层：**浮层（overlay）**，绝对定位悬浮在窗格内容之上，**不占布局高度、不挤压图片**；始终停留在窗格顶部居中（水平对齐图片中心），滚动/缩放时保持可见；`z-index` 高于图片；不使用右上角停靠，不使用文档流内的静态条。
- 控件：`−`、百分比（可点，= 复位）、`+`、左旋、右旋、复位；共 6 个。
- 视觉：图标 14px 档（`design-system:§2.1/§2.2`）、按钮高度取 `--sf-ctrl-height`（`design-system:§7.1`）、容器阴影 `--shadow-panel`（`design-system:§5`）、圆角 `--radius-*`（§5）。
- **显隐（参考原查看层 #1603 终版）**：控制条默认淡出（`opacity: 0`）；顶部居中存在一块与条同宽高的透明热区，指针进入热区/控制条时显示（显示态 `opacity: .9`，条上 hover `1.0`），移出后淡出；过渡 `200ms ease`。淡出态 **不关闭** `pointer-events`（保留可点，加入前例：误触面积极小）。`focus-within` 时保持显示，便于键盘操作。
- 百分比读数显示当前 scale 四舍五入百分比；到达上下限时 `±` 对应按钮禁用。

### D6 删除放大层与入口

- 删除 `src/editors/decorations/imageToolbar.ts` 中 maximize 模块（状态、手势、渲染、导出）与 `src/lib/imageMaximize.ts`。
- 删除预览态 `figure img` 双击 → 查看层的事件委托；删除编辑态图片双击入口（若在 widget 层单独绑定，一并删）。
- 删除 #2096 探针、`scripts/measure-image-zoom-stress.mjs`、`scripts/measure-image-zoom-perf.mjs` 及对应 e2e/单测（`image-viewer-*`、`image-zoom-*`、`image-maximize-*` 中仅测浮层的用例）。
- 编辑态内联工具条（对齐/裁剪/描述/复制/删除）与裁剪会话不受影响。

### D7 状态不持久化

每次打开图片页签回到 100% / 0°；不写 session/config。

## 视觉锚点

- `design-system:§2.1`、`design-system:§2.2`（图标 14px 密集档）
- `design-system:§5`（`--shadow-panel` 浮动工具条、圆角）
- `design-system:§7.1`（`--sf-ctrl-height` 控件密度）
- 新增部件「窗格图片控制条」→ 收尾时在 `docs/design/system/decisions.md` 追加一行裁决

## 数据面

本变更不新增/修改配置字段、主题、图标语义、菜单项、轮盘或开关；控制条图标复用既有图标集，缩放范围为代码常量（非用户可配置）。命中信号来自关键词（图标/菜单）与路径过滤，落点为「无配置面」，六栏如下：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2.2 | 图标 14px 密集档 | 复用既有图标集，不新增语义 |
| 存储 | src/components/Content/PreviewView.tsx | ImagePreview 局部 state | 不写 config/session，重开回落默认 |
| 校验 | src/components/Content/PreviewView.tsx | clampViewerScale | 0.25–4 夹取，非法值回落 1 |
| 桥接 | src/components/Content/PreviewView.tsx | preview-scale 事件 | 复用既有 ⌘±/0 通道，无新 IPC |
| 消费 | src/components/Content/PreviewView.tsx | ImagePreview 控制条 | 6 控件读写本地 state |
| 回滚 | git revert | 纯前端改动 | 缺省回落：无持久化，重开即默认 |

## 风险与真机确认项

- 旋转 90° 后布局包围盒与滚动锚点可能偏移 → e2e 断言旋转后四角可达。
- 窄窗格（<960）与 0.25× 时图片小于容器，需保持居中。
- WKWebView 手势事件与普通滚动并存：仅当 `Ctrl/⌘` 或手势进行中才拦截。
- 删除双击弹层会移除「多图切换/旋转下载」旧路径，用户已确认接受。
