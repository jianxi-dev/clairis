# tasks — excalidraw-editor-2

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor-2/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor-2/anchors.md`（R-1..R-6）。
> 对账：spec issue [#3217](https://github.com/jianxi-dev/clairis/issues/3217) `## 输入对账（12 条）`（全按默认；2026-12-25）。
> 依赖：1.1 为底座；1.7 依赖 1.1；2.1 依赖 1.1–1.9。
> 无数据面（见 design.md `## 数据面`）。
> QG-6 集成 checkpoint：票数 ≥ 6，在 1.1–1.9 全部完成后由 2.1 执行（构建 + 浏览器逐场景打开记录「用户现在能看到什么」）。

## 1. 预览与识别

- [ ] 1.1 `[change=excalidraw-editor-2/1.1]` excalidraw 预览改官方只读渲染 + 主题背景 + 全幅画布（含内嵌改官方只读）
  - 用户可见结果：打开带 871 条压感手绘的 `.excalidraw` 预览立即显示与编辑态一致的笔迹，无「871 项不支持元素」；背景跟随应用当前主题背景色（亮/暗/暖主题 `--app-bg`，不取场景底色）；预览铺满窗格（无阅读栏宽度限制）
  - 实现：`ExcalidrawViewer.tsx` 预览与 `ExcalidrawEditor` 共用官方只读视图（`viewModeEnabled`、无编辑 UI、无保存链路），撤下 `excalidrawStaticSvg` 静态渲染与诊断计数；背景强制当前主题背景色（`viewBackgroundColor` 覆盖为 `--app-bg` 计算值）；预览容器全幅（去 `max-width` 约束）；`fileEmbed.ts` 内嵌白板同步改官方只读渲染
  - e2e：`e2e/tauri/excalidraw-preview.spec.ts`（官方只读渲染保真、无「不支持元素」、亮/暗/暖主题背景、全幅宽度）；既有 excalidraw 系列回归
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.2 `[change=excalidraw-editor-2/1.2]` draw.io 预览全幅画布
  - 用户可见结果：打开 `.drawio` 预览铺满窗格宽度（无阅读栏宽度限制），缩放/平移/页面切换保留
  - 实现：`DrawioViewer.tsx` 外层容器与样式去最大宽度约束（仅 drawio 预览）
  - e2e：drawio 预览宽度断言（容器宽度 == 窗格内容宽度）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.3 `[change=excalidraw-editor-2/1.3]` 裸 `.md` 的 Obsidian Excalidraw 内容识别为白板
  - 用户可见结果：打开扩展名 `.md`、frontmatter `excalidraw-plugin:` + `## Drawing` 块的文档 → 按白板页签打开（文件名不变、不按 Markdown 乱码）；普通 `.md` 仍按 Markdown
  - 实现：打开流程内容嗅探（frontmatter + Drawing 块）→ `fileKind = excalidraw`；`fileTypeOf` / `detectFileKind` 增加嗅探入口；Rust `ensure_excalidraw_container` / `detect_excalidraw` / `index::extract::detect_kind` 接受嗅探命中的 `.md`；打开对话框与拖入同口径
  - e2e：`e2e/tauri/excalidraw-md-sniff.spec.ts`（`.md` 白板打开 + 编辑入口；普通 `.md` 仍 Markdown；打开对话框/拖入）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 编辑交互与快捷键

- [ ] 1.4 `[change=excalidraw-editor-2/1.4]` 保存成功后留在编辑态
  - 用户可见结果：编辑态按 ⌘S / 保存成功后仍留在编辑画布（改动已落盘、dirty 清零、可继续画），不自动回只读
  - 实现：`ExcalidrawViewer` `onSaved` 不再 `stopEditing`；`ExcalidrawEditor` 保存成功后更新 `baseSha256`、清 dirty、留编辑态；同步既有「保存后回只读」e2e 断言
  - e2e：`excalidraw-save.spec.ts` 更新（保存后 editor host 仍在、可继续编辑再保存）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.5 `[change=excalidraw-editor-2/1.5]` 移除编辑态工具栏「导出 SVG」「导出 PNG」按钮
  - 用户可见结果：编辑态工具栏不再出现导出按钮（导出用官方引擎菜单）；保存 SVG/PNG 容器仍可用
  - 实现：删 `ExcalidrawEditor` 导出按钮与 `exportImage` 动作及相关 CSS；保留 `excalidrawExport.ts` 给容器保存；更新/移除 `excalidraw-export.spec.ts` 工具栏断言
  - e2e：编辑态工具栏导出按钮数量 = 0；SVG/PNG 容器保存回归
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.6 `[change=excalidraw-editor-2/1.6]` 撤销/重做快捷键生效（excalidraw 内 Ctrl/Cmd+Z + macOS md 的 Cmd 变体）
  - 用户可见结果：excalidraw 编辑态内 Ctrl+Z / Cmd+Z 撤销、Shift+Z 重做生效；macOS 下 md 等编辑器 Cmd+Z / Cmd+Shift+Z 与 Ctrl 变体同样生效
  - 实现：`App.tsx` 全局 ⌘Z 处理器在 excalidraw 编辑态不劫持、不抢焦点；查清 macOS Cmd 撤销/重做失效根因（`keybindings` / 菜单转发）并补齐
  - e2e：`excalidraw-shortcuts.spec.ts`（excalidraw Ctrl+Z 撤销元素）+ md 编辑器 Cmd+Z / Cmd+Shift+Z 撤销重做
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.7 `[change=excalidraw-editor-2/1.7]` 修复 Markdown 内嵌白板「无法读取白板」
  - 用户可见结果：真实桌面环境 Markdown 内嵌 `![alt](x.excalidraw)` 显示只读白板（非「无法读取白板」），可点「编辑白板」；缺失/损坏仍可读回退
  - 实现：内嵌白板改走官方只读渲染（复用 1.1 组件）；核对相对路径解析 → 文档目录绝对路径与错误透传；补真实路径条件下的 e2e
  - e2e：`markdown-board-embed.spec.ts` 更新（显示白板、编辑入口、缺失回退）
  - 视觉锚点：design-system:§7.1 控件密度

## 3. 分屏缩放、中文化与汇验

- [ ] 1.8 `[change=excalidraw-editor-2/1.8]` 分屏捏合缩放隔离（excalidraw 左右窗格互不联动）
  - 用户可见结果：左右窗格各开白板，在任一格触控板捏合只缩放该格；另一格不变；滚轮行为不变
  - 实现：`ViewerZoom.tsx` `gesturestart`/`gesturechange` 收窄到本查看器容器（不再挂 `document`），`preview-scale` 仅当前活动/焦点查看器消费；回归 pptx 等共用查看器
  - e2e：`excalidraw-pane-zoom.spec.ts`（双窗格捏合隔离 + 滚轮不变 + 其他查看器缩放回归）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.9 `[change=excalidraw-editor-2/1.9]` 引擎界面中文 + 多语言预留（默认 `zh-CN`）
  - 用户可见结果：进入编辑态后官方引擎工具提示 / 菜单 / Library 等 UI 为中文；语言后续可切换（当前默认中文）
  - 实现：`ExcalidrawEditor` / 只读视图传 `langCode`（由 `preferredExcalidrawLang()` 读取语言设置，缺省 `zh-CN`）；确保 zh-CN locale 本地 chunk 加载零远程
  - e2e：`excalidraw-locale.spec.ts`（引擎中文文案出现、无远程 locale 请求）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 2.1 `[change=excalidraw-editor-2/2.1]` 全量汇验 + 真机清单 + QG-6 集成 checkpoint
  - 用户可见结果：9 个修正全部用户路径端到端通过；真机清单落档标注「需真机确认」项
  - 实现：全量 e2e / vitest / cargo 回归；QG-6 集成 checkpoint（构建后逐场景浏览器打开记录用户可见行为）；真机清单文档
  - e2e：全部 excalidraw / drawio / markdown embed spec 全绿
  - 视觉锚点：design-system:§7.1 控件密度
