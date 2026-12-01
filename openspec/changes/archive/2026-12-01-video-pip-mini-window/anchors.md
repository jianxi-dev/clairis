# 验收锚点 — video-pip-mini-window

锚点来源：spec issue #1912「输入对账」3 条处置 + 一手代码证据（`VideoPlayer.tsx` pip 路径、`src-tauri/src/lib.rs:89` 浮层先例）+ `docs/requirements/video-pip-mini-window/requirements.md` + `design.md` D1–D6。R-1…R-3 对应三块能力；kind 仅取 exact / state-machine。

## R-1 置顶迷你窗替换原生 PiP

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 点击画中画控件触发置顶迷你窗创建/复用（Tauri invoke 调用记录） | 'pip-mini invoke 调用' | issue#1912 对账#1 |
| A-1.2 | exact | 原生画中画调用数严格等于 0 | 0 | issue#1912 对账#1 |
| A-1.3 | state-machine | 迷你窗打开期间主窗口画面隐藏、无双音轨 | '主窗隐藏' | issue#1912 对账#1 |

## R-2 迷你窗控制与同步

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 迷你窗拖动进度条 → `currentTime` 立即变化且主窗口进度同步 | 'currentTime 变化' | issue#1912 对账#1 |
| A-2.2 | state-machine | 迷你窗播放/暂停与主窗口状态一致 | '状态一致' | issue#1912 对账#1 |
| A-2.3 | state-machine | 关闭迷你窗恢复主窗口画面且进度等于关闭时刻 | '进度保持' | issue#1912 对账#1 |

## R-3 单例语义

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 对另一视频发起画中画替换窗内源，窗口数严格等于 1 | 1 | issue#1912 对账#1（沿主 spec 单例条款） |
