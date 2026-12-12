# browser-batch3-resources — 浏览器迁移批次三：资源与下载

## Why

浏览器页签隐藏后长期驻留内存（视频/动画继续跑）；页面触发的文件下载目前没有任何处理（用户点了没反应）。这两个是日常使用中最先撞到的资源类缺口。orca 的 Memory Saver 依赖 Chromium discard 不可迁移，本批做降级版；下载方面 tauri 2.11.3 已暴露 `on_download`（2026-12-12 源码核实，见探索文档 S3 结论），可行性已定案。

## What Changes

- **页签休眠（BR-12）**：两级降级——① browser 页签隐藏超过阈值 A（默认 30 分钟）注入 JS 暂停媒体/动画；② 隐藏超过阈值 B（默认 24 小时）销毁子 webview，页签保留 URL/标题/自建栈，回切时重建（第二批的栈重放机制支撑，恢复到当前页）。阈值 A/B 进 config（**数据面信号**）。
- **下载处理（BR-13）**：子 webview 下载请求 → `on_download(Requested)` 弹保存对话框（复用已注册的 dialog 插件）改写 destination → `Finished(success)` 用缓存路径提示结果（notifyApp）。取消对话框 = 取消下载。
- **不做（本批）**：触控板手势（S1 结论：需 tauri 上游 PR 透传，移入上游跟踪，见探索文档 spike 结论）；下载进度条（macOS Finished 无路径粒度）；完整 Memory Saver。

## Capabilities

### New Capabilities

（无——归属既有 browser-tab capability 扩展）

### Modified Capabilities

- `browser-tab`：新增 2 条 requirement——BR-12 页签休眠（两级降级）、BR-13 下载处理（保存对话框 + 结果提示）。

## Impact

- **Rust**：`commands/browser_cmd.rs`（`on_download` 挂接；休眠调度器——隐藏时间戳登记 + 定时检查 + 销毁/注入）、`config.rs`（休眠阈值字段 + validate_config）。
- **前端**：`BrowserView.tsx`/`browserHost.ts`（隐藏时间戳上报或由 Rust hide/show 记录）、设置页（休眠阈值 UI，可选后置）。
- **数据面**：命中 config 字段（休眠阈值）→ 六栏表；无新快捷键/命令。
- **测试**：Rust 休眠调度纯函数 + 下载事件链；vitest 阈值配置桥接；e2e mock 桩（download 事件、休眠销毁重建）。
