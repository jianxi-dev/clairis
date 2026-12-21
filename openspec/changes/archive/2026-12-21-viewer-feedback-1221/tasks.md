# 任务 — viewer-feedback-1221

> 1 任务 = 1 票；票标题前缀 `[change=viewer-feedback-1221/<任务号>]`。
> 视觉锚点：`ledger:pptx 全屏演示`（1.x/2.x/3.x）/ `ledger:html 预览骨架`（4.x）/ `ledger:只读查看器加载态`（5.x）/ `ledger:图片查看器`（6.x）/ `ledger:excalidraw 只读画布`（7.x）。
> 对账行：1→#4、2→#5、3→#6、4→#7、5→#8a、6→#8b、7→#9（spec issue #2925 `## 输入对账`）。
> 依赖：7 票全部无阻塞依赖，可并行；1.x/2.x/3.x 均触 `PptxViewer.tsx` 演示覆盖层但改区间不同（1 隐藏工具条、2 循环索引、3 动画播放），按 1→2→3 顺序合入以减少同文件冲突。
> **QG-6 集成 checkpoint**：共 7 票（≥6），在 4 票合并后与 7.1 完成时各执行一次集成 checkpoint（合并到集成分支 → 构建 → 浏览器打开一次验证已交付项）详见 7.1 票面。

## 1. PPTX 演示隐藏底部工具条

- [x] 1.1 `[change=viewer-feedback-1221/1.1]` pptx 全屏演示不再渲染底部工具条
  - 用户可见结果：进入 PPT 全屏演示后底部不再有「‹ 页码 › 退出演示」悬浮条，页面只呈现幻灯片；翻页用键盘 / 点击，退出用 Esc
  - `PptxViewer.tsx` `PresentationOverlay` 移除 `.pptx-presentation-controls` 整块（含 `pptx-present-prev`/`pptx-present-index`/`pptx-present-next`/`pptx-present-exit`）；保留键盘 keydown（`→`/`←`/`PageUp`/`PageDown`/`空格`/`Enter`）与点击舞台前进、`Esc` 退出；退出后页签与滚动位置保持；`viewers.css` 中 `.pptx-presentation-controls` 相关规则可保留（无渲染）或删除；reading delta 新增「pptx 全屏演示隐藏底部工具条」要求（scope 到 pptx，不改 Markdown 演示条款）
  - e2e：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 既有演示用例改为断言 `.pptx-presentation-controls` 节点数 = 0、`pptx-presentation` 可见；按 `→`/`←` 翻页、按 `Esc` 退出回到原页签
  - **数据面**: 无
  - **视觉锚点**: `ledger:pptx 全屏演示`

## 2. PPTX 演示翻页循环

- [x] 2.1 `[change=viewer-feedback-1221/2.1]` pptx 全屏演示首尾循环翻页
  - 用户可见结果：演示到末页再按「下一页」回到第 1 页，第 1 页按「上一页」跳到末页；键盘、点击舞台与控件一致；Home/End 仍直达首 / 末页
  - `PptxViewer.tsx` keydown 与舞台点击改为取模循环（`(safeIndex + 1) % total` / `(safeIndex - 1 + total) % total`）；`Home`→0、`End`→total-1 不变；不再在首尾夹取 / 禁用；reading delta 新增「pptx 全屏演示翻页循环」要求
  - e2e：3 页演示断言 `3 / 3` 按 `→` 得 `1 / 3`、`1 / 3` 按 `←` 得 `3 / 3`；点击舞台在末页回到第 1 页；`Home`/`End` 直达
  - **数据面**: 无
  - **视觉锚点**: `ledger:pptx 全屏演示`

## 3. PPTX 演示入场动画

- [x] 3.1 `[change=viewer-feedback-1221/3.1]` pptx 演示解析并播放 `<p:timing>` 入场动画
  - 用户可见结果：演示进入含动画的页时对象按点击或自动延时逐步出现（出现 / 淡入 / 飞入 / 擦除 / 缩放），不是一进页全部显示；当前页动画未播完时「下一页」先推进动画步骤，播完再翻页；无动画页立即翻页
  - 后端 `src-tauri/src/pptx_render.rs` / `pptx_viewer.rs` 解析每页 `<p:timing>` 入场动画为有序步骤（目标 shape id、效果类型、触发方式 onClick/withPrevious/afterPrevious、delay），经受控节点随 slide 下发（`animations` 字段，camelCase）；`PptxViewer.tsx` `PptxSlide` 增 `animations`，`PresentationOverlay` 进页时未播放对象先隐藏、按点击 / 自动延时逐步出现（CSS transition/opacity/transform，不执行脚本 / 外链）；「下一页」先推进动画步骤；reading delta 新增「pptx 全屏演示入场动画」要求（首期入场动画，强调 / 退出 / 路径 / 切换 Out of Scope）
  - e2e：mock slide 带 2 个入场动画 → 进页时动画对象不可见；第 1 次点击 / `→` 出现第 1 组；第 2 次出现第 2 组；第 3 次翻到下一页；带 delay 的自动播放步骤不点击也会出现；无动画页按 `→` 直接翻页
  - **数据面**: 无
  - **视觉锚点**: `ledger:pptx 全屏演示`

## 4. HTML 预览骨架去脉冲动画

- [x] 4.1 `[change=viewer-feedback-1221/4.1]` HTML 预览骨架去掉 `animate-pulse` 脉冲动画
  - 用户可见结果：打开 HTML 预览时不再看到骨架 / 占位的淡入淡出闪烁，加载完成直接显示页面
  - `HtmlPreview.tsx` 骨架 `className` 去掉 `animate-pulse`（保留静态骨架占位，opacity 稳定）；load 后骨架移除直接显示 iframe，不加淡入淡出过渡；reading delta 新增「HTML 预览骨架无脉冲动画」要求（保留主规格 A-17 骨架条款）
  - e2e：未 load 前 `[data-testid="html-preview-skeleton"]` 可见且计算 `animation-name` = `none`（改前 `pulse`）、opacity = 1；load 后骨架节点数 = 0
  - **数据面**: 无
  - **视觉锚点**: `ledger:html 预览骨架`

## 5. PPTX/DOCX 打开无整页文字加载态

- [x] 5.1 `[change=viewer-feedback-1221/5.1]` pptx/docx 打开去掉整页「正在读取…」并优化首屏
  - 用户可见结果：打开 pptx/docx 不再先闪整页「正在读取…」文字，内容尽快直接出现；二次打开同一文件立即显示（命中缓存）
  - `PptxViewer.tsx` 去掉 `if (loading) return <div>正在读取 PPT 演示…</div>` 整页文字态，查看器壳 / 内容区保持挂载；`DocxViewer.tsx` 去掉 loading 时 `<div className="docx-state">正在读取 Word 文档…</div>`（容器常驻）；首屏优化（解析 / 渲染并行或按路径会话级缓存、先出首屏再补全），加载期不出现整页文字占位闪烁；不改变只读 / 零执行边界；reading delta 新增「只读查看器打开无整页文字加载态」要求
  - e2e：mock 延迟 `read_pptx_document`（如 400ms）期间页面文本不含「正在读取 PPT 演示」且查看器容器已挂载，就绪后幻灯片可见；docx 同理不含「正在读取 Word 文档」；二次打开同一文件命中缓存（不再等待 IPC 或立即显示）
  - **数据面**: 无
  - **视觉锚点**: `ledger:只读查看器加载态`

## 6. 图片查看器加载无空白

- [x] 6.1 `[change=viewer-feedback-1221/6.1]` 图片加载期间不出现整页空白
  - 用户可见结果：点开图片不再先看到空白页再出图；加载期间保留上一帧或占位，就绪即显示
  - `PreviewView.tsx` `ImagePreview` / `ImageViewer` 加载期间保留上一帧（同查看器切换图片时）或显示占位（上一张 / 缩略图 / 低清），解码完成直接替换；不加淡入淡出（opacity 稳定 1，无 transition）；加载失败走既有错误 / 回退路径；reading delta 新增「图片查看器加载无空白」要求
  - e2e：mock 延迟图片加载期间 `[data-testid="image-preview"]` 内仍有可见上一帧或占位（非空白）；就绪后 `[data-testid="image-preview-img"]` 可见、计算 `opacity` = 1 且 `transition` 无淡入
  - **数据面**: 无
  - **视觉锚点**: `ledger:图片查看器`

## 7. Excalidraw 缩放不裁切

- [x] 7.1 `[change=viewer-feedback-1221/7.1]` excalidraw 只读画布缩放不再被容器裁切底部
  - 用户可见结果：放大 excalidraw 后能完整看到底部内容（页面可滚动 / 扩展），不再被容器边界裁掉；拖拽平移与缩放通道保留
  - `src/styles/viewers.css` 取消 `.excalidraw-viewport` 的 `overflow: hidden` 与 `.excalidraw-svg` 的 `max-height: 70vh` 对缩放内容的截断；`ExcalidrawViewer.tsx` 缩放 / 平移后画布按放大尺寸撑开布局（滚动区 / 尺寸补偿），外层页面可滚动看到全部内容；保留 ViewerZoom 通道（0.5–3 倍、⌘+/−/0、捏合 / ⌘滚轮、工具条）与拖拽平移、reset 时重置平移；reading delta 新增「excalidraw 只读画布缩放不裁切」要求
  - e2e：`e2e/tauri/format-readonly-diagrams.spec.ts` 扩展缩放用例——缩放到 1.33/1.5 后 `.excalidraw-viewport`（或滚动容器）`scrollHeight` 覆盖缩放后内容高度；滚动到底后底部元素 boundingRect 底边在可视区内（不被 `overflow: hidden` 裁切）；拖拽仍改变平移（`data-dragging` true→false、transform 变化）；reset 回 100% 且平移归零
  - **数据面**: 无
  - **视觉锚点**: `ledger:excalidraw 只读画布`

> **QG-6 集成 checkpoint**：本票 7.1 完成（累计第 7 票）时合并到集成分支并构建 + 浏览器打开验证 7 项交付；第 4 票合并时执行一次中间集成 checkpoint（见 tasks 注记）。
