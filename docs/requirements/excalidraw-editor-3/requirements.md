# requirements.md — excalidraw-editor-3

> 需求定义面见 spec issue [#3247](https://github.com/jianxi-dev/clairis/issues/3247)（`## 输入对账（12 条）` 已确认：其他默认 + #8 应用内浏览器 + #11/#12 补充）。前置 change：excalidraw-editor（归档 `2026-12-24-excalidraw-editor`）、excalidraw-editor-2（归档 `2026-12-26-excalidraw-editor-2`）。基线 `origin/main` `ec1fc90f`。

## What（做什么）

对 excalidraw 编辑能力做第二批体验修正（10 条用户反馈 + 2 条补充，spec issue #3247 输入对账 12 条）：

1. **编辑态主题跟随**：编辑态画布背景跟随应用当前主题背景色（亮/暗/暖 `--app-bg`，不取 scene 自带 `viewBackgroundColor`）；暖色主题下官方工具条 / 岛屿按钮等 UI 跟随应用暖色 surface token（不再纯白）；暗色主题官方暗色 UI 保持。
2. **进入编辑默认居中**：从预览进入编辑时忽略文件自带的 scroll / zoom，按内容适配并居中（fit-to-content + 居中），不停在左上 / 旧缩放。
3. **暗色预览背景正确**：暗色主题只读预览背景 = 应用 `--app-bg`（`#131316`），不再发灰反色；元素颜色经官方暗色反转正常显示；亮 / 暖预览不回归。
4. **引擎中文化补齐**：zh-CN 语言包补齐全部缺失键（含字体选择器 tooltip「显示字体选择器」等），构建期补丁注入并校验，离线零远程。
5. **椭圆 / 菱形绑定文字不变形**：双击椭圆 / 菱形进入文字编辑时，已放得下的文字不被重排换行、容器不长大（构建期补丁修正官方 bound-text 公式）。
6. **内嵌白板识别与全宽**：行内代码中的图片 / 内嵌语法不再解析为内嵌块；无显式宽度的白板内嵌块默认全宽（不再缩成窄条「无法读取白板」；其他内嵌宽度不变）。
7. **官方菜单与素材库**：隐藏官方菜单「保存到...」空弹窗（保留「导出图片」）；素材库「浏览素材库」用**应用内浏览器页签**打开官方素材库链接。
8. **首次进入编辑卡顿**：消除首开卡顿 / 挂起（含真实文件复现确认根因），提供加载反馈与可读错误。
9. **保存按钮宽度稳定**：保存 / 保存中状态按钮盒宽不跳变（不向左拉长回弹）。
10. **字体与本地字体**：字体选择器可选「小赖字体（Xiaolai）」并支持选择系统本地已安装字体；离线可用。
11. **白板缩放控件与快捷键**：白板预览去掉应用自研工具条的重复缩放按钮（− % +），保留「编辑」入口；⌘+ / ⌘- / ⌘0 对白板缩放生效（预览与编辑态）。

## Why（为什么）

excalidraw-editor-2 交付后用户真机试用反馈：编辑态背景纯白、官方工具条 / 素材库按钮不随应用主题；从预览进编辑内容停在左上 / 旧缩放；暗色主题预览画布发灰反色；引擎 UI 仍有英文 tooltip（如「Show font picker」）；双击椭圆 / 菱形文字被挤压换行、容器长大变形；Markdown 内嵌白板在行内代码里被误解析、无宽度时缩成窄条显示「无法读取白板」；官方菜单「保存到...」打开空弹窗（无可用项）；素材库「浏览素材库」点击无响应；首次进入编辑卡顿 / 未打开；保存按钮点击时宽度回弹；字体选择器无法选择小赖字体 / 本地字体；自研缩放按钮无效且与官方白板左下角缩放条重复，⌘+/- 对白板无反应。

## Scope（范围）

- **前端**：`ExcalidrawEditor.tsx`（编辑态背景 / 官方 UI 主题、进入编辑居中、菜单、素材库点击→应用内浏览器页签、保存按钮宽度、首开加载、字体选择器、白板缩放快捷键）、`ExcalidrawViewer.tsx`（暗色预览预补偿、首开主题初始化、去自研缩放条、⌘+/- 缩放官方白板）、`ExcalidrawReadonlyView.tsx` / `excalidrawInitialData.ts`（主题背景解析、暗色预补偿、fit/center、官方 API 暴露 zoom）、`ViewerZoom.tsx`、`stores/index.ts`（`newBrowserTab(url)`）、`editors/decorations/image.ts` + `editors/decorations/fileEmbed.ts` + `styles/editor.css`（行内代码不解析内嵌、无宽度内嵌全宽）、`styles/viewers.css`（保存按钮宽度 / 字体选择器 / 缩放）、`lib/excalidrawLocale.ts`（语言解析）、字体选择器与本地字体注册模块。
- **Rust**：本地字体枚举命令（系统已安装字体列表）+ 读取字体文件（供 FontFace 注册），若 G1 确认需要写命令；复用既有 `open_file_external` 仅当需要。
- **构建期补丁**：`scripts/excalidraw-patches.mjs`（zh-CN 缺失键注入、椭圆 / 菱形 bound-text 公式修正、Xiaolai 字族可选 / 字体注册相关补丁、校验断言），由 `predev` / `prebuild` / `postinstall` 触发，`vite.config.ts` 的 `assertPatched` 校验。
- **规格**：`reading` spec delta（只读查看 / 编辑会话与保存 / 导出 / Markdown 内嵌白板 / 编辑器语言与主题 5 条 MODIFIED + 编辑菜单与素材库 / 首次进入编辑 / 字体与本地字体 / 白板缩放 4 条 ADDED）。
- **测试**：e2e 扩展 + 新增；vitest 回归。
- **不做**：多语言系统本体（只补齐 zh-CN 缺失键）；新的导出功能；CSP / 依赖 pin 改动；#9 根因未确认前的猜测性重写（先复现）；不做应用内素材库页面本体（用应用内浏览器页签打开现有官方素材库网页）。

## Non-goals

- 不改 Office 永不回写边界；不改 CSP；不升级 `@excalidraw/excalidraw@0.18.1`。
- 不做多语言 UI 框架（只把 zh-CN 语言包补全，语言设置读取入口沿用 excalidraw-editor-2）。
- 不做官方引擎上游行为的其他改动（椭圆 / 菱形公式为上游同款行为，本 change 只在构建期补丁修正）。
- 不新增可配置字段 / 配置文件（无数据面路径改动）。
