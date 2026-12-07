# 任务 — video-embed-artplayer

> 切片原则：每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=video-embed-artplayer/<任务号>]`；1 任务 = 1 票。
> 同文件冲突提示：1.1 与 1.2 同改 `image.ts`（`MediaWidget` 与 `createImageDecorations` 装配）与 `block-dom.ts`（`renderMediaElement`），G0-POST 拆票时串行（1.2 Blocked by 1.1）；1.1 与 1.3 同改 `MediaPlayerHost.tsx` / `mediaPlayerState.ts` 的注册路径，1.3 Blocked by 1.1。
> 集成 checkpoint（QG-6，票数 <6）：不强制；实现阶段每完成 2 票跑一次四件套并浏览器打开一次。

## 1. 编辑态视频块

- [ ] 1.1 A1 编辑态视频块挂 ArtPlayer（占位 + 覆盖层）
  - 编辑模式的 `![alt](x.mp4)` 视频块 SHALL 显示 ArtPlayer 控制条（与预览态同一控件），SHALL NOT 出现原生 `<video>` 控件
  - `MediaWidget.toDOM`（`image.ts`）的 video 分支改为输出占位容器（`data-media-kind="video"` / `data-media-src` / `data-media-slot` / `data-media-from`），不再造 `<video>`；装饰装配处（`decorations/index.ts` 的 `createImageDecorations` 调用点或 `ContentArea` 装饰选项）对每个视频占位注册 `mediaPlayer.show({filePath, url, fileKind:"video", paneId, embedded:true})`，卸载 `minimize(paneId)`
  - 装饰等价判定 SHALL 把源码偏移（`_from`）纳入比较（CM6 两段式复用：`eq` 为真不调 `updateDOM`）；偏移漂移命中 `updateDOM` 刷 dataset，占位 DOM SHALL NOT 被销毁重建
  - 正在播放的视频在键入、装饰重建、模式切换后 SHALL NOT 重启或中断（位置不重置）
  - 非 Tauri 环境 SHALL 显示占位 poster（`[data-media-poster]` 节点数 = 1），SHALL NOT 崩溃或白屏
  - 同格多个视频块 SHALL 各持一个播放器（按 `paneId@from` 区分），互不覆盖
  - e2e：编辑态视频块出现 ArtPlayer 控制条节点；键入后播放位置严格等于键入前；切预览再切回后位置不变；原生 `<video>` 节点数 = 0
  - **数据面**: 规格,消费,回滚
  - **视觉锚点**: design-system:§2（画面按钮图标）；ledger:无

- [ ] 1.2 A2 容器内嵌视频同引擎（Blocked by 1.1）
  - 标注 / 表格单元格 / 分栏内的 MD 视频 SHALL 与顶层视频块共用同一播放器与控制条，SHALL NOT 退化为原生 `<video>`
  - `block-dom.ts` 的 `renderMediaElement` video 分支改为输出与 1.1 同形的占位（`data-media-kind="video"` / `data-media-src` / `data-media-slot`），由 1.1 的注册层统一扫描注册；paneId 从占位所在 `[data-pane-id]` 祖先取
  - 容器内嵌视频播放连续性同 1.1（重建不重启）
  - e2e：标注 / 表格单元格 / 分栏内视频块出现 ArtPlayer 控制条节点；原生 `<video>` 节点数 = 0
  - **数据面**: 无
  - **视觉锚点**: design-system:§2

## 2. 悬浮预览窗

- [ ] 2.1 B1 悬浮预览窗内嵌 MD 视频 hydrate
  - 悬浮预览窗打开含内嵌视频的 Markdown 文档时，渲染出的 `.preview-media-slot` SHALL 被 hydrate 为 ArtPlayer 播放器，SHALL NOT 停留在占位 div
  - `FloatingPreview.tsx` 的 markdown 分支补 hydrate（复用 `hydratePreviewMediaSlots` / `wireVideoFirstFrames`，抽到共享模块或导出）；paneId 缺省时按 `filePath` 隔离（`mediaKey` 缺省口径）
  - 播放行为与主预览区一致（控制条 / 点击模型 / 续播）
  - e2e：悬浮窗打开含内嵌视频的 MD，视频控制条节点出现且可播放；占位 div 残留数 = 0
  - **数据面**: 无
  - **视觉锚点**: design-system:§2

## 3. 规格与验证

- [ ] 3.1 C1 规格收口与全量验证
  - `openspec/changes/video-embed-artplayer/specs/` 的 delta（editing E-8 + 编辑态媒体播放、reading 嵌入视频显示与播放 + A-13、file-management C-6）SHALL 与实现口径一致；`openspec validate --strict --change video-embed-artplayer` 通过
  - `bash scripts/verify.sh` 全绿（tsc / eslint / vitest / CSS manifest / cargo check / 两套 Playwright）
  - 真机手点清单（`npm run tauri dev`）：编辑态视频块 / 容器内嵌 / 悬浮窗内嵌视频播放、键入不重启、模式切换不中断、首帧 poster、控制条命中
  - e2e：新增用例全部通过；既有 e2e 中原生 `<video>` 断言同步修订（不删除）
  - **数据面**: 存储,校验,桥接
  - **视觉锚点**: design-system:§2
