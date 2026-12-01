# Anchors: video-player-ux-batch25

| 锚点 | 断言（浏览器可观测） |
|---|---|
| A-1.1 | 打开独立图片页签：`[data-testid="image-preview-img"]` 可见，`[data-testid="image-maximize"]` 节点数 0 |
| A-1.2 | 双击内嵌图片：`img-maximize` 出现且展示该图；关闭（Esc/关闭按钮）后回到内嵌态，`image-preview-img` 仍可见 |
| A-2.1 | 点击画中画：`document.pictureInPictureElement` 非空或原生 `requestPictureInPicture` 调用数 ≥1；不出现 `pip-mini` 窗口 |
| A-2.2 | 关闭原生画中画：主窗口视频画面恢复（非黑屏），`ol` 无残留全屏/画中画遮罩 |
| A-3.1 | 音频模式：海报/图像层不可见（无 `art-poster` 图像或 `poster` 为空），频谱 canvas 存在 |
| A-3.2 | 音频模式：`[data-name="fullscreen"]` 控件不可见；视频模式仍可见 |
| A-4.1 | 随机态按钮图标等于截图指定形（键名与 path 断言，待截图定形） |
| A-5.1 | 音频播放中静音：`muted=true`、`paused=false`，100ms 后 `video.volume` 无声残留 |
| A-5.2 | 视频静音行为不变：`muted=true` 且继续播放 |
| A-6.1 | 控制条按钮右键：无系统菜单（`contextmenu` 被 preventDefault），播放态不变 |
| A-6.2 | 画面区右键：播放/暂停切换（既有行为不回归） |
