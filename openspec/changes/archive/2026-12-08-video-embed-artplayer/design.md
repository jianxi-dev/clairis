# 设计 — video-embed-artplayer

来源：spec issue（本 change 的 G0-PRE 产物）；需求四要素 `docs/requirements/video-embed-artplayer/requirements.md`；调查证据见下「Context」的 file:line（均在 `feat/video-embed-artplayer-g0` worktree 内复核）。

## Context

用户反馈「MD 嵌入的视频还未更换成 artplayer 引擎」，确认来源为**本地 MP4**。逐处复核：

**已走 ArtPlayer 的路径**（无需改动，仅补规格与回归守卫）：
- 预览态 MD 内嵌视频：`renderers/markdown.ts:195` 出 `.preview-media-slot` 占位 → `PreviewView.tsx:604-606` 的 `hydratePreviewMediaSlots`（`:178-198`）挂 `MediaPreviewRegistrar`（`:125-160`，`embedded=true`）→ `MediaPlayerHost.tsx:64-174` 的 `PaneMediaPlayer` 用 `readSlotRect`（`:38-54`）定位占位 → `VideoPlayer.tsx`（ArtPlayer 5.4.0，`package.json:31`）。
- 独立视频页签：`PreviewView.tsx:319-321` 注册（`embedded=false`）。
- 悬浮小窗的独立视频文件：`FloatingPreview.tsx:142-143` → `PreviewVideo`（`:158-215`）直接渲染 `VideoPlayer embedded`。

**未迁移的缺口**（本 change 的对象）：
- **G1 编辑态视频块**：`image.ts:1362-1387` 的 `MediaWidget.toDOM` 造原生 `<video controls>`（`preload=auto` + `loadedmetadata` seek 首帧）；由 `createImageDecorations`（`:1695-1715`）装配；编辑态装饰在 `ContentArea.tsx:428-432`。
- **G2 容器内嵌**：`block-dom.ts:351-370` 的 `renderMediaElement` 造原生 `<video>`；调用点 `callout.ts:727`、`columns.ts:222/747`、`table.ts:1622/2889/3532`。
- **G4 悬浮窗内嵌 MD 视频**：`FloatingPreview.tsx:662-675` 的 markdown 分支只 `dangerouslySetInnerHTML`，从不调 `hydratePreviewMediaSlots` / `wireVideoFirstFrames` → 占位 div 永久停留。

**在线 URL 约束**（Out of Scope 的依据）：`fileEmbed.ts:98-117` 的 `classifyFileEmbed` 对 http(s) 视频扩展名返回 `null`（交既有远程媒体渲染），非媒体扩展名返回 `"web"`（iframe）；`renderers/markdown.ts:205-210` 同口径。`media://` 只服务登记路径（`mediaUrl.ts:141-146`），远程 URL 无法走 Range 流式。故在线链接保持既有链路，规格记约束。

**既有机制（复用的根基）**：`mediaPlayerState.ts` 按格（paneId）持有源，`show` / `minimize` / `stop` 管理生命周期；`MediaPlayerHost` 的 embedded 分支用 `[data-media-slot="<paneId>"]` 定位占位并 `position:absolute` 覆盖（`MediaPlayerHost.tsx:129-160`）。`VideoPlayer` 的 `embedded` prop 已控制宽度档等上下文差异（`VideoPlayer.tsx:71,1271-1296`）。

## Goals / Non-Goals

**Goals:** 编辑态 MD 视频块 / 容器内嵌 / 悬浮窗内嵌 MD 视频统一到 ArtPlayer；播放不因键入、装饰重建、模式切换而重启；与预览态共享同一控制条 / 快捷键 / 点击模型 / 续播。

**Non-Goals:** 在线链接改 ArtPlayer；音频改 ArtPlayer；播放器内存策略优化；独立页签 / 预览态的行为改动。

## 编辑态内嵌方案（crux：三选一）

编辑态的难点是 CM6 装饰生命周期：`MediaWidget` 是 `WidgetType`，`eq()` 为假时 CM6 会销毁旧 DOM 并调 `toDOM()` 重建；键入会让 `_from` 漂移，若 `eq` 把 `_from` 算进去则每个字符都重建（#1320 的抖动根因，见 `image.ts:1289-1302` 的注释）。同时 `VideoPlayer` 是 3000+ 行的重组件，直接塞进 widget 的 DOM 会与 CM6 的 DOM 所有权冲突。

| 方案 | 做法 | 播放连续性 | 与预览态一致性 | 内存 | 键入/重建风险 | 结论 |
|---|---|---|---|---|---|---|
| **(a) widget 内挂轻量 ArtPlayer 实例 + updateDOM 保播** | `toDOM` 内 `new Artplayer`，`updateDOM` 只刷 dataset 不重建 | 中：`eq` 放过 `_from` 时不重建；但 CM6 仍可能在视图重绘时换 DOM | 高（同一组件） | 高：每个可见视频块一个 ArtPlayer 实例 + 一个 React 根（`VideoPlayer` 是 React 组件，需 `createRoot`） | 高：`createRoot` 与 CM6 的 DOM 所有权、StrictMode 重入、widget 卸载时机纠缠；`updateDOM` 返回 true 即承诺「DOM 未换」，与「ArtPlayer 已接管该 DOM」矛盾 | 否决 |
| **(b) 静态 poster + 点击在格内播放器打开** | widget 只渲染首帧 poster + 播放按钮；点击 → `mediaPlayer.show({paneId, embedded})` 让 `MediaPlayerHost` 覆盖该格 | 高（不重建） | 中：控制条在覆盖层，poster 在块内；点击模型多一步 | 低：一次一个实例 | 低 | 部分采纳（见下） |
| **(c) 共享覆盖层播放器，定位在 widget 上方** | widget 渲染占位容器（`data-media-slot` + paneId），`MediaPlayerHost` 的 embedded 分支用 `readSlotRect` 定位并覆盖 | 高 | 高（与预览态内嵌同一机制） | 低：按格一个实例 | 低 | **采纳** |

**决策：选 (c)，并以 (b) 的 poster 作为占位态的视觉与首帧来源。**

理由：
1. **(c) 是既有机制的延伸，不是新机制**。预览态内嵌视频已经走「占位 + `MediaPlayerHost` 覆盖」这条路（`PreviewView.tsx:178-198` → `MediaPlayerHost.tsx:38-54,129-160`）。编辑态只需让 widget 输出同款占位（`data-media-slot` / `data-media-src`），宿主与 `VideoPlayer` 一行不改即复用。方案 (a) 要把 React 根塞进 CM6 widget，是与框架所有权对抗，风险与成本都最高。
2. **播放连续性由「占位不被销毁」保证**。占位是普通 `div`，CM6 只在其 `eq()` 为假时重建；把 `eq` 的口径保持为「业务内容（kind/alt/path/src/align/width）」，`_from` 漂移走 `updateDOM` 刷 dataset（`image.ts:1293-1324` 的既有做法），占位 DOM 不换 → 覆盖层不重挂 → 播放不中断。方案 (a) 的 `updateDOM` 无法承诺这一点。
3. **内存与实例数可控**。按格一个 `VideoPlayer`（`mediaPlayerState` 按 paneId 去重），与预览态同口径；方案 (a) 是「每个可见块一个实例」，长文档多视频时内存线性膨胀。
4. **与预览态体验一致**。同一 `VideoPlayer`、同一控制条 / 快捷键 / 点击模型 / 续播；用户在编辑态与预览态看到的是同一个播放器。方案 (b) 的 poster + 点击多一步，且覆盖整格而非块位，块位感丢失。
5. **(b) 仍有价值**：占位态（未注册 / 非 Tauri / 解析失败）显示首帧 poster，避免黑屏——这正是 (c) 的占位视觉，故 (b) 作为 (c) 的降级与首帧来源被吸收，而非独立方案。

**关键约束（实现须满足）**：
- 占位 SHALL 带 `data-media-slot`（= 所属格 paneId）与 `data-media-src`（= `media://` URL），与预览态 `.preview-media-slot` 同形；`MediaPlayerHost` 的 `readSlotRect` 已按 `[data-media-slot]` 查询，编辑态槽位天然命中。
- 占位 SHALL 留在 DOM（不因 `updateDOM` 重建）；`MediaWidget.eq` SHALL NOT 把 `_from` 纳入比较（沿用既有）。
- 注册 SHALL 走既有 `mediaPlayer.show({filePath, url, fileKind:"video", paneId, embedded:true})`；卸载走 `minimize(paneId)`。
- 非 Tauri（浏览器 dev / e2e mock）下 `media://` 不可用，SHALL 回落到占位 poster（不崩溃、不白屏），与图片 / PDF 的守卫一致。
- 首帧 poster SHALL 复用既有取帧做法（`preload=auto` + `loadedmetadata` seek 0.1），失败回落类型色占位。

## Decisions

### D1 编辑态视频块：占位 + 覆盖层（方案 c）

- **根因**：`MediaWidget.toDOM`（`image.ts:1362-1387`）直接造原生 `<video>`，编辑态无注册容器，`MediaPlayerHost` 无从定位。
- **修复方向**：`toDOM` 对 `kind === "video"` 改渲染占位 `div`（`data-media-kind="video"` / `data-media-src` / `data-media-slot` / `data-media-from`），不再造 `<video>`；在装饰装配处（`decorations/index.ts` 的 `createImageDecorations` 调用点或 `ContentArea` 的装饰选项）对每个视频占位注册 `mediaPlayer.show({..., embedded:true})`，卸载 `minimize`。注册时机用 `useEffect` 等价物（CM6 侧可在 widget 的 `toDOM` 后排队微任务，或用一个薄的 React 层扫 DOM）——实现细节在 G1 定，但**注册口径**（paneId + embedded + media://）与预览态一致。
- **播放连续性**：`eq` 沿用既有业务内容比较（不含 `_from`）；`updateDOM` 只刷 `dataset`（含 `data-media-from` / `data-media-slot`），返回 `true`；占位 DOM 不重建 → 覆盖层不重挂。
- **验收**：编辑态视频块显示 ArtPlayer 控制条；键入、装饰重建、切预览再切回后播放不重启；控制条与预览态一致。

### D2 容器内嵌视频：同一收口

- **根因**：`block-dom.ts:351-370` 的 `renderMediaElement` 造原生 `<video>`，被标注 / 表格 / 分栏复用。
- **修复方向**：`renderMediaElement` 的 video 分支改为输出与 D1 同形的占位（`data-media-kind="video"` / `data-media-src`），由同一注册层扫描并注册。容器内嵌的格归属（paneId）从占位所在 `[data-pane-id]` 祖先取，与 `hydratePreviewMediaSlots` 同口径。
- **验收**：标注 / 表格单元格 / 分栏内的 MD 视频显示 ArtPlayer；与顶层视频块同一控制条。

### D3 悬浮预览窗内嵌 MD 视频：补 hydrate

- **根因**：`FloatingPreview.tsx:662-675` 的 markdown 分支只 `dangerouslySetInnerHTML`，无 hydrate；`renderMarkdown` 出的 `.preview-media-slot` 永久停留。
- **修复方向**：在 markdown 分支的 `useEffect`（依赖 `html` / `previewPath`）里调 `hydratePreviewMediaSlots`（从 `PreviewView` 导出或抽到共享模块）与 `wireVideoFirstFrames`；悬浮窗的 paneId 缺省（浮层不在格内）时按 `filePath` 隔离（`mediaKey` 的缺省口径）。
- **验收**：悬浮预览窗打开含内嵌视频的 MD 文档，视频显示 ArtPlayer 且可播放。

### D4 规格收口

- `editing` E-8 补「编辑态媒体引擎与预览态一致」；新增「编辑态媒体播放」条款（占位注册、重建不重启、按格独立、首帧 poster、非 Tauri 回落）。
- `reading`「嵌入视频显示与播放」补编辑态与容器上下文；A-13 补悬浮窗内嵌 MD 视频 hydrate。
- `file-management` C-6 的「embedded 统一」扩到编辑态；新增在线 URL 约束条款（http(s) 视频链接保持既有远程 / iframe 链路，不改 ArtPlayer）。
- **验收**：`openspec validate --strict` 通过；主规格条款与实现口径一致。

### D5 全量验证与真机

- 自动化：`scripts/verify.sh`（tsc / eslint / vitest / CSS manifest / cargo check / 两套 Playwright）全绿；新增 e2e 覆盖编辑态 / 容器 / 悬浮窗内嵌视频。
- 真机：WKWebView 的 ArtPlayer 行为（控制条命中、首帧、全屏）headless 不完全复现，交付说明写明「需真机确认」，附 `npm run tauri dev` 手点清单。
- **验收**：自动化全绿 + 真机手点清单逐项通过。

## 数据面

> 机检信号由文案关键词（`图标` / `快捷键` / `轮盘`）误命中：本 change 只复用既有 `VideoPlayer`（ArtPlayer）控件与既有 `keybindings` 面，不新增图标条目、不新增键位、不改配置 schema。按「误报优先」契约补六栏表，逐栏写明「本 change 不触及」。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 「画面」按钮图标沿用既有 ArtPlayer 控件（§2 显示器 + 播放三角），不新增图标条款 |
| 存储 | src-tauri/src/config.rs | AppConfig | 本 change 不触及 config.rs（无新增配置键）；播放引擎选择为代码内固定口径，不落盘 |
| 校验 | src/hooks/useConfig.ts | applyRustConfig | 本 change 不触及；无配置热应用改动 |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 本 change 不触及；无配置桥改动 |
| 消费 | src/ui/icons.ts | ICONS | 本 change 不触及图标表；播放器控件（含「画面」按钮）由既有 `VideoPlayer` / ArtPlayer 渲染，快捷键来自既有 `keybindings` 面 |
| 回滚 | git revert 本 change 各票 commit | —（无配置写入路径） | 无数据写入；回退 = revert commit，无缺省回落路径引入 |

（三道机检时点：G0 阶段二 `./scripts/cw-data-surface.sh new`、G0-POST `tickets`、G1 出口 `diff`。）

## 测试

- **外部行为优先**：只验「打开页面 → 操作 → 可观测结果」，不断言实现细节（不测 `mediaPlayer` 内部状态、不测 `eq` 返回值）。
- **复用既有缝**：vitest `src/__tests__/editor/decorations-blocks.test.ts`（媒体装饰）、`src/__tests__/videoPlayerEmbedded.test.tsx`、`src/__tests__/components/Preview/FloatingPreview.test.tsx`；e2e `e2e/*.spec.ts`（浏览器层）+ `e2e/tauri/`（mock 桥）。
- **新增用例**：编辑态视频块显示 ArtPlayer 控制条；键入后播放位置不重置；容器内嵌（标注 / 表格 / 分栏）同引擎；悬浮窗内嵌 MD 视频可播放；非 Tauri 下不崩溃。
- **三分类 AC**：每条 AC 含可观测陈述 + 生命周期 / 保真关键词（取消 / 残留 / 空态 / 严格等于 / 不含）。

## Risks / Trade-offs

- [编辑态占位注册时机] CM6 widget 的 `toDOM` 不是 React 生命周期，注册需在 DOM 落地后排队；G1 先写探针（DEV 打点）证明「代码真的会跑到」，再谈效果（仓库硬约束：事件拦截 / 门禁必须先证明被执行）。
- [占位与覆盖层的几何] `readSlotRect` 读占位 `getBoundingClientRect`；编辑态占位宽度为 66.67%（`editor.css:1225-1227`），覆盖层须按占位实际矩形定位，不铺满格。
- [多视频块同格] 同格多个视频占位 → `mediaPlayerState` 按 paneId 去重会互相覆盖；须按「块级 key」区分（`data-media-from`）或明确「同格同时只播一个」，G1 定并写进规格。
- [真机] WKWebView 的 ArtPlayer 控制条命中 / 首帧 / 全屏与 headless 有差异，e2e 只作防退化守卫，交付说明写明「需真机确认」。
