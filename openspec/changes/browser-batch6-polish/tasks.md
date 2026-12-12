# browser-batch6-polish — Tasks

> 垂直切片：2 张功能票（1.1/2.1）+ 收口段（不拆票）。票间无硬依赖。
> QG-3 接线归属见各票步骤末行；两票均用户可见。

## 1. 票 1.1 · BR-18 favicon 全链路（blocked by 无）

- [x] 1.1 favicon：Rust 拉取落盘缓存 + useFavicon hook + 三处消费
  - Rust：browser_favicon async 命令（host 小写归一 + 文件名白名单、缓存命中不联网、reqwest 5s/1MB、魔数 MIME → data URL、失败 None）+ 纯函数单测（归一/魔数/编码）
  - 前端：src/lib/favicon.ts useFavicon（Map 缓存 + 在途去重 + 失败态会话缓存）+ vitest（mock invoke）；TabBar browser 页签 / BrowserHistoryDialog 条目 / BrowserView 地址栏建议行三处 `<img>`，失败回落 globe
  - 测试：e2e（mock browser_favicon 命中/回落）
  - 真机验收项：真实站点拉取与缓存落盘（并入批收口）
  - 接线归属：命令注册 lib.rs；三处消费在本票完成（TabBar/BrowserHistoryDialog/BrowserView），无新导出 API

## 2. 票 2.1 · BR-19 发布版清站点数据入口（blocked by 无）

- [x] 2.1 QuickOpen 命令 + 两步确认
  - QuickOpen：commands 数组新增「清空浏览器站点数据…」；两步确认态（选中 Enter 后进入确认行，再 Enter 执行 / Esc 或输入变化取消）+ 状态机单测
  - 执行：invoke browser_clear_site_data → 关 QuickOpen → 已创建 browser 页签 closeBrowser（激活时自动重建）→ notifyApp 结果提示
  - 测试：e2e（两步确认 Enter 链路 / Esc 取消零动作）
  - 真机验收项：清数据后 bilibili 重载可用（并入批收口）
  - 接线归属：命令挂 QuickOpen commands 数组（固定面）；清空动作复用既有 browser_clear_site_data，无新 Rust 命令

## 3. 收口（不拆票）

- [x] 3.1 分票门禁全绿（cargo 420 / vitest 3189 / tsc / eslint 0 error / e2e favicon 2 + clear-data 2）；整仓 verify 存量失败归属沿用批四豁免记录
- 3.2 真机验收：favicon 真实拉取落盘 + 清数据后重载（用户回贴日志）
- 3.3 `/opsx-archive` 归档 + requirements-status.md BR-18/19 回填
