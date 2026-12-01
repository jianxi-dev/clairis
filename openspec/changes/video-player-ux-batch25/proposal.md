# Proposal: 播放器与图片反馈批 25（video-player-ux-batch25）

## Why

用户真机验收上一批交付后给出 6 条反馈：图片页签默认强开查看层且双击无响应；上一批自研画中画（#1913/#1914）问题多、UI 差、无画面、关闭后原视频不恢复画面，要求回滚到原生 PiP；音频播放器显示无用的画面与全屏按钮；音频静音不即时；播放器控制条右键弹系统菜单；随机播放图标需更换（截图待补）。

## What Changes

1. **图片页签**：独立图片页签默认内嵌预览（不再自动进入查看层），双击图片进入查看层，关闭回查看层内嵌态。
2. **画中画回滚**：git revert #1922/#1923 两票合并，删除自绘置顶迷你窗全部实现（PipMiniWindow、pip_mini.rs、capabilities、e2e、样式、钩子），恢复原生 `togglePictureInPicture/requestPictureInPicture` 路径；spec C-6 画中画条款恢复为「单文档单例」原生语义；废弃 change `video-pip-mini-window` 制品。
3. **音频界面**：音频模式不显示画面（海报/首帧图像层）与全屏按钮，仅保留控制条与频谱。
4. **随机图标**：按用户截图更换随机播放图标（截图未送达，票先建并置 blocked）。
5. **音频静音**：静音立即生效（≤100ms 无声音残留）且不暂停播放，与视频静音行为一致；spec A-7 修订。
6. **控制区右键**：控制条/按钮区域右键不弹系统右键菜单，且不切换播放/暂停；画面区域行为不变。

## Impact

- 代码：`src/components/Content/PreviewView.tsx`、`src/components/Content/VideoPlayer.tsx`、`src/main.tsx`、`src-tauri/src/commands/pip_mini.rs`（删）、`src-tauri/src/lib.rs`、`src-tauri/capabilities/default.json`、`src/styles/player.css`、e2e 与 mock、`src/ui/icons.ts` + `src-tauri/src/resources/icons.default.json`（T4）。
- 规格：reading「预览态图片双击查看」、file-management C-6（画中画回滚 + 音频模式 + 控制区右键）、editing「音视频静音与音频收尾」。
- 数据面：图标注册表命中（T4）。
- 回归面：上一批 A 批（#1907–#1910）功能不受回滚影响（revert 目标均为其后提交）。

## Out of Scope

- 文件悬浮小窗、标题栏自动隐藏（用户明确不在本批）。
- 原生 PiP 的进度控制（原生能力边界，用户已选择回滚）。

## Risk

medium：回滚涉及跨窗口代码删除与 spec 恢复；播放器核心文件被多票触及，按 T2 → T3/T5/T6 顺序执行。
