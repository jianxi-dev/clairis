# 设计 — viewer-feedback-1221

spec issue: #2925；输入对账（七列，10 行）已固化在该 issue `## 输入对账` 段（确认：全按默认）。本 change 承载 7 条需求/优化（#4/#5/#6/#7/#8a/#8b/#9），3 条缺陷（#1/#2/#3）走缺陷线。

## 决策

### D1 PPTX 演示隐藏底部工具条（对账 #4）

现状 `src/components/Content/PptxViewer.tsx:1022-1058` 的 `PresentationOverlay` 始终渲染 `.pptx-presentation-controls`（`pptx-present-prev` / `pptx-present-index` / `pptx-present-next` / `pptx-present-exit`）；样式在 `src/styles/viewers.css:1277-1326`；键盘翻页 keydown 在 `PptxViewer.tsx:955-988`；舞台点击在 `:1002-1005`（只在非末页时前进）；`Esc` 关闭。

修复：演示态不再渲染底部工具条（不显示任何控制条 / 页码 / 退出按钮），只呈现幻灯片；翻页由键盘（`→`/`←`/`PageUp`/`PageDown`/`空格`/`Enter`）与点击舞台驱动，`Esc` 退出；退出后页签与滚动位置保持。同步更新既有 e2e `e2e/tauri/format-readonly-xlsx-pptx.spec.ts:279-294`（断言 `pptx-present-index` 与翻页）为「无控制条 + 键盘 / Esc 仍生效」。主规格 reading 的 Markdown 演示条款（右下角 `n / N` 页码、不循环）不改，新增要求明确 scope 到 pptx 全屏演示。

验证：e2e 进入演示后 `.pptx-presentation-controls` 节点数 = 0、`[data-testid="pptx-presentation"]` 可见；按 `→` 翻页、按 `Esc` 退出回到原页签。

### D2 PPTX 演示翻页循环（对账 #5）

现状 `PptxViewer.tsx:959-975` keydown：`ArrowRight`/`PageDown`/`空格`/`Enter` → `Math.min(total - 1, safeIndex + 1)`；`ArrowLeft`/`PageUp` → `Math.max(0, safeIndex - 1)`；`Home`→0、`End`→total-1；舞台点击仅 `safeIndex < total - 1` 时前进；按钮首尾 `disabled`。

修复：首尾循环——末页再「下一页」回到第 1 页，第 1 页再「上一页」跳到末页；键盘、点击舞台与翻页控件行为一致；`Home`/`End` 仍直达首 / 末页；不再在首尾夹取 / 禁用。e2e 补循环断言（3 页时 `3/3` 按 `→` 得 `1/3`；`1/3` 按 `←` 得 `3/3`；点击舞台同循环）。

验证：e2e 断言循环索引迁移与 `Home`/`End` 直达；无首尾停住。

### D3 PPTX 演示入场动画（对账 #6）

现状：解析器 `src-tauri/src/pptx_render.rs` / `pptx_viewer.rs` 完全没有解析 `<p:timing>` 动画节点（grep `timing`/`anim` 零命中）；`PresentationOverlay`（`PptxViewer.tsx:936-1062`）一进页就整页渲染；`PptxSlide`（`PptxViewer.tsx:147-155`）无动画字段。

修复：解析每页 `<p:timing>` 的入场动画为有序步骤（目标 shape id、效果类型、触发方式 onClick/withPrevious/afterPrevious、delay），经受控节点随 slide 下发（如 `animations` 字段，camelCase）；前端演示进入含动画的页时，尚未播放动画的对象先隐藏，按点击或自动延时逐步出现（出现 / 淡入 / 飞入 / 擦除 / 缩放等常见入场动画）；当前页动画未播完时「下一页」先推进动画步骤，动画播完再翻页；无动画页立即翻页；动画只用受控属性 / 样式（CSS transition/opacity/transform），不执行脚本 / 外链。首期范围：入场动画；强调 / 退出 / 路径动画 / 切换效果不在本期。

验证：e2e mock slide 带 2 个入场动画 → 进页时动画对象不可见；第 1 次点击 / `→` 出现第 1 组；第 2 次出现第 2 组；第 3 次翻到下一页；带 delay 的自动播放步骤不点击也会出现；无动画页按 `→` 直接翻页。

### D4 HTML 预览骨架去脉冲动画（对账 #7）

现状 `src/components/Content/HtmlPreview.tsx:101-107`：`loading` 时渲染 `<div data-testid="html-preview-skeleton" aria-hidden="true" className="absolute inset-0 z-10 animate-pulse bg-[var(--app-sunken)]" />`；`animate-pulse` 即淡入淡出脉冲。主规格 reading `A-17`（`openspec/specs/reading/spec.md:396-413`）明文「iframe 加载期间 SHALL 显示骨架占位，加载完成后 SHALL 移除」——保留骨架，仅去掉脉冲动画。

修复：移除 `animate-pulse`（静态骨架，opacity 稳定），load 后骨架移除直接显示 iframe；不加淡入淡出过渡。

验证：e2e 未 load 前 `[data-testid="html-preview-skeleton"]` 可见且计算 `animation-name` = `none`（改前 `pulse`）、opacity = 1 稳定；load 后骨架节点数 = 0。

### D5 PPTX/DOCX 打开无整页「正在读取…」+ 首屏优化（对账 #8a）

现状 `PptxViewer.tsx:1256-1271`：`if (loading) return <div>正在读取 PPT 演示…</div>`（整页文字态，卸载查看器内容）；`DocxViewer.tsx:213-215`：loading 时 `<div className="docx-state">正在读取 Word 文档…</div>`；DocxViewer `:76-130` 并行 `read_file_base64` + `read_docx_structure_document` 后由 `docx-preview` 渲染；PptxViewer `:1082-1115` 调 `read_pptx_document` 一次返回全部幻灯片。

修复：去掉整页「正在读取…」文字态；查看器容器保持挂载（PptxViewer 渲染壳 / 内容区而不整页 return 文字；DocxViewer 容器常驻不渲染文字态）；首屏优化——解析 / 渲染并行或缓存（如按路径的会话级缓存，二次打开直接命中）、先出首屏再补全（pptx 先呈现首屏 / 就绪即渲染；docx 字节到达即可渲染、结构锚点就绪后补），加载期不出现整页文字占位闪烁。不改变只读 / 零执行边界。

验证：e2e mock 延迟 `read_pptx_document`（如 400ms）期间页面文本不含「正在读取 PPT 演示」且查看器容器已挂载，就绪后幻灯片可见；docx 同理不含「正在读取 Word 文档」；二次打开同一文件命中缓存（不再等待 IPC 或立即显示）。

### D6 图片加载无空白闪烁（对账 #8b）

现状 `src/components/Content/PreviewView.tsx:1225` 起的 `ImagePreview` 直接 `<img data-testid="image-preview-img" src={convertFileSrc(path)} onLoad={onImgLoad} ...>`（`:2064-2085`），asset 协议异步加载期间容器空白。

修复：图片加载期间不出现整页空白——保留上一帧（同查看器切换图片时）或显示占位（上一张 / 缩略图 / 低清），解码完成直接替换；不加淡入淡出（opacity 稳定 1，无 transition）；加载失败走既有错误 / 回退路径。与 `e2e/` 图片查看相关用例保持兼容。

验证：e2e mock 延迟图片加载期间 `[data-testid="image-preview"]` 内仍有可见上一帧或占位（非空白）；就绪后 `[data-testid="image-preview-img"]` 可见、计算 `opacity` = 1 且 `transition` 无淡入。

### D7 Excalidraw 缩放不裁切（对账 #9）

现状 `src/styles/viewers.css:944-950` `.excalidraw-viewport { width:100%; overflow:hidden; ... }`；`:967-978` `.excalidraw-svg { width:100%; height:auto; max-height:70vh; ... }`；`ExcalidrawViewer.tsx:504-520` `.excalidraw-canvas` 用 `transform: translate(...) scale(zoom)`；缩放 133% 时底部被容器裁切（截图 excalidraw放大后底部被截取.png）。

修复：去掉容器裁切限制——取消 `.excalidraw-viewport` 的 `overflow:hidden` 与 `.excalidraw-svg` 的 `max-height:70vh` 对缩放内容的截断；缩放 / 平移后画布按放大尺寸撑开布局（如滚动区 / 尺寸补偿），外层页面可滚动看到全部内容（含底部）；保留 ViewerZoom 通道（0.5–3 倍、⌘+/−/0、捏合 / ⌘滚轮、工具条）与拖拽平移、reset 时重置平移。

验证：e2e 缩放到 1.33/1.5 后 `.excalidraw-viewport`（或滚动容器）scrollHeight 覆盖缩放后内容高度；滚动到底后底部元素 boundingRect 底边在可视区内（不被 `overflow:hidden` 裁切）；拖拽仍改变平移（`data-dragging` true→false、transform 变化）；reset 回 100% 且平移归零。既有 `e2e/tauri/format-readonly-diagrams.spec.ts:175-260` 缩放用例保留并扩展。

## 数据面

本 change 不触及数据面路径清单内文件、不新增持久化字段、不改外观 / 入口类配置面（演示交互、加载态与 Excalidraw 缩放均为查看器内部行为）。`./scripts/cw-data-surface.sh new viewer-feedback-1221`（G0 阶段二）机检原始输出：

```
SKIP 数据面（未命中信号）: viewer-feedback-1221
```

故无六栏表；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## 验证策略

- 单测（vitest，真实链路 / 纯函数）：pptx 动画解析纯函数（`<p:timing>` → 有序步骤）、循环索引取模、缓存命中判定（若新增）；e2e 驱动真实键盘 / 点击 / 计算样式。
- e2e（Playwright）：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts`（演示无控制条 + 键盘 / Esc、循环翻页、动画步进、加载态无整页文字）、`e2e/tauri/format-readonly-diagrams.spec.ts`（Excalidraw 缩放不裁切 + 拖拽 / reset）、HTML 预览骨架（计算 `animation-name` = `none`）、图片查看器（加载期非空白 + opacity = 1）。
- 回归样本：中国?冢制药有限公司协同项目启动会.pptx（演示 / 动画 / 加载）、OA系统项目升级升迁方案文档模版.docx（加载态）、spec-to-issue-workflow.export-2.html（骨架）、Seeyon Workload Estimator — 致远协同售前工作量评估 AI 技能.jpeg（图片加载）、excalidraw 放大后底部被截取样本（缩放裁切）。
- 真机确认项：演示全屏（WKWebView）、Excalidraw 缩放 / 滚动、图片加载在 `npm run tauri dev` 手点关键路径；e2e 作防退化守卫并标注「需真机确认」。
- 数据面机检：`./scripts/cw-data-surface.sh new viewer-feedback-1221`（文案误报，六栏落点为「无」）；锚点机检：`./scripts/cw-conformance.sh generate/lock/verify viewer-feedback-1221`；拆票：`./scripts/cw-tickets-check.sh --change viewer-feedback-1221`（草稿 + `--live`）。
