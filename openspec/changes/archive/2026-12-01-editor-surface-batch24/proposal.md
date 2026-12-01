## Why

batch24 收口用户 2026-11-30 实测反馈的 22 条优化/新需求（父规格票 #1835），覆盖图片查看、大纲、字体、搜索替换、页签文件、单视频播放六块。这一批的特征是**「已批准规格的增量 + 规格内缺陷清偿」**：独立图片页签与 Markdown 内嵌图片是两套查看实现、正文字体不可配、搜索浮窗四冲突（S-1/S-3/S-4/S-5）、页签菜单缺「复制文件」、视频沿用 2026-11-20 旧裁定导致独立页签无全屏。这些均有 spec 条款或实现事实支撑，不是新方向探索；11 条缺陷走缺陷线（#1836–#1845），D5 原文为空暂缓。

## What Changes

- **图片查看**：独立图片页签打开即进入图片查看态，复用 Markdown 内嵌图片双击的放大层（缩放/平移/旋转/下载/多图切换）；支持连续无级放大并可横向滚动；移除图下「滚轮/双指捏合缩放 · 双击复位」提示文案。
- **大纲**：正文滚动时大纲自动高亮当前视口顶部标题；大纲每项按标题级别使用设置中的标题字体（`--heading-h{n}-font`）。
- **字体**：设置新增正文字体选择（编辑/预览正文生效、持久化，未配置回落 `--type-font-sans`）；标题与正文字体候选列表每项用该字体自身字形显示名称。
- **搜索和替换**：浮窗拖到窗格右缘可停靠为右栏面板、拖离恢复；浮窗在前台时 ↑↓ 即可切换结果（无需焦点在输入框）；悬停预览默认关闭、设置可开启、仅结果行左半触发；空查询不显示结果区，有查询可双击标题栏收起为「输入 + 命中分布条」，点分布条刻度或重新输入展开。
- **页签文件**：右键菜单新增「复制文件」（把文件本身写入系统剪贴板，复用信息窗现有 `copy_file_to_clipboard`，仅 macOS 渲染）；「移动到…」改用截图所示右折箭头；信息窗复制图标默认更淡、悬停高亮、图形更明确。
- **单视频播放**：画面图标改为截图所示「显示器 + 播放三角」；播放列表头部增加「+ 添加当前视频 / − 移除选中项」；独立视频页签恢复全屏按钮；左半亮度手势增加左上角指示；画面面板在亮度下增加对比度滑条；单击显示/隐藏控制条、右键播放/暂停、双击全屏，移除右键菜单；新增随机播放；悬浮小窗显示当前视频并在当前播放位置续播；悬浮窗与 MD 内嵌视频统一到 `VideoPlayer`（ArtPlayer）的 embedded 能力；画中画支持拖动进度（自绘置顶迷你窗）。
- **BREAKING（规格裁决）**：
  - **F3 supersede**：恢复独立视频页签的全屏按钮，supersede 2026-11-20「独立播放移除全屏/宽度，仅 MD 嵌入」旧裁定；`file-management` C-6 的「独立视频页签 SHALL NOT 显示全屏」条款被本 change 的 MODIFIED 取代，batch20 C-6 delta 的对应行同步标 superseded。
  - **E1 更正**：由「拷贝副本（同目录复制并打开）」更正为「复制文件到系统剪贴板」，复用现有 `copy_file_to_clipboard`；不改文件系统、不新增落盘命令。
  - **E4 范围收窄**：只做「默认更淡 + hover 高亮 + 换图标」；标题与路径保持现行左对齐，不改阅读方向。
  - **F11 范围**：画中画改为自绘置顶迷你窗以支持拖动进度；若工作量超出本 change，则拆为独立 change，并在本 change 先交付原生 PiP 的说明与降级提示。
- **batch20 冻结**：`editor-surface-batch20`（0/29）冻结不删不改；重叠 task `2.1/2.6/2.9/3.4/5.4/6.1` 在本 change 的 design 标 superseded。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `search-replace-float`：S-1 浮窗形态与默认位置（新增右栏停靠态，浮窗仍为默认）；S-3 结果列表与行尾快捷键（空查询隐藏结果区 + 标题栏收起态）；S-4 替换与 diff 预览（悬停预览改为默认关 + 设置开 + 左半触发）；S-5 局部快捷键优先级（scope 放宽到「浮窗在前台」）。
- `configuration`：标题字体逐级配置（修订「SHALL NOT 改变正文与代码字体」禁止条款，新增 `body_font` 正文字体）；新增正文字体配置与候选名自身字形条款。
- `file-management`：C-6 视频预览播放器（独立页签恢复全屏、播放列表增删与随机、亮度指示、对比度、点击模型、embedded 统一、自绘置顶迷你窗）；C-16 页签右键菜单与文件移动（新增「复制文件」到剪贴板）。
- `navigation`：页签条与格头（右键菜单 12→13 项含「复制文件」；「移动到…」右折箭头；信息窗复制图标弱化色档 + hover）。
- `editing`：E-10 编辑器大纲浮层（新增「当前可见标题随正文滚动高亮」与「大纲项按级别继承标题字体」条款）。
- `reading`：预览态图片双击查看（独立图片页签复用同一放大层 + 无级缩放 + 横向滚动 + 移除提示文案）。

## Impact

- 前端：`src/components/Content/{PreviewView,OutlineMenu,SearchReplacePanel,VideoPlayer,MediaPlayerHost}.tsx`、`src/components/{TabBar,TabInfoPopover,SettingsView,HeadingFontField}.tsx`、`src/components/Preview/FloatingPreview.tsx`、`src/editors/decorations/imageToolbar.ts`、`src/hooks/useConfig.ts`、`src/lib/dataSurfaces/loader.ts`、`src/lib/clipboard.ts`、`src/styles/{editor,reader}.css`。
- 配置/后端：`src-tauri/src/config.rs`（`body_font`、`search_hover_preview`、`validate_config`）、`src-tauri/src/resources/menus.default.json`（`tab-copy-file`）、`src-tauri/src/resources/icons.default.json`（`moveTo`、画面、复制图标）、`src/ui/icons.ts`（两套图标源同步）、`src-tauri/src/commands/file.rs`（复用 `copy_file_to_clipboard`）。
- 测试：e2e 若干（图片查看、大纲、字体、搜索浮窗、页签菜单、信息窗、视频控制），既有 `tab-context-menu.spec.ts` 的 12 项硬断言同步修订为 13 项。
- 数据面：命中配置（`body_font` / `search_hover_preview`）、图标（`moveTo` / 画面 / 复制）、菜单（`tab-copy-file`）、设置（正文字体入口）四类信号，design.md 含「## 数据面」六栏表。
- 无新增外部依赖；无数据库迁移。
