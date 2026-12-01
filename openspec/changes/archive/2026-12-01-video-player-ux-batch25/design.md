# Design: video-player-ux-batch25

## Decisions

- **D1 画中画回滚为 revert，不做兼容层**：`git revert` #1922（226e4e99）与 #1923（71f94f25），并恢复 spec C-6 画中画条款与旧版 tasks 制品；`openspec/changes/video-pip-mini-window/` 与 `docs/changes/video-pip-mini-window/` 一并删除（change 放弃）。理由：用户明确「回滚到上一版，自研的这个版放弃」；revert 后原生 PiP 路径与关闭恢复逻辑即旧行为，改动面最小且可单提交回滚。
- **D2 图片默认内嵌**：`ImagePreview` 的 `viewerOpen` 初值改 `false`，移除挂载即 `openImageMaximize` 的副作用；内嵌 `<img data-testid="image-preview-img">` 绑定 `onDoubleClick` 调 `openImageMaximize`（与预览态内嵌图同一入口）；保留「放大层关闭 → 回到内嵌态」轮询与 `Cmd/Ctrl+±` 缩放桥。右键仍弹 `preview-context` 菜单。
- **D3 音频去画面**：音频模式 `art.poster = ""`（不设海报图像），并把 `fullscreen`（及画面类 `rotate`）加入既有 audio 隐藏控件清单；频谱 overlay 与控制条保留。视频模式不变。
- **D4 静音即时且不暂停**：去掉音频静音先 `pause()` 的旁路；改为「先 `video.volume = 0` 再 `video.muted = true`」保证瞬时无声且不暂停；取消静音恢复 `muted=false` 与保存音量。视频/音频同一路径，行为一致。spec A-7 修订。
- **D5 控制区右键**：点击模型捕获监听中，命中 chrome 区（`.art-bottom` 等）时 `preventDefault + stopPropagation` 后直接返回（不切播放）；画面区保持「右键切播放/暂停」。
- **D6 随机图标**：仅替换图标形（`src/ui/icons.ts` 概念键 + `src-tauri/src/resources/icons.default.json` 配置默认形），按钮取用点不变；具体图形待用户截图（T4 blocked）。

- **D7 音频播放生命周期（2026-12-01 夜间反馈）**：
  - 移除 `ready` 与挂载 `setTimeout` 对音频的强制 `play()`——音频打开/重载 SHALL NOT 自动播放（与视频一致保持暂停）。
  - 静音状态在 `ready`/`video:play`/换源后按 `isMediaMuted(filePath)` 重新应用；静音=先 `video.volume=0` 再 `muted=true`，取消静音恢复保存音量。
  - 暂停 SHALL 立即无声：`pause()` 后校验 `video.paused`，并在换源/卸载时停止旧元素、关闭 AudioContext（防旧元素继续经 Web Audio 出声造成双声道）。
  - 单实例约束：同一播放器同一时刻只允许一路 `<video>` 出声；换源/重开不得叠加旧实例。

## 数据面

> 本批命中信号：图标（T4 随机播放图标更换）。无新增配置字段；静音/音频显示为行为修正，不落配置。按 `docs/agents/data-surface.md` 六栏表登记。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 图标尺寸/线宽遵循 §2 既有档位，不新增尺寸档 |
| 存储 | src-tauri/src/resources/icons.default.json | loopShuffle | 配置侧默认图标键存在，可整体替换 path |
| 校验 | scripts/check-icons.mjs | ICONS | 两表对账/尺寸白名单/动作映射/孤儿键四项通过，基线只减不增 |
| 桥接 | src/ui/icons.ts | loopShuffle | 概念键自绘 SVG 与循环控件映射一致 |
| 消费 | src/components/Content/VideoPlayer.tsx | LOOP_ICONS | 随机态按钮经映射单点取图标，无第二取用点 |
| 回滚 | git revert | icons.default.json | 单提交回滚恢复旧图标；无持久化数据变更，快照机制沿用缺省回落 |

## Risks / Trade-offs

- 回滚删除跨窗口命令与 capabilities，需确认无其他调用方引用（T2 收尾用 grep 全仓核验）。
- D4 的「置 0 音量 + muted」在部分 WebKit 版本仍可能有极短残留；验收锚点为 100ms 内无声。
- T4 图标取决于用户截图，未定形前不实施。
