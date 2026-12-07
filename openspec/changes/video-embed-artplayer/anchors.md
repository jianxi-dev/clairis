# 验收锚点 — video-embed-artplayer

锚点来源：用户 2026-12-07 反馈（「MD 嵌入的视频还未更换成 artplayer 引擎」+ 确认本地 MP4）+ 代码复核（`image.ts:1362-1387`、`block-dom.ts:351-370`、`FloatingPreview.tsx:662-675`、`PreviewView.tsx:178-198`、`MediaPlayerHost.tsx:38-54,129-160`）+ design.md D1–D5。R-1…R-4 对应 tasks.md 1.1–3.1。无原型 → 不生成 baseline/*.png，只生成 conformance.json + lock。

## R-1 A1 编辑态视频块挂 ArtPlayer

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 编辑态视频块原生 `<video>` 控件节点数 | 0 | 用户反馈 / design D1 |
| A-1.2 | exact | 编辑态视频块 ArtPlayer 控制条节点数 | 1 | 用户反馈 / design D1 |
| A-1.3 | state-machine | 键入前后播放位置严格等于（不重置、不暂停、不黑屏） | 键入→位置不变 | design D1 / editing 编辑态媒体播放 |
| A-1.4 | state-machine | 预览↔编辑↔源码模式切换后播放不中断、位置不变 | 切换→位置不变 | design D1 / editing 编辑态媒体播放 |
| A-1.5 | exact | 非 Tauri 环境下编辑态视频块占位 poster 节点数 | 1 | design D1 / editing 非 Tauri 回落 |

## R-2 A2 容器内嵌视频同引擎

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 标注 / 表格单元格 / 分栏内视频原生 `<video>` 控件节点数 | 0 | design D2 / editing E-8 |
| A-2.2 | exact | 标注 / 表格单元格 / 分栏内视频 ArtPlayer 控制条节点数 | 1 | design D2 / editing E-8 |
| A-2.3 | state-machine | 容器内嵌视频重建后播放不重启 | 重建→位置不变 | design D2 / editing 编辑态媒体播放 |

## R-3 B1 悬浮预览窗内嵌 MD 视频 hydrate

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 悬浮窗内嵌 MD 视频占位 div 残留数 | 0 | FloatingPreview.tsx:662-675 / design D3 |
| A-3.2 | exact | 悬浮窗内嵌 MD 视频 ArtPlayer 控制条节点数 | 1 | design D3 / reading A-13 |
| A-3.3 | state-machine | 悬浮窗内嵌视频可播放（播放后 currentTime 大于 0） | 播放→currentTime>0 | reading 嵌入视频显示与播放 |

## R-4 C1 规格收口与全量验证

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | `openspec validate --strict --change video-embed-artplayer` 退出码 | 0 | design D4 / 仓库约束 |
| A-4.2 | exact | `scripts/verify.sh` 退出码 | 0 | design D5 / 仓库约束 |
| A-4.3 | exact | 新增 e2e 用例通过数下限 | 1 | design D5 / tasks 3.1 |
| A-4.4 | exact | 真机手点清单覆盖条目数 | 5 | design D5 / tasks 3.1 |
