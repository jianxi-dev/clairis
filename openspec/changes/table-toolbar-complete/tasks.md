# 任务 — table-toolbar-complete

> 切片原则：竖切，每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=table-toolbar-complete/任务号]`；1 任务 = 1 票。
> 视觉锚点：`design-system:§5;design-system:§6;ledger:表格工具条`。
> 依赖：1.2–1.4 共享 `applyInlineMark` 与工具条，建议同一执行者顺序完成；均依赖 1.1 的渲染链路。

## 1. 单元格工具条补全

- [ ] 1.1 `[change=table-toolbar-complete/1.1]` U 下划线
  - 用户可见：选中单元格/整行/整列后点 U，文字出现下划线；再点取消；预览同貌
  - `applyInlineMark` 支持开/闭不同标记；写 `<u>…</u>`；`renderCellText` 放行 `<u>`；预览 DOMPurify 放行
  - e2e：源码出现 `<u>`、编辑态 `<u>` 生效、预览 `<u>` 生效、再次点击去包裹
  - **数据面**: 无
  - 依赖：无
  - **视觉锚点**: `design-system:§6;ledger:表格工具条`

- [ ] 1.2 `[change=table-toolbar-complete/1.2]` ƒx 行内公式
  - 用户可见：选中单元格后点 ƒx，文本变为 `$…$` 并在编辑态/预览渲染为公式；capability `math` 关闭时显示原文
  - `renderCellText` 对 `$…$` 调 `renderMathHtml`（转义后匹配）；`applyInlineMark` 写 `$…$`
  - e2e：源码 `$x^2$`；编辑态出现 `.katex`；预览出现 `.katex`；关闭 math 能力时显示原文
  - **数据面**: 无
  - 依赖：1.1（共享 applyInlineMark 改造）
  - **视觉锚点**: `design-system:§6;ledger:表格工具条`

- [ ] 1.3 `[change=table-toolbar-complete/1.3]` ≡ 列对齐
  - 用户可见：选中整列后点 ≡，该列在默认→左→中→右间循环；表头与正文同步对齐；预览同貌
  - `TableBlock.aligns` + `parseTable` 读分隔行 + `buildTableMarkdown` 写分隔行；widget 给 `th/td` 设 `text-align`；工具条 ≡ 循环
  - e2e：分隔行变 `:---:`；`th/td` `text-align:center`；预览居中；循环回默认
  - **数据面**: 无
  - 依赖：无
  - **视觉锚点**: `design-system:§6;ledger:表格工具条`

- [ ] 1.4 `[change=table-toolbar-complete/1.4]` T 文字色
  - 用户可见：选中单元格后点 T 打开 8 色色板，选色后文字着色；默认清除；预览同貌
  - 写 `<span class="mdb-color-*">…</span>`；`renderCellText` 解析渲染；色板复用 `mdb-color-*`；点外部/Esc 关闭
  - e2e：源码 span 类正确、编辑态颜色生效、预览颜色生效、默认清除、外部点击关闭色板
  - **数据面**: 无
  - 依赖：1.1（共享 applyInlineMark 改造）
  - **视觉锚点**: `design-system:§5;design-system:§6;ledger:表格工具条`
