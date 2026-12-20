# viewer-feedback-1221 需求四要素

- spec issue: #2925（https://github.com/jianxi-dev/clairis/issues/2925）；正文与 `## 输入对账`（10 行，确认：全按默认）见 `spec-issue.md`。
- 输入源：用户 2026-12-21 只读查看器反馈 9 条（10 对账行：3 缺陷走缺陷线、7 需求/优化由本 change 承载）。
- 回归样本：中国?冢制药有限公司协同项目启动会.pptx（文件名含字面 `?`）、OA系统项目升级升迁方案文档模版.docx、spec-to-issue-workflow.export-2.html、Seeyon Workload Estimator — 致远协同售前工作量评估 AI 技能.jpeg、excalidraw 放大后底部被截取样本。
- 验收锚点：`openspec/changes/viewer-feedback-1221/anchors.md`（R-1..R-7）。
- 对账确认：`确认：全按默认`（已固化在 spec issue #2925 `## 输入对账` 段）。

## What（做什么）

1. **PPTX 演示隐藏底部工具条**（#4）——全屏演示态不再渲染底部悬浮工具条（上一页 / 页码 / 下一页 / 退出），页面只呈现幻灯片；翻页由键盘与点击舞台驱动，`Esc` 退出。
2. **PPTX 演示翻页循环**（#5）——末页再「下一页」回到第 1 页、第 1 页再「上一页」跳到末页；键盘、点击舞台与翻页控件一致；`Home`/`End` 仍直达首 / 末页。
3. **PPTX 演示入场动画**（#6）——演示时解析并播放幻灯片 `<p:timing>` 入场动画（出现 / 淡入 / 飞入 / 擦除 / 缩放等），按点击或自动延时逐步出现；当前页动画未播完时「下一页」先推进动画步骤，播完再翻页；无动画页立即翻页。
4. **HTML 预览骨架去脉冲动画**（#7）——保留加载骨架占位（主规格要求），去掉 `animate-pulse` 淡入淡出，加载完成即移除、直接显示页面。
5. **PPTX/DOCX 打开无整页「正在读取…」**（#8a）——去掉整页文字加载态，查看器容器常驻；解析 / 渲染并行或缓存、首屏优先，不出现整页文字占位闪烁。
6. **图片加载无空白闪烁**（#8b）——图片加载期间保留上一帧或占位，解码完成直接替换，不出现整页空白与淡入淡出。
7. **Excalidraw 缩放不裁切**（#9）——取消只读画布视口 `overflow: hidden` 与 SVG `max-height` 对缩放内容的截断；缩放 / 平移后画布按放大尺寸撑开布局，页面可滚动看到全部内容；保留拖拽平移与缩放通道。

## Why（为什么）

- 演示底部工具条遮挡画面、翻页不循环、无动画，是 PPTX 演示体验与 WPS 等同类产品的直接差距。
- HTML 骨架脉冲、PPTX/DOCX 整页「正在读取…」、图片加载空白，都是加载期的视觉闪烁，用户明确反感。
- Excalidraw 放大后底部被容器裁切，是只读画布视口 `overflow: hidden` + `max-height` 的硬边界，与「只读但完整可见」诉求冲突。

## Scope（范围）

- 前端：`src/components/Content/PptxViewer.tsx`（演示覆盖层、翻页、动画播放、加载态、首屏缓存）、`src/components/Content/DocxViewer.tsx`（加载态与首屏）、`src/components/Content/HtmlPreview.tsx`（骨架去脉冲）、`src/components/Content/PreviewView.tsx`（图片加载态）、`src/components/Content/ExcalidrawViewer.tsx`（缩放裁切）、`src/styles/viewers.css`、`src/lib/`（pptx 动画/缓存纯函数，若新增）。
- 后端：`src-tauri/src/pptx_render.rs` / `pptx_viewer.rs`（解析 `<p:timing>` 入场动画节点；可选缓存首屏数据）。
- 设计系统：`docs/design/system/decisions.md` 追加台账（pptx 全屏演示 / 只读查看器加载态 / excalidraw 只读画布，append-only）。
- 测试：`src/__tests__/**`、`e2e/**`（`e2e/tauri/format-readonly-xlsx-pptx.spec.ts`、`e2e/tauri/format-readonly-diagrams.spec.ts` 及相关 e2e）。
- 制品：`openspec/changes/viewer-feedback-1221/**`、`docs/requirements/viewer-feedback-1221/**`。

## Non-goals（不做什么）

- 不改 Markdown 演示模式的既有条款（右下角 `n / N` 页码、不循环语义）——新增要求只 scope 到 pptx 全屏演示。
- 不做 PPTX 动画全量（强调 / 退出 / 路径动画 / 切换效果不在本期，仅入场动画）。
- 不重做 PPTX 解析器整体架构；不改缩略图渲染路线为后端位图。
- 不改变 HTML 预览安全模型（sandbox/CSP）与脚本执行策略。
- 不改变 Excalidraw 只读定位（不引入交互式编辑）。
- 不改缺陷线 3 条（#1 缩略图错乱 / #2 表格溢出压缩 / #3 圆点溢出）的根因修复范围。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 一手证据（来源可追溯）

| 证据 | 位置 | 观察 |
|---|---|---|
| 演示底部工具条 | `src/components/Content/PptxViewer.tsx:1022-1058`、`src/styles/viewers.css:1277-1326` | `PresentationOverlay` 始终渲染 `.pptx-presentation-controls`（`pptx-present-prev`/`pptx-present-index`/`pptx-present-next`/`pptx-present-exit`） |
| 演示翻页夹取 | `src/components/Content/PptxViewer.tsx:959-975`、`:1002-1005`、`:1033/1046` | keydown 用 `Math.min/Math.max` 夹取，按钮首尾 `disabled`，舞台点击仅非末页前进 |
| 动画未解析 | `src-tauri/src/pptx_render.rs` / `pptx_viewer.rs`（grep `timing`/`anim` 零命中） | 解析器完全不解析 `<p:timing>`；`PptxViewer.tsx:147-155` `PptxSlide` 无动画字段 |
| HTML 骨架脉冲 | `src/components/Content/HtmlPreview.tsx:101-107` | `className="absolute inset-0 z-10 animate-pulse bg-[var(--app-sunken)]"`；主规格 `openspec/specs/reading/spec.md:396-413`（A-17）要求保留骨架 |
| pptx 整页加载态 | `src/components/Content/PptxViewer.tsx:1256-1271` | `if (loading) return <div>正在读取 PPT 演示…</div>` |
| docx 整页加载态 | `src/components/Content/DocxViewer.tsx:213-215`、`:170-180` | loading 时 `<div className="docx-state">正在读取 Word 文档…</div>`；容器常驻 |
| 图片加载空白 | `src/components/Content/PreviewView.tsx:2064-2085` | `<img data-testid="image-preview-img" src={convertFileSrc(path)}>`，asset 协议异步加载期间容器空白 |
| excalidraw 裁切 | `src/styles/viewers.css:944-950`、`:967-978`；`src/components/Content/ExcalidrawViewer.tsx:504-520` | `.excalidraw-viewport { overflow: hidden }` + `.excalidraw-svg { max-height: 70vh }` + `transform: scale()`，133% 时底部被裁 |
| 规格冲突 | `openspec/specs/reading/spec.md`（Markdown 演示条款） | Markdown 演示「右下角页码」「不循环」只约束 Markdown 演示；新增要求 scope 到 pptx，无冲突 |

## 冲突与空白（显式化）

- **Markdown 演示 vs pptx 演示**：主规格 reading 的 Markdown 演示条款（右下角 `n / N` 页码、不循环）不改；新增 pptx 演示要求（隐藏工具条、循环、动画）明确 scope 到 pptx 全屏演示，避免反向冲突。
- **动画范围**：用户「能支持动画效果」范围未定（对账 #6 语义风险最高）；默认首期入场动画（出现 / 淡入 / 飞入 / 擦除 / 缩放），强调 / 退出 / 路径动画 / 切换效果 Out of Scope，未确认前不动工。
- **动画与翻页交互**：当前页动画未播完时「下一页」先推进动画步骤、播完再翻页（默认），写入 spec delta 与锚点。
- **数据面**：本 change 不触及数据面路径清单内文件与配置字段；`cw-data-surface.sh new` 输出 SKIP（未命中信号），见 `openspec/changes/viewer-feedback-1221/design.md` `## 数据面`。
- **视觉数值**：新增 3 条台账（pptx 全屏演示 / 只读查看器加载态 / excalidraw 只读画布）落 `docs/design/system/decisions.md`（append-only），实现引用 `ledger:<部件>`。
