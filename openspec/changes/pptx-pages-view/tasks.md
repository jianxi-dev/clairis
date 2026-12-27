# tasks — pptx-pages-view

> 1 任务 = 1 票；票标题前缀 `[change=pptx-pages-view/<任务号>]`。
> 验收锚点：`openspec/changes/pptx-pages-view/anchors.md`（R-1..R-5）。
> 对账：spec issue [#3302](https://github.com/jianxi-dev/clairis/issues/3302) `## 输入对账（5 行）` 已确认（全按默认；#2 为幻灯片浏览视图，选择 PPT 页，不是对象列表，用户补充 WPS 里叫「幻灯片浏览」并附截图；#4 复制选中 PPT 页里的全部内容，2026-12-27 用户确认）。
> 依赖：1.2 依赖 1.1；1.3 依赖 1.2；1.4 依赖 1.2、1.3；2.1 依赖 1.1–1.4。
> 票数 5 < 6，不强制 QG-6 集成 checkpoint。
> 无数据面（见 design.md `## 数据面`）。

## 1. 修正任务

- [ ] 1.1 `[change=pptx-pages-view/1.1]` 页面宽度自适应：去 1200px 列宽上限 + 960px 基准 + 窗格变窄自动等比缩放
  - 用户可见结果：宽窗格（≥1200px）打开 pptx 时内容盒铺满窗格（无 1200px 居中上限），幻灯片画布 100% 显示宽 = 960px 且水平居中；窗格缩到 <960px 时画布自动等比缩到可用宽（无横向滚动）；窗格恢复 ≥960px 画布回到 960px；⌘+ 放大后画布宽 > 960px 且 = 960×zoom，⌘0 回到 100% 即 960px；切页 / 卸载无残留监听
  - 实现：`src/styles/viewers.css` 新增 `.viewer-scope.pptx-readonly { max-width: none; margin-inline: 0; }`；`.pptx-slides-inner` 宽改为 `calc(min(960px, 100%) * zoom)` 且 `margin-inline: auto`；保留 `1.8605cqw` 字号比例与既有 `useViewerZoom`（0.5–3 / ⌘+/⌘-/⌘0 / Ctrl+滚轮 / 捏合 / 会话记忆）
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts`（宽窗格全幅 + 960px 居中；窄窗格可用宽自适应无横向滚动；⌘+/⌘0 基准 960px；切页无残留）
  - 视觉锚点：ledger:pptx 页面基准宽与全幅
- [ ] 1.2 `[change=pptx-pages-view/1.2]` 幻灯片浏览视图：页网格（页码/缩略图/分区标题）+ 单选/Ctrl/Shift/圈选 + 选中边框线 + 双击返回
  - 用户可见结果：工具条「幻灯片浏览」开关打开页网格（每项缩略图 + 上方页码；有分区按分区标题分组，无分区平铺）；单击单选、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选；选中页以 `--app-accent` 边框线标示；双击页回到阅读视图并定位该页；退出后页网格无残留
  - 实现：D2 工具条开关（`data-testid="pptx-sorter-toggle"`，aria-pressed）+ 页网格（`SlideCanvas thumbnail` + 页码）；D3 Rust 只读命令 `read_pptx_sections`（`p14:sectionLst` 解析，无分区 / 损坏返回空数组）+ 注册 `lib.rs` / `permissions/app-commands.toml` + Rust 单测；D4 选中模型（`selected` / `anchor` / 既有 `activeIndex`）；双击经 `pendingScrollRef` / `goToSlide` 回阅读视图定位
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts`（页网格项数 = 总页数 + 页码；多选四态与选中边框；双击返回定位；退出无残留）
  - 单测：Rust `read_pptx_sections` 有分区 / 无分区 / 损坏降级；vitest 选中模型纯函数
  - 视觉锚点：ledger:pptx 幻灯片浏览与多选选中态
- [ ] 1.3 `[change=pptx-pages-view/1.3]` 缩略图多选：与幻灯片浏览共享选中集（Ctrl/⌘ 跳选、Shift 连选、拖拽圈选、边框线）
  - 用户可见结果：左侧缩略图栏单击单选并切页；Ctrl/⌘ 跳选、Shift 连选、空白拖拽圈选只改选中集不切页不滚动；选中缩略图以 `--app-accent` 边框线标示；与幻灯片浏览共享同一选中集；当前页既有 `is-active` 标记保留可叠加
  - 实现：D4 选中模型接入缩略图栏（单击 `goToSlide(i)` + 单选；Ctrl/Shift 不切页不滚动；拖拽圈选）；选中集跨视图共享；页签卸载清空
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts`（缩略图多选后当前页不变；切到幻灯片浏览仍见同选中集；选中边框含 `--app-accent`）
  - 视觉锚点：ledger:pptx 幻灯片浏览与多选选中态
- [ ] 1.4 `[change=pptx-pages-view/1.4]` 复制选中页全部内容：⌘C + 工具条「复制」按钮 + 整页文本抽取（多页按页序）
  - 用户可见结果：选中页后按 ⌘C 或点工具条「复制」按钮，所选页全部可读内容（标题 / 正文 / 形状 / 表格 / 图表 / SmartArt）按页序写入系统剪贴板，多页以「第 N 页」分隔；未选中时不劫持原生复制；所选页无文本时不写剪贴板并提示「所选页没有可复制的文本」；文件字节不变
  - 实现：D5 新增 `src/lib/pptxPageText.ts`（`slidePageText` / `selectionPageText`，沿用 `uncoveredSlideText` 去重口径）；`PptxViewer.tsx` 工具条「复制」按钮 `data-testid="pptx-copy-selected"` + ⌘C/Ctrl+C 拦截（仅 `selected.size >= 1` 且原生选区为时空）；`navigator.clipboard.writeText`；`mediaNotice`（`role="alert"`）提示；成功短暂显示「已复制 N 页」（1.5s 复位）
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts`（复制文本含所选页关键字、不含未选页、页序正确；未选不劫持；无文本提示）
  - 单测：vitest `pptxPageText` 纯函数（单页 / 多页 / 空文本 / 去重口径）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 汇验

- [ ] 2.1 `[change=pptx-pages-view/2.1]` 全量汇验 + 真机清单 + QG-5 独立探针（真机清单 `.artifacts/pptx-pages-view/real-device-checklist.md` 含「需真机确认」；四态 state-coverage）
  - 用户可见结果：4 项功能全部用户路径端到端通过；真机清单落档标注「需真机确认」项（WKWebView 剪贴板权限 / 拖拽圈选手感 / 滚动与缩放）
  - 实现：全量 e2e / vitest / cargo 回归；QG-5 独立探针（构建后逐场景浏览器打开记录用户可见行为 + 四态 state-coverage）；真机清单文档 `.artifacts/pptx-pages-view/real-device-checklist.md`
  - e2e：全部 pptx-pages-view spec 全绿（新增用例 ≥ 6 条）
  - 视觉锚点：design-system:§7.1 控件密度
