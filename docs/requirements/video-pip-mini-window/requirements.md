# video-pip-mini-window 需求四要素

来源：用户 2026-12-01 反馈（对账表见 spec issue #1912 评论「输入对账」）；承接 #1864（batch24 5.8）拆分。

## What（做什么）

视频画中画从 Chromium 原生 PiP 改为自绘置顶迷你窗：Tauri always-on-top WebviewWindow 承载视频（窗内播放、主窗口画面隐藏防双声），窗内可拖进度 + 播放/暂停，状态与主窗口双向同步，关闭回主窗口恢复画面与进度；原生 PiP 调用完全移除。

## Why（为什么）

原生 PiP 浮层由系统接管，无法集成应用交互（拖进度/播放暂停受限、无法联动播放列表）；用户在 #1864 明确要求自绘替换，可行性探针判定超单票范围后按用户确认拆出独立 change。

## Scope（范围）

- `src-tauri/`：新窗口创建/关闭命令与 capabilities 注册（复用捕获浮层先例模式）。
- 前端：迷你窗挂载点（精简播放器）、pip 按钮改为开/关迷你窗、主窗口↔迷你窗状态桥、原生 PiP 调用移除。
- e2e（tauri-mock 桩）+ cargo 单测；真实置顶行为需真机确认。

## Non-goals（不做什么）

- 文件悬浮小窗（已有悬浮预览窗）与迷你窗标题栏自动隐藏（用户明确暂缓）。
- 多画中画并存（保持单例）；迷你窗内播放列表面板（保持精简版）。

Spec issue: https://github.com/jianxi-dev/clairis/issues/1912
