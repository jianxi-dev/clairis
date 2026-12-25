# 需求输入包 — excalidraw-editor-2

## 来源可追溯

- **规格票**：GitHub issue [#3217](https://github.com/jianxi-dev/clairis/issues/3217)；`## 输入对账（12 条）` 评论已确认（2026-12-25 用户「其他默认」+ 补充：白板背景跟随应用主题色（亮/暗/暖）、多语言默认中文、draw.io 也全幅、macOS md 等恢复快捷键 Cmd 也要好使、捏合缩放联动（滚轮不联动）、#5 文字错位可能保存后自动修正）。
- **前置 change**：excalidraw-editor（归档 `openspec/changes/archive/2026-12-24-excalidraw-editor/`，spec issue #3161 已关）。
- **一手证据（用户截图，已直读）**：
  - `/Users/mason/Desktop/手绘内容的文件预览态显示糊.png`：预览工具栏显示「871 项不支持元素」，871 条 freedraw 笔迹淡而糊。
  - `/Users/mason/Desktop/左右两个excalidraw文件缩放影响.png`：左右窗格两个 excalidraw 编辑态同显 13%。
  - 用户补充截图（内嵌白板）：标题「四、内嵌白板（Markdown）」下内嵌块显示「无法读取白板」。
- **一手样本**：`/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/思考致富.excalidraw.md`（实际 871 条 freedraw，全部带 `pressures`；用户原名 `思考致富.md`，改名后才被识别）——解压核验：`elements: 871 { freedraw: 871 }`。
- **实现观察**：`src/components/Content/ViewerZoom.tsx:75` `window.addEventListener("preview-scale")` 与 `:106` `document.addEventListener("gesturestart/gesturechange", …, true)` 为窗格无关作用域；`src/components/Content/ExcalidrawViewer.tsx:423` `onSaved={stopEditing}`；`src/App.tsx:1092` 全局 Ctrl/Cmd+Z 处理器；`src/editors/keybindings.ts:25-27` 仅补 Ctrl 变体；`src-tauri/src/excalidraw_viewer.rs` `ensure_excalidraw_container` 只认 `.excalidraw` / `.excalidraw.md`。
- **基线**：`origin/main` `34c542b0`。

## 空白显式化

- 无阻断性 `open-question`（12 条全部有默认处置并确认）。
- **明确不做**：文字错位（#5，不可复现，暂缓）；新导出功能；多语言 UI 本体。
- **不阻断的空白**：
  - 内嵌「无法读取白板」真实根因待 G1 复现（候选：静态渲染在真实场景抛错被 catch 兜底 / 路径解析）；已列入验收红→绿证据要求。
  - 捏合手势隔离的具体交互（指针所在窗格 vs 焦点窗格）以「左格捏合只动左格」为验收。
  - 语言设置的读取字段名待实现时从现有配置结构确认（无则默认 `zh-CN`）。
  - 真机 WKWebView 捏合、官方只读渲染首开性能、中文 IME 需真机确认。
