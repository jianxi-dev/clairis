# 任务 — editor-surface-batch27

> 切片原则：每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=editor-surface-batch27/<任务号>]`；1 任务 = 1 票。
> 依赖：A（大纲）与 B（命中高亮）文件不重叠，可并行；C（预览态高亮）依赖 B 的命中区间契约，建议 B 之后。
> 集成 checkpoint（QG-6，票数 ≥6）：本批 3 票，每完成 1 票合并到集成分支跑一次四件套并浏览器打开一次，记录「用户现在能看到什么」。

## A. 大纲缩放增强（行 1 + 行 3）

- [ ] A.1 [change=editor-surface-batch27/A.1] 大纲拖拽高度真正生效 + 缩放把手扩为 w / sw
  - 拖拽态高度上限改窗格可用高（默认态仍 420 上限，引用 `design-system:§3`）；`OUTLINE_RESIZE_EDGES` 扩为 `["e","s","se","w","sw"]`，补 w / sw 的 `RESIZE_HANDLE_STYLE` / `RESIZE_HANDLE_CURSOR`；西缘拖拽左缘跟随指针、右缘锚死，钳制不越窗格左界（复用 `previewAnchor` west 分支）；`DRAG_THRESHOLD_PX=4` 沿用
  - 涉及文件：`src/components/Content/OutlineMenu.tsx`、`src/lib/outlineResize.ts`、`src/styles/editor.css`（`.biaoyue-outline-resize-handle` 的 w / sw 定位）
  - e2e：拖下缘把面板拉高到超过 420 且接近窗格底（计算高度随拖拽增大、不被压回）；拖左缘 / 左下角面板左移变宽且不越窗格左界；重开回默认尺寸
  - **视觉锚点**: `design-system:§3`
  - **数据面**: 无

## B. 命中高亮可见性 + 编辑态表格覆盖（行 4 + 行 5）

- [ ] B.1 [change=editor-surface-batch27/B.1] 命中高亮改实底高对比
  - `.cm-search-hit` 底 / 字改取 `--app-accent-fill` + `--app-on-accent`（引用 `design-system:§6`「搜索命中高亮」条款），圆角沿用 `--radius-4`；亮暗双主题均能辨识；SHALL NOT 新增色 token
  - 涉及文件：`src/styles/search-float.css`
  - e2e：代码块 / 引用标注 / 高亮块内命中词的计算底色为实底（非透明 / 非半透明浅底），命中词文字与底色对比度可辨
  - **视觉锚点**: `design-system:§6`; `design-system:§7.8`
  - **数据面**: 规格,消费

- [ ] B.2 [change=editor-surface-batch27/B.2] 编辑态表格单元格内命中高亮
  - 命中区间（`setSearchHighlight` 同源）传入 `TableWidget`，`buildCell` 把落在单元格文本区间内的命中子串包裹为命中标记（复用 `cm-search-hit` 类，与正文同一 token 对）；`createTableDecorations` 接收当前命中区间集合，按 `TableBlock.from/to` 与单元格文本区间求交；SHALL NOT 另立命中状态源
  - 涉及文件：`src/editors/decorations/table.ts`、`src/editors/decorations/index.ts`（`createTableDecorations` 签名）、`src/editors/searchHighlight.ts`（区间契约不变）
  - e2e：编辑态表格单元格内命中词渲染命中标记，节点数与命中数一致；文档变更后装饰重建时命中区间重算正确
  - **视觉锚点**: `design-system:§6`
  - **数据面**: 消费

## C. 预览态命中高亮（行 6）

- [ ] C.1 [change=editor-surface-batch27/C.1] 预览态正文命中持久高亮 + 清理时机
  - 预览态在 `.preview-content` 内按命中序数注入命中标记（复用 `findPreviewMatchNode` 序数语义），同一 token 对；清理时机覆盖查询变化 / 一键清空 / 重开清词 / 关闭浮窗 / 切换模式（preview ↔ edit / source），不残留、不泄漏到编辑态；既有 `appliedKeyRef` 去抖语义保持
  - 涉及文件：`src/components/Content/SearchReplacePanel.tsx`、`src/lib/previewLocate.ts`、`src/components/Content/PreviewView.tsx`（或等价注入层）、`src/styles/reader.css` / `src/styles/search-float.css`（预览态标记样式）
  - e2e：预览态搜索多次命中词，预览正文全部命中渲染标记；修改查询后旧标记移除、新标记出现；清空 / 关闭浮窗后标记归 0；切到编辑态后预览标记已移除、编辑态按自身状态渲染
  - **视觉锚点**: `design-system:§6`
  - **数据面**: 消费
