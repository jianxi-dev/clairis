## Why

excalidraw-editor（1.1–3.1，已归档 `2026-12-24-excalidraw-editor`）交付后用户真机试用反馈 9 条 + 4 条补充（spec issue [#3217](https://github.com/jianxi-dev/clairis/issues/3217) 输入对账 12 条已确认，2026-12-25）：

- 自定义静态 SVG 只读渲染对真实手绘文件（`思考致富` 871 条带 `pressures` 的 freedraw）降级为均匀描边并报「871 项不支持元素」，预览糊、编辑才正常；
- Obsidian Excalidraw 常保存为裸 `.md`（`excalidraw-plugin: parsed` + `## Drawing` 块），被当 Markdown 打开乱码，改名 `.excalidraw.md` 才识别；
- 预览受正文阅读栏宽度限制、背景没随主题（且取 scene `viewBackgroundColor`）；draw.io 预览同样受限；
- ⌘S 保存后自动退出编辑态；工具栏「导出 SVG / PNG」按钮重复（官方菜单已有导出）；
- Markdown 内嵌白板在真实桌面环境显示「无法读取白板」；左右分屏捏合缩放联动；excalidraw 内 Ctrl+Z 不生效、macOS md 撤销/重做缺 Cmd 变体；引擎 UI 为英文（后续要多语言，默认中文）。

## What Changes

- **官方只读渲染**：excalidraw 页签预览与 Markdown 内嵌白板统一改为挂载官方 `@excalidraw/excalidraw` 只读视图（`viewModeEnabled`），撤下静态自定义渲染器与「不支持元素」告警；背景跟随本应用当前主题色（亮/暗/暖主题的 `--app-bg` 背景，不取 scene 底色）；excalidraw 预览全幅画布（无阅读栏宽度限制），draw.io 预览同步全幅。
- **`.md` 白板内容识别**：打开 `.md` 时嗅探 frontmatter `excalidraw-plugin:` + `## Drawing` 块，命中按 excalidraw md 容器打开（文件名不变，不按 Markdown 渲染）；打开对话框 / 拖入 / 文件树同口径；普通 `.md` 不受影响。
- **编辑交互修正**：保存成功后留在编辑态（dirty 清零、可继续编辑）；删除工具栏「导出 SVG / 导出 PNG」按钮（官方引擎菜单导出保留）；撤销/重做快捷键在 excalidraw 编辑态内（Ctrl/Cmd+Z、Shift+Z）与 macOS 下 md 编辑器 Cmd 变体均生效。
- **内嵌白板修复**：Markdown `![alt](x.excalidraw)` 不再显示「无法读取白板」，正常显示只读白板 + 「编辑白板」；缺失/损坏保持可读回退。
- **分屏缩放隔离**：左右窗格各自开白板时触控板捏合缩放互不串扰（`ViewerZoom` 手势作用域收窄到窗格），滚轮行为不变。
- **中文化与多语言预留**：引擎 `langCode` 由语言设置读取，默认 `zh-CN`（离线本地语言包，零远程）；多语言接入无需改调用。
- **规格修订**：`reading` spec 的 excalidraw 预览/编辑会话/容器兼容/导出/内嵌白板/drawio 只读查看 requirement 更新 + 新增编辑器语言与主题、分屏缩放隔离、`.md` 白板识别相关 scenario。
- **暂缓**：预览/编辑文字错位（#5，用户自述保存后可能自动修正、不可复现；预览切官方渲染后同源，若再现转 bug 票）。

## Capabilities

### Modified Capabilities

- `reading`：excalidraw 只读查看 / 只读 view 模式 / 编辑会话与保存 / 多格式容器兼容 / 导出 / Markdown 内嵌白板 / drawio 只读查看；新增 excalidraw 编辑器语言与主题、excalidraw 分屏缩放隔离两条 requirement。

### New Capabilities

（无）

## Impact

- **前端**：`ExcalidrawViewer.tsx`（官方只读渲染/主题/全幅）、`excalidrawStaticSvg.ts`（退役）、`fileEmbed.ts` + `PreviewView.tsx` + `markdown.ts`（内嵌官方只读与修复）、`ExcalidrawEditor.tsx`（保存留编辑态、删导出按钮）、`ViewerZoom.tsx`（捏合隔离）、`App.tsx`（撤销快捷键不劫持）、`fileType.ts` / `stores/index.ts`（`.md` 白板识别）、`DrawioViewer.tsx` + 样式（全幅）。
- **Rust**：`excalidraw_viewer.rs` / `index/extract.rs` / `commands/file.rs`（`.md` 白板内容识别：`ensure_excalidraw_container`、`detect_excalidraw`、`detect_kind` 接受嗅探通过的 `.md`）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无（不触及数据面路径；`cw-data-surface.sh new` 期望 SKIP）。
- **兼容性**：普通 `.md`、其他查看器、Office 永不回写、CSP / 离线硬约束不变；`@excalidraw/excalidraw` 仍 pin 0.18.1。
