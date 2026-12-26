## Why

excalidraw-editor（1.1–3.1，已归档 `2026-12-24-excalidraw-editor`）与 excalidraw-editor-2（已归档 `2026-12-26-excalidraw-editor-2`）交付后，用户真机试用反馈 10 条 + 2 条补充（spec issue [#3247](https://github.com/jianxi-dev/clairis/issues/3247) 输入对账 12 条已确认：其他默认 + #8 应用内浏览器 + #11 小赖字体 / 本地字体 + #12 缩放控件与快捷键）：

- 编辑态背景纯白、官方工具条 / 素材库等按钮不随应用主题（亮 / 暗 / 暖）；
- 从预览进编辑时内容停在左上 / 旧缩放，未按内容适配居中；
- 暗色主题预览画布发灰反色（背景取 `--app-bg` 又被官方暗色 filter 二次反转）；
- 引擎 UI 仍有英文 tooltip（如「Show font picker」），zh-CN 语言包缺 ~79 键；
- 双击椭圆 / 菱形绑定文字被挤压换行、容器长大变形；
- Markdown 内嵌白板在行内代码里被误解析，无显式宽度时缩成窄条「无法读取白板」；
- 官方菜单「保存到...」打开空弹窗（无可用项）；素材库「浏览素材库」点击无响应；
- 首次进入编辑卡顿 / 未打开；保存按钮点击时宽度回弹；
- 字体选择器无法选择小赖字体（Xiaolai）与系统本地已安装字体（官方 0.18.1 把 Xiaolai 标 fallback 且不打包 if 选择器过滤）；
- 白板预览自研工具条缩放按钮无效且与官方左下角缩放条重复，⌘+ / ⌘- / ⌘0 对白板无反应。

## What Changes

- **编辑态主题跟随**：编辑态画布背景与只读预览共用同一主题 / 背景解析，跟随应用当前主题背景色（亮 / 暗 / 暖 `--app-bg`，不取 scene 自带 `viewBackgroundColor`）；暖色主题下官方工具条 / 岛屿按钮等 UI 覆盖为应用暖色 surface token（不再纯白），暗色保持官方暗色 UI。
- **进入编辑默认居中**：进入编辑时忽略文件自带 scroll / zoom，按内容适配并居中（fit-to-content + 居中）。
- **暗色预览背景修正**：暗色主题只读预览传预补偿背景色，使其经官方 `invert(93%) hue-rotate(180deg)` 后落在 `--app-bg`（`#131316`），不再发灰；亮 / 暖不回归。
- **引擎中文化补齐**：构建期补丁（`scripts/excalidraw-patches.mjs`）向 zh-CN locale chunk 注入全部缺失键（含 `showFonts` 等），并断言缺失键数 = 0；离线零远程，依赖仍 pin 0.18.1。
- **椭圆 / 菱形绑定文字不变形**：构建期补丁修正官方 bound-text reflow 公式（椭圆 / 菱形 max width / height），已放得下的文字不重排、容器不长大；矩形 / 多行 / 保存往返无回归。
- **内嵌白板识别与全宽**：CM6 decorations 跳过行内代码 span 中的图片 / 内嵌语法；无显式宽度的白板内嵌块默认全宽（不再 shrink-to-fit 窄条；PDF/HTML 等 iframe 内嵌保持原宽）。
- **官方菜单与素材库**：`canvasActions.export: false` 隐藏空「保存到...」菜单项（保留官方「导出图片」）；拦截素材库「浏览素材库」点击，校验 https + 官方素材库域名后经应用内浏览器页签（`newBrowserTab(url)`）打开。
- **首次进入编辑卡顿**：消除主题初始化双挂载、预加载编辑引擎 chunk、提供即时加载反馈与可读错误；G1 用真实文件复现确认根因（DQ-2）。
- **保存按钮宽度稳定**：`.excalidraw-editor-save` 设稳定 min-width（token 基准），保存 / 保存中盒宽不跳变。
- **字体与本地字体**：构建期补丁使 Xiaolai（小赖字体）成为字体选择器可选字族并正确渲染中文；字体选择器列出并可选系统本地已安装字体（离线，Rust 枚举 / FontFace 注册方案 G1 定）。
- **白板缩放控件与快捷键**：去除 excalidraw 查看器自研工具条缩放按钮（保留「编辑」入口），保留官方左下角缩放控件；⌘+ / ⌘- / ⌘0 经官方引擎 API 作用于白板缩放（预览与编辑态均生效），不落到全局字号。
- **规格修订**：`reading` spec 的 excalidraw 只读查看 / 编辑会话与保存 / 导出 / Markdown 内嵌白板 / 编辑器语言与主题 5 条 requirement 更新，新增「excalidraw 编辑菜单与素材库」「excalidraw 首次进入编辑」「excalidraw 字体与本地字体」「excalidraw 白板缩放」4 条。

## Capabilities

### Modified Capabilities

- `reading`：excalidraw 只读查看 / 编辑会话与保存 / 导出 / Markdown 内嵌白板 / 编辑器语言与主题。

### New Capabilities

- `reading`：excalidraw 编辑菜单与素材库；excalidraw 首次进入编辑；excalidraw 字体与本地字体；excalidraw 白板缩放。

## Impact

- **前端**：`ExcalidrawEditor.tsx`（编辑态背景 / 官方 UI 主题、进入编辑居中、`canvasActions.export: false`、素材库点击拦截→应用内浏览器页签、保存按钮、首开加载、字体选择器、缩放快捷键）、`ExcalidrawViewer.tsx`（暗色预览预补偿、首开主题初始化、去自研缩放条、⌘+/- 缩放官方白板）、`ExcalidrawReadonlyView.tsx` / `excalidrawInitialData.ts`（主题背景解析、暗色预补偿、fit/center、官方 API zoom 暴露）、`ViewerZoom.tsx`、`stores/index.ts`（`newBrowserTab`）、`editors/decorations/image.ts` + `editors/decorations/fileEmbed.ts` + `styles/editor.css`（行内代码跳过、无宽度内嵌全宽）、`styles/viewers.css`（保存按钮宽度 / 缩放）、`lib/excalidrawLocale.ts`（语言解析）、字体选择器 / 本地字体注册模块。
- **Rust**：系统本地字体枚举 / 读取字体文件命令（供 FontFace 注册；G1 定稿）。
- **构建期补丁**：`scripts/excalidraw-patches.mjs`（zh-CN 缺失键注入、椭圆 / 菱形 bound-text 公式修正、Xiaolai 字族可选 / 字体注册补丁、断言校验），由 `predev` / `prebuild` / `postinstall` 触发、`vite.config.ts` `assertPatched` 校验。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无（不触及数据面路径；`cw-data-surface.sh new` 期望 SKIP）。
- **兼容性**：普通 `.md`、其他查看器、Office 永不回写、CSP / 离线硬约束不变；`@excalidraw/excalidraw` 仍 pin 0.18.1。
