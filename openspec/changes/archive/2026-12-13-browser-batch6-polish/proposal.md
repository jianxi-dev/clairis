# browser-batch6-polish — 浏览器迁移批次六：打磨

## Why

浏览器功能面已齐，剩两个打磨项：① 页签/历史/地址栏建议全是 globe 占位图标，站点辨识度差；② 清站点数据只有 dev 魔法词，发布版无正式入口。来源：探索稿批六，输入对账已确认（spec issue #2506，承接批四 #2498「全按默认」）。

## What Changes

- **favicon 全链路（BR-18）**：Rust 拉 `<host>/favicon.ico`（reqwest，5s 超时 / 1MB 上限）落盘 app cache 目录（host 小写归一作缓存键）→ data URL 返回前端（前端 Map 二次缓存、在途去重）；页签条 / 全局历史对话框 / 地址栏建议行三处消费，失败回落 globe。
- **发布版清站点数据入口（BR-19）**：QuickOpen 新增「清空浏览器站点数据」命令 + 两步确认（选中后命令行进入确认态：再按 Enter 执行 / Esc 取消）；执行走既有 `browser_clear_site_data` + 浏览器页签按当前 URL 重建；dev 魔法词 `biaoyue:clear-data` 保留。
- **不做（本批）**：favicon 缓存过期策略、HTML 图标发现、设置页按钮形态。

## Capabilities

### New Capabilities

（无——归属既有 browser-tab capability 扩展）

### Modified Capabilities

- `browser-tab`：新增 2 条 requirement——BR-18 站点图标、BR-19 清站点数据入口。

## Impact

- **Rust**：`commands/browser_cmd.rs`（browser_favicon 命令：缓存读写 + reqwest 拉取 + data URL 编码；纯函数 host 归一/魔数 MIME 探测单测）。
- **前端**：`src/lib/favicon.ts`（useFavicon hook：Map 缓存 + 在途去重 + 失败回落）、`TabBar.tsx` / `BrowserHistoryDialog.tsx` / `BrowserView.tsx`（三处消费）、`QuickOpen.tsx`（命令 + 两步确认态）。
- **数据面**：无新 config 字段/无新快捷键；新命令「清空浏览器站点数据」为固定 commands 面落点（六栏表记录）。
- **测试**：Rust 纯函数；vitest hook 与确认状态机；e2e 三处消费 + 两步确认链路；真机真实站点拉取。
