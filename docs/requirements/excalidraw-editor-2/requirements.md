# requirements.md — excalidraw-editor-2

> 需求定义面见 spec issue [#3217](https://github.com/jianxi-dev/clairis/issues/3217)（`## 输入对账（12 条）` 已确认：全按默认，#3 选官方只读渲染，#5 暂缓，#1 多语言预留默认中文，#4 含 draw.io 全幅，#5 背景亮/暗主题，#10 捏合联动滚动不联动，#11 含 macOS Cmd；2026-12-25 用户「其他默认」+ 补充）。前置 change：excalidraw-editor（已归档 2026-12-24-excalidraw-editor）。

## What（做什么）

对已交付的 excalidraw 编辑能力做一批体验修正（9 条用户反馈 + 4 条补充）：

1. **官方只读预览**：excalidraw 页签预览与 Markdown 内嵌白板统一挂载官方引擎只读视图（`viewModeEnabled`），撤下自定义静态 SVG 渲染器与「N 项不支持元素」告警；压感手绘（freedraw pressures）等全部元素保真显示。
2. **主题背景 + 全幅画布**：白板背景跟随本应用当前主题的背景色（亮/暗/暖等主题 token，不取文件 scene 的 `viewBackgroundColor`）；excalidraw 预览全幅（无阅读栏宽度限制）；draw.io 预览同样全幅。
3. **`.md` 白板识别**：扩展名 `.md` 但内容为 Obsidian Excalidraw（frontmatter `excalidraw-plugin:` + `## Drawing` 块）时按白板页签打开（文件名不变）；打开对话框 / 拖入 / 文件树同口径；普通 `.md` 不受影响。
4. **保存与快捷键**：⌘S 保存成功后留在编辑态（dirty 清零、可继续编辑）；excalidraw 编辑态内 Ctrl/Cmd+Z 撤销、Shift+Z 重做生效；macOS 下 md 等编辑器的 Cmd 撤销/重做生效。
5. **导出按钮移除**：删除编辑态工具栏「导出 SVG」「导出 PNG」按钮（官方引擎菜单导出保留）。
6. **内嵌白板修复**：Markdown 内嵌 `![alt](x.excalidraw)` 不再显示「无法读取白板」，正常只读白板 + 「编辑白板」入口；缺失 / 损坏仍可读回退。
7. **分屏缩放隔离**：左右窗格各开白板时触控板捏合缩放互不影响（滚轮行为不变）。
8. **中文化与多语言预留**：官方引擎 `langCode` 由语言设置读取，默认 `zh-CN`（离线本地语言包），后续多语言接入无需改调用。

## Why（为什么）

excalidraw-editor 第一轮交付后用户真机试用反馈：静态预览对压感手绘 871 条 freedraw 全部降级（显示「871 项不支持元素」、笔迹糊），Obsidian 裸 `.md` 白板被当 Markdown 打开乱码，预览受正文列宽限制，保存自动退出编辑态，内嵌白板显示「无法读取白板」，分屏捏合缩放串扰，Ctrl+Z 在画布内不生效，引擎 UI 英文。

## Scope（范围）

- **前端**：`ExcalidrawViewer.tsx`（预览改官方只读渲染、主题背景、全幅）、`excalidrawStaticSvg.ts`（退役或仅内嵌）、`fileEmbed.ts`/`PreviewView.tsx`/`markdown.ts`（内嵌改官方只读、全幅）、`ExcalidrawEditor.tsx`（保存留编辑态、删导出按钮）、`ViewerZoom.tsx`（捏合作用域隔离）、`App.tsx`（全局 ⌘Z 不劫持 excalidraw 编辑态；快捷键）、`src/lib/fileType.ts`/`stores/index.ts`（`.md` 白板内容识别）、`DrawioViewer.tsx` + 样式（全幅）。
- **Rust**：`excalidraw_viewer.rs` / `index/extract.rs`（`.md` 白板内容识别 `ensure_excalidraw_container` 接受嗅探通过 `.md`；`detect_excalidraw` 同口径）。
- **规格**：`reading` spec delta（预览官方渲染、主题/全幅、保存留编辑态、`.md` 白板识别、缩放隔离、快捷键、语言）。
- **测试**：e2e 扩展 + 新增；vitest / cargo 回归。
- **不做**：文字错位专项（#5 暂缓，用户自述自愈）；新的导出另存；多语言系统本身；CSP / 依赖 pin 改动。

## Non-goals

- 不改 Office 永不回写边界；不改 CSP；不升级 `@excalidraw/excalidraw@0.18.1`。
- 不做多语言 UI 框架（只预留读取语言设置的入口，默认中文）。
- 不做 #5 的文字错位修复（不可复现；预览/编辑同源后若再现再开票）。
