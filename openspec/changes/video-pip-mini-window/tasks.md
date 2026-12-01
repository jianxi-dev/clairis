# video-pip-mini-window Tasks

> 垂直切片：每条独立可演示。接线归属：1.1 建立的窗口命令与桥接层由 1.2 消费（迷你窗控制），主窗口 pip 按钮接线归 1.1。

## 1. 自绘置顶迷你窗

- [x] 1.1 置顶迷你窗壳 + 视频接入：Tauri `pip-mini` 窗口（always_on_top、无装饰、capabilities 注册、单例守卫），迷你窗挂载点渲染视频精简视图（画面 + 关闭），pip 按钮改为开/关迷你窗，打开期间主窗口画面隐藏、关闭恢复原位与进度，原生 PiP 调用路径移除；e2e（tauri-mock 桩）断言窗口 invoke 调用、原生 PiP 调用数严格等于 0、主窗隐藏/恢复；cargo test 覆盖 capabilities 注册；真实置顶行为需真机确认
- [ ] 1.2 迷你窗控制与状态同步：窗内可拖进度条（拖动即 seek，`currentTime` 立即变化）+ 播放/暂停按钮，Tauri 定向事件桥（`pip-mini:*`）双向同步主窗口，节流回传进度；e2e 断言拖动后 `currentTime` 变化、播放/暂停状态一致、关闭时进度保持；控制条样式按 design-system:§2 与既有控制条同构
