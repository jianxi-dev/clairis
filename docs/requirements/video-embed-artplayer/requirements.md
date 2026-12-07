# video-embed-artplayer 需求四要素

- spec issue: https://github.com/jianxi-dev/clairis/issues/2253
- 输入源：用户 2026-12-07 反馈（原文：「MD嵌入的视频还未更换成artplayer引擎，这个功能需要改动，我反馈的是名字打错了」；第二轮确认视频来源「本地MP4」）
- 输入对账：已按七列对账，见 spec issue #2253 的 `## 输入对账` 评论（全按默认，无待确认项）。

## What（做什么）

把编辑态未迁移的 MD 内嵌视频统一到 ArtPlayer：

- **编辑态视频块**：`![alt](x.mp4)` 在编辑模式改为「占位 + 覆盖层」——widget 输出带 `data-media-slot`（所属格 paneId）与 `data-media-src`（`media://`）的占位容器，由既有常驻播放器宿主（`MediaPlayerHost` 的 embedded 分支）覆盖挂 `VideoPlayer`（ArtPlayer），不再渲染原生 `<video>`。
- **容器内嵌**：标注 / 表格单元格 / 分栏内的媒体行改为同形占位，由同一注册层扫描注册。
- **悬浮预览窗**：markdown 分支补 hydrate（复用 `hydratePreviewMediaSlots` / `wireVideoFirstFrames`），占位不再永久停留。
- **播放连续性**：装饰等价判定不含源码偏移，偏移漂移走 `updateDOM` 刷 dataset，占位 DOM 不重建 → 覆盖层不重挂 → 键入 / 装饰重建 / 模式切换不重启播放。
- **规格收口**：editing E-8 补媒体引擎同貌 + 新增「编辑态媒体播放」条款；reading「嵌入视频显示与播放」补编辑态与容器上下文、A-13 补悬浮窗 hydrate；file-management C-6 的 embedded 统一扩到编辑态并写明在线 URL 约束。

## Why（为什么）

同一份文档在预览态是 ArtPlayer、在编辑态是原生播放器，控制条 / 快捷键 / 续播 / 点击模型都不一致。用户看到的「没换引擎」即此缺口。既有机制（`mediaPlayerState` 按格持有 + `MediaPlayerHost` 覆盖层）已在预览态内嵌视频上验证可用，编辑态只需让 widget 输出同款占位即可复用，无需新造框架。

## Scope（范围）

- `src/editors/decorations/image.ts`：`MediaWidget.toDOM` / `updateDOM` / `eq`（video 分支改占位）。
- `src/editors/decorations/block-dom.ts`：`renderMediaElement`（video 分支改占位）。
- `src/editors/decorations/index.ts` / `src/components/Content/ContentArea.tsx`：装饰装配处的注册层（`mediaPlayer.show` / `minimize`）。
- `src/components/Content/MediaPlayerHost.tsx` / `src/components/Content/mediaPlayerState.ts`：embedded 槽位定位与按格源管理（可能需补编辑态槽位选择器 / 同格多块 key）。
- `src/components/Preview/FloatingPreview.tsx`：markdown 分支 hydrate。
- `src/renderers/markdown.ts`：内嵌视频占位（已就绪，可能只需导出 hydrate 函数）。
- `src/styles/editor.css`：`.cm-media-widget` 容器样式（不新增 `cm-*` 类名）。
- 规格 delta：`openspec/changes/video-embed-artplayer/specs/{editing,reading,file-management}/spec.md`。
- 测试：vitest 媒体装饰 / 内嵌播放器 / 悬浮窗；e2e 编辑态 / 容器 / 悬浮窗内嵌视频。

## Non-goals（不做什么）

- 在线视频链接（bilibili / youtube / 任意 http(s) 视频 URL）改 ArtPlayer——受防盗链与 referer 约束，保持既有远程媒体 / iframe 链路，规格记约束。
- 性能非目标：不改播放器内存策略，不做编辑态多视频块的内存优化。
- 音频改 ArtPlayer（保持原生 `<audio>`）。
- 独立视频页签 / 预览态内嵌视频 / 悬浮窗独立视频文件的行为改动（已是 ArtPlayer，仅补规格与回归守卫）。
