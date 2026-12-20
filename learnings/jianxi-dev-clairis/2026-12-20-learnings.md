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

## 2026-12-20 只读查看器保真与交互批（PPTX / DOCX / Drawio / 缩放持久化）

### 根因层

- **WKWebView `text-wrap: pretty` 把中文表格挤成窄列**：DOCX 单元格每行只剩约 5 字、右侧大片空白，根因不是列宽而是 `.viewer-scope p` 的 `text-wrap: pretty`。改为 `wrap` 后单元格恢复满宽，PPTX 断行也同步改善。WebKit 特有的换行算法必须在 WebKit 里复测，不能只看 Chromium 截图。
- **Word 纯白底纹在暖纸皮肤下变成白色矩形**：该运维手册有 932 处 `w:shd fill="FFFFFF"`，此前只处理了深色主题的浅底映射。近白底纹应作为纸张中性底（段落透出底层，单元格铺当前纸色），否则切换 reader skin 就露馅。
- **PPTX 不是「字体不对」，是 OOXML 语义缺失**：对照 WPS 逐页复现后发现 `bodyPr wrap="none"`、`vert="eaVert"`、`a:custGeom` 路径、`grpSpPr` 组填充、`tableStyles.xml` 首行/隔行带、`a:ln` 箭头、零宽/零高直线、母版 `blipFill` 背景、形状 `alpha`/阴影/`chevron` 凹口文本以及 `roundRect` 的 `avLst/adj` 都没有完整解析。补语义而不是为单页写特判后，7 页对比图一次收敛。
- **CSS 百分比圆角会把宽矩形变成椭圆角**：`borderRadius: 10%` 按宽高分别计算，3.29×1.16in 的卡片圆角横向远大于纵向。正确做法是按 `avLst/adj`（本页 5818/100000）乘短边换算成绝对圆角；表头缺省 `16667` 同理。
- **PPTX 末尾空白 run 会多造一行**：段落末尾只有空格/Tab 的 run 在 PowerPoint 不参与可见排版，但会被渲染成额外制表位或空行，把后续段落挤出固定高度单元格。渲染前裁掉尾部空白 run 与尾随空格。
- **Draw.io 捏合慢的根因是重复整图刷新与缓动**：每个手势事件调用 `scaleAndTranslate` 后还显式 `validate + refresh`，DOM 节点每帧重建；再加 rAF 缓动只会让手感更慢。改为直接按手势目标比例缩放、移除多余刷新后，单次手势事件约 3–8ms，节点不再重建。
- **Excalidraw 的 CSS `zoom` 在 `width:100%` SVG 上不产生视觉缩放**：实测 `zoom:1.1` 时 canvas/SVG 的 `getBoundingClientRect` 宽度不变。改在 stage 上做 `translate + scale` 才真正缩放，并支持拖拽平移。
- **切页签丢缩放**：查看器随页签切换卸载重建，`useViewerZoom` 初始恒为 1。按页签 id 在内存 Map 保存缩放、关闭页签时清理，既满足切回保持，也满足关闭重开/重启复位。

### 模式层

- **只读 Office 渲染先补 OOXML 语义，再看系统字体差异**：同一类页面反复「像但不对」时，优先检查 `bodyPr`、几何、表格样式、组继承与颜色变换，不要靠调字号/边距碰运气。
- **WPS / PowerPoint / QuickLook 对比图是最快的验收夹具**：真实文件配合 WPS 截图能直接暴露缺失语义；只跑 DOM 断言很容易把「文本存在」当成「版面正确」。
- **交互性能问题先数每帧做了什么**：`validate + refresh`、重建 DOM、缓动插值都会叠加延迟；先删重复工作，再谈平滑。
- **新 CSS 文件不得引入裸色值与 px**：项目门禁只减不增；PPTX 固定墨色/纸色放 `viewers.css` 的自定义变量，像素尺寸用 rem/cqw，提交前跑 `check-tokens.mjs --only=A`、`check-px.mjs --only=css`。
- **提交前确认运行实例**：本机同时存在多个工作区实例，改完必须重建并重启当前测试实例；旧 dev 窗口会让人误判「修复没生效」。

### 验证层

- `npx tsc --noEmit`；全量 Vitest 289 文件 / 3738 项通过；Rust 单测 940 项通过；Draw.io E2E 8 项通过（1 项首次帧重载 flaky，重试通过）；结构化 PPTX E2E 2 项通过。
- 真实文件对照：`中国?冢制药有限公司协同项目启动会.pptx` 第 2/3/4/5/8/10/12/14 页与 WPS 截图逐页核对；`衡芯工程_OA系统系统运维手册_V1.0.docx` 暖纸皮肤下 632 个近白节点背景归零；Draw.io 业务逻辑图实测捏合/拖动/宽度自适应与切页恢复。
- 仍需真机确认：Mac 触控板捏合手感、PPTX 与 WPS 个别字体抗锯齿/渐变细节差异属于平台与字体环境差异，交付说明保留。
