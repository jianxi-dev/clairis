## 2026-12-20 编辑器反馈批（下划线 / 表格 / 嵌入 / 分栏 / 滚动条）

### 根因层（最值钱）

- **拖动滚动条后单击正文先跳回旧位置再闪回**：WKWebView 的 overlay 滚动条与 `.cm-content` 重叠，拖动时鼠标按下/带键移动事件漏进正文。CM6 把这串事件当成从拖动前坐标开始的拖选，选区锚点停在旧位置；下一次单击触发焦点/光标揭示时先把正文拉回旧锚点，再被点击位置拉回新位置。
  - 教训：**可见的中间态必须从事件源头阻断，不能靠 setTimeout / 下一帧事后纠正**。之前加的 click 延时守卫虽然最终折叠了选区、还原了 `scrollTop`，但浏览器已经先把旧位置画出来，所以用户看到的仍是「先回拖拽前再闪回新位置」。
  - 修法：`ContentArea.tsx` 在捕获阶段拦截 `.cm-scroller` 右缘滚动条命中带内、非 `.cm-line` 目标的 `mousedown`，`stopPropagation()` + `preventDefault()`，不让 CM6 启动 `MouseSelection`；不拦正文行点击和正常拖选。
- **手绘 / 马克笔下划线多行只剩首末行**：`::after` 绝对定位盒在 inline 跨行时每个元素只有一个，中间行自然没有线。改为 inline 元素自身的 `radial-gradient` 可重复背景（按行分片绘制），并把表格单元格 / 输入框的同名规则收口到同一套样式。
- **嵌套下划线与颜色 / 强调混排裸露源码**：选区跨越 `<u>`、`mdb-color-*`、`<strong>/<em>/<del>` 或 Markdown `**` / `*` / `_` / `~~` 时，原先只会包一层新标签，出现交叉标签或裸标记。`toolbar-shared.ts` 改为按包裹边界拆分、可完整包住时扩到外层，发生 Markdown 标记碰撞时回退等价 HTML 标签；`boldItalic.ts` 同步识别原始 `<strong>/<b>/<em>/<i>/<del>/<s>` 标签；预览与编辑态共用解析结果。
- **嵌入文件三态与对齐互相打架**：卡片 / 预览态原先仍保留正文或写死属性宽度，对齐更新依赖重建节点；外层 `text-align`、`white-space: pre-wrap` 还会继承进渲染后的内嵌 Markdown。现在三态显隐由 `data-embed-state` 选择器兜底（`card` 只留文件名、`preview` 只留文件卡头、`embed` 显示全尺寸正文），对齐用原地 `updateDOM` 更新，内嵌正文套中性容器并恢复普通换行 / `text-align: start`。
- **分栏折叠后分隔条变粗 / 压住滚动条**：嵌套分栏一侧宽度为 0 时父子分隔条重合，两条 4px 叠成 8px；折叠态还保留外扩命中区，会盖住可见格右缘滚动条。修法：子节点在贴合父边界时隐藏自己的分隔条；折叠态命中区收回自身宽度；主轴尺寸统一取 `--space-4` 防止 flex 拉伸。

### 模式层（可复用判断）

- **交互类「拖拽后单击误选」先还原事件链，不要先加守卫**：在 Chromium 探针里用右缘 `mousedown → scrollTop=1500 → 带键 mousemove` 直接复现出 CM6 选区 `anchor=8, head=648`，证明是 `MouseSelection` 的锚点残留，再把修复放在 `mousedown` 捕获阶段，问题一次收敛。
- **延时修状态不等于修行为**：任何 `setTimeout(0)` / `requestAnimationFrame` 里折叠选区、回写 scrollTop 的补丁，只要用户能看见它纠正前的那一帧，就仍是可见回归。判据：能不能在错误状态成立前拦掉触发它的输入。
- **选择器命中带与正文保护范围一起写**：滚动条命中带只取右缘 `max(滚动条宽度, 24px)`，正文行始终有 `2rem` 内边距，先排除 `.cm-line` 目标再拦截，避免重演宽泛选择器把正文点击一起拦死的事故（见 `incident-crop-jump-1678.md`）。
- **CSS 字面量栅栏在提交前跑**：`node scripts/check-px.mjs` 拦下 `editor.css` 新增 4 处 px；把 4px / 2px 换成已有的 `--space-4` / `--space-2`，栅栏从 1029 基线降到 1017，样式无行为改动。不要手改 `px-baseline.json` 绕过。
- **预览样式与编辑器样式共享口径**：颜色、下划线线型、嵌入正文分别走共享解析 / 共享类 / 共享 token，避免「预览正常、编辑态或表格里掉样式」的重复修补。

### 验证层

- 新增 / 更新回归：`e2e/editor-feedback-1220.spec.ts`（20 项，覆盖滚动条拖动后不误选、下划线局部与重叠强调、嵌入三态、任务缩进等）、`e2e/embed-feedback-1220.spec.ts`、`e2e/pane-feedback-1220.spec.ts`、`e2e/table-cell-underline.spec.ts`、`e2e/table-multiline-marker.spec.ts`、`e2e/table-multiline-pencil.spec.ts`、`e2e/body-multiline-handdrawn.spec.ts`。
- 验证数据：`npx tsc --noEmit`、`npm run build`、Vitest `287` 文件 / `3741` 项通过；`editor-feedback-1220` `20/20` 通过；`check-px`、`check-tokens`、CSS manifest、App ACL、`git diff --check` 通过。
- 仍需真机确认的项：WKWebView overlay 滚动条命中带与原生光标揭示在 headless 无法完全复现，真机复测「拖动滚动条后单击正文」不先回跳，并确认正常拖选仍可选中。
