## Why

用户 2026-12-07 反馈「MD 嵌入的视频还未更换成 artplayer 引擎」，并确认视频来源为**本地 MP4**。逐处对照代码后，预览态内嵌视频、独立视频页签、悬浮小窗的独立视频文件均已走 ArtPlayer（`VideoPlayer.tsx`，#1863 起）；真正未迁移的是**编辑态**：MD 视频块在编辑模式渲染原生 `<video controls>`（`image.ts:1362-1387` 的 `MediaWidget.toDOM`），容器内嵌（标注 / 表格 / 分栏）渲染原生 `<video>`（`block-dom.ts:351-370` 的 `renderMediaElement`）。同一份文档在预览态是 ArtPlayer、在编辑态是原生播放器，控制条 / 快捷键 / 续播 / 点击模型都不一致——这正是用户看到的「没换引擎」。

## What Changes

- **编辑态视频块**：`![alt](x.mp4)` 在编辑模式 SHALL 挂 ArtPlayer（`VideoPlayer` 的 `embedded` 分支），SHALL NOT 再渲染原生 `<video>`。复用既有常驻播放器宿主（`MediaPlayerHost` + `mediaPlayerState`）的按格注册机制，与预览态内嵌视频同一实例口径。
- **容器内嵌视频**：标注 / 表格单元格 / 分栏内的媒体行 SHALL 与顶层视频块同引擎（同一 `renderMediaElement` 收口），SHALL NOT 保留原生 `<video>` 分支。
- **悬浮预览窗内嵌 MD 视频**：`FloatingPreview` 的 markdown 分支当前从不 hydrate `.preview-media-slot`（`FloatingPreview.tsx:662-675`），占位 div 永久停留。SHALL 复用 `hydratePreviewMediaSlots` 把内嵌视频挂上播放器。
- **编辑态播放器宿主**：编辑模式的 CM6 装饰 widget 内 SHALL 有等价的注册容器（`data-media-slot` + 按格 paneId），由 `MediaPlayerHost` 的 embedded 分支定位并覆盖；正在播放的视频在装饰重建 / 键入 / 切模式时 SHALL NOT 重启或中断。
- **规格收口**：`editing` 域补「编辑态媒体引擎」条款；`reading` 域「嵌入视频显示与播放」补编辑态与容器上下文；`file-management` C-6 的 embedded 统一条款扩到编辑态；`reading` A-13 补悬浮窗内嵌 MD 视频 hydrate。
- **BREAKING**（内部契约）：编辑态媒体 widget 的 DOM 由原生 `<video>` 改为注册容器 + 覆盖层播放器；`.cm-media-widget video` 的 CSS 与既有 e2e 断言需同步（不新增 `cm-*` 类名，复用 `data-media-slot` / `data-media-kind`）。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：E-8 编辑态与预览态同貌（补「编辑态媒体引擎与预览态一致」：视频块 / 容器内嵌视频在编辑态走 ArtPlayer，非原生 `<video>`）；新增「编辑态媒体播放」条款（widget 生命周期、装饰重建不重启、按格独立、首帧 poster）。
- `reading`：「嵌入视频显示与播放」补编辑态与容器上下文（同一引擎、首帧 poster、控件可见）；A-13 悬浮预览的媒体渲染补「内嵌 MD 视频占位 SHALL hydrate 为播放器」。
- `file-management`：C-6 视频预览播放器的「embedded 统一」条款扩到编辑态（MD 内嵌视频在编辑态也 SHALL 挂 `VideoPlayer` embedded 分支）；并写明**在线 URL 约束**（见 Out of Scope）。

## Impact

- 前端：`src/editors/decorations/image.ts`（`MediaWidget.toDOM` / `updateDOM` / `eq`）、`src/editors/decorations/block-dom.ts`（`renderMediaElement`）、`src/editors/decorations/index.ts`（装饰装配处注册容器）、`src/components/Content/MediaPlayerHost.tsx`（embedded 分支的槽位定位已就绪，可能需补编辑态槽位选择器）、`src/components/Content/ContentArea.tsx`（编辑态装饰选项）、`src/components/Preview/FloatingPreview.tsx`（markdown 分支 hydrate）、`src/renderers/markdown.ts`（内嵌视频占位，已就绪）、`src/styles/editor.css`（`.cm-media-widget` 容器样式，不新增类名）。
- 测试：`src/__tests__/editor/decorations-blocks.test.ts`（媒体装饰）、`src/__tests__/videoPlayerEmbedded.test.tsx`、`src/__tests__/components/Preview/FloatingPreview.test.tsx`；e2e 新增编辑态 / 容器 / 悬浮窗内嵌视频播放用例。
- 无新增外部依赖（ArtPlayer 5.4.0 已在 `package.json`）；无后端改动；无数据库迁移；无数据面改动（不触及配置字段 / 主题 / 图标 / 菜单 / 轮盘）。

## Out of Scope

- **在线视频链接（bilibili / youtube / 任意 http(s) 视频 URL）**：受防盗链与 referer 约束，无法走 `media://`，继续走既有 iframe / 远程媒体渲染链路（`fileEmbed.ts:98-117` 的 `classifyFileEmbed`、`renderers/markdown.ts:205-210`）。用户已确认本轮视频来源为**本地 MP4**，在线链接不在本 change。规格中记为该约束条款。
- **性能非目标**：不追求编辑态大文档多视频块的内存优化（既有 `mediaPlayerState` 按格持有源，多实例并存已是现状）；本 change 只统一引擎，不改播放器的内存策略。
- **音频**：内嵌音频保持原生 `<audio>`（无 ArtPlayer 音频引擎需求），不在本 change。
- **独立视频页签 / 预览态内嵌视频 / 悬浮窗独立视频文件**：已是 ArtPlayer，不在本 change（仅补规格条款与回归守卫）。
