## Why

原生画中画（Chromium PiP）浮层由系统接管：无法集成应用交互、拖进度与播放暂停受系统 UI 限制、无法联动播放列表状态。#1864 已判定自绘替换并按用户确认拆出本独立 change（batch24 5.8 尾款）；用户澄清文件悬浮小窗已有（悬浮预览窗）不在范围，标题栏自动隐藏暂缓（spec issue #1912）。

## What Changes

- 新增自绘置顶迷你窗：Tauri WebviewWindow（`always_on_top(true)`、无系统装饰），capabilities 注册，复用捕获浮层创建/关闭生命周期先例。
- 迷你窗内容为视频播放器精简版：画面 + 可拖进度条 + 播放/暂停 + 关闭。
- 主窗口↔迷你窗状态桥：播放状态、currentTime、视频源双向同步；迷你窗打开期间主窗口画面隐藏（防双声）。
- pip 控制按钮改为打开/关闭迷你窗；`togglePictureInPicture` 原生调用路径完全移除。
- 单例语义保持：同一时刻仅一个迷你窗，切换视频替换窗内源。

## Capabilities

### New Capabilities

（无——修改既有视频画中画能力）

### Modified Capabilities

- `file-management`: 画中画实现从原生 PiP 改为自绘置顶迷你窗（单例语义保留，新增窗内可拖进度与播放/暂停，原生调用移除）。

## Impact

- `src-tauri/src/lib.rs`（窗口创建，捕获浮层先例）、`src-tauri/capabilities/default.json`（新窗口注册）。
- `src/components/Content/VideoPlayer.tsx`（pip 按钮行为、主窗口画面隐藏与状态桥）。
- 新增迷你窗挂载点组件与 Tauri 事件/invoke 同步层。
- e2e：新增 `e2e/video-pip-mini-window.spec.ts`（tauri-mock 桩）；`cargo test` 覆盖窗口注册。
- 数据面：无新增配置字段；pip 图标沿用（行为改为开/关迷你窗），见 design.md「## 数据面」。
