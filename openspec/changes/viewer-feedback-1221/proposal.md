# viewer-feedback-1221 — 只读查看器反馈 2026-12-21（需求/优化 7 条）

spec issue: #2925

## Why

2026-12-21 用户只读查看器测试反馈 9 条 / 10 对账行（batch 对账见 spec issue #2925 `## 输入对账`，确认：全按默认）。其中 3 条缺陷（PPTX 缩略图错乱、PPTX 表格溢出/压缩、第 14 页圆点溢出文本框）走缺陷线；本 change 承载 7 条需求/优化：PPTX 演示隐藏底部工具条、演示翻页首尾循环、演示支持入场动画；HTML 预览骨架去脉冲淡入淡出；PPTX/DOCX 打开不闪整页「正在读取…」并优化首屏；图片加载不出现空白闪烁；Excalidraw 放大不再被容器边界裁切。

## What Changes

- **PPTX 演示隐藏底部工具条**（对账 #4）：全屏演示态不再渲染底部悬浮工具条（上一页/页码/下一页/退出），页面只呈现幻灯片；翻页由键盘与点击舞台驱动，`Esc` 退出。
- **PPTX 演示翻页循环**（对账 #5）：末页再「下一页」回到第 1 页、第 1 页再「上一页」跳到末页；键盘、点击舞台与翻页控件一致；`Home`/`End` 仍直达首/末页。
- **PPTX 演示入场动画**（对账 #6）：演示时解析并播放幻灯片 `<p:timing>` 入场动画（出现/淡入/飞入/擦除/缩放等），按点击或自动延时逐步出现；当前页动画未播完时「下一页」先推进动画步骤，播完再翻页；无动画页立即翻页。
- **HTML 预览骨架去脉冲动画**（对账 #7）：保留加载骨架占位（主规格要求），去掉 `animate-pulse` 淡入淡出，加载完成即移除、直接显示页面。
- **PPTX/DOCX 打开无整页「正在读取…」**（对账 #8a）：去掉整页文字加载态，查看器容器常驻；解析/渲染并行或缓存、首屏优先，不出现整页文字占位闪烁。
- **图片加载无空白闪烁**（对账 #8b）：图片加载期间保留上一帧或占位，解码完成直接替换，不出现整页空白与淡入淡出。
- **Excalidraw 缩放不裁切**（对账 #9）：取消只读画布视口 `overflow: hidden` 与 SVG `max-height` 对缩放内容的截断；缩放/平移后画布按放大尺寸撑开布局，页面可滚动看到全部内容；保留拖拽平移与缩放通道。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：新增 pptx 全屏演示交互要求（底部工具条隐藏、首尾循环翻页、入场动画播放）；新增只读查看器加载态要求（HTML 骨架无脉冲、PPTX/DOCX 无整页文字加载态、图片加载无空白）；新增 excalidraw 缩放不裁切要求。Markdown 演示模式的既有条款（不循环、右下角页码指示）不变，仅作用于 Markdown 演示。

## Impact

- 前端：`src/components/Content/PptxViewer.tsx`（演示覆盖层、翻页、动画播放、加载态、首屏缓存）、`src/components/Content/DocxViewer.tsx`（加载态与首屏）、`src/components/Content/HtmlPreview.tsx`（骨架去脉冲）、`src/components/Content/PreviewView.tsx`（图片加载态）、`src/components/Content/ExcalidrawViewer.tsx`（缩放裁切）、`src/styles/viewers.css`、`src/lib/`（pptx 动画/缓存纯函数，若新增）。
- 后端：`src-tauri/src/pptx_render.rs` / `pptx_viewer.rs`（解析 `<p:timing>` 入场动画节点；可选缓存首屏数据）。
- 设计系统：`docs/design/system/decisions.md` 追加台账（演示/加载态/Excalidraw 裁决，append-only）。
- 测试：`src/__tests__/**`、`e2e/**`（`e2e/tauri/format-readonly-xlsx-pptx.spec.ts`、`e2e/tauri/format-readonly-diagrams.spec.ts` 及相关 e2e）。
- 数据面：无（不触及数据面路径清单与配置字段；`cw-data-surface.sh` 判定 SKIP）。
- 不改动 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）；无新外部依赖；无数据库迁移。
