# browser-tab Specification — Delta（browser-batch6-polish）

## ADDED Requirements

### Requirement: BR-18 站点图标

应用 SHALL 为 http(s) 站点拉取站点图标（`<host>/favicon.ico`，Rust 侧直取，5 秒超时 / 1MB 大小上限）并落盘缓存（缓存键为小写化 host）；页签条 browser 页签、全局历史对话框条目、地址栏建议行 SHALL 显示站点图标，拉取失败或无缓存 SHALL 回落 globe 占位图标。站点图标 SHALL 不阻塞导航与页签操作（异步加载，后到后绘）。缓存 SHALL 不被实现流程篡改（写前先查缓存，命中不发起网络请求）。

#### Scenario: 页签显示站点图标

- **WHEN** 某 browser 页签的站点图标拉取成功
- **THEN** 页签条该页签 SHALL 显示站点图标而非 globe 占位

#### Scenario: 历史与地址栏建议消费

- **WHEN** 全局历史对话框或地址栏建议行展示 http(s) 条目且图标可用
- **THEN** 对应条目 SHALL 显示站点图标；不可用时 SHALL 显示 globe 占位

#### Scenario: 失败回落

- **WHEN** 站点图标拉取失败（超时/超限/非图响应）
- **THEN** 相关位置 SHALL 回落 globe 占位，且 SHALL 不重复发起拉取（前端会话内缓存失败态）

### Requirement: BR-19 清站点数据入口

QuickOpen SHALL 提供「清空浏览器站点数据」命令；选中后 SHALL 进入确认态（命令行提示再按 Enter 执行、Esc 取消），二次确认后才 SHALL 执行既有清数据动作并按当前 URL 重建浏览器页签。入口 SHALL 为固定命令面（不开放配置）；dev 魔法词入口 SHALL 保留不变。

#### Scenario: 两步确认执行

- **WHEN** 用户在 QuickOpen 选中「清空浏览器站点数据」并按 Enter，再按 Enter 确认
- **THEN** 应用 SHALL 清空浏览器站点数据并重建浏览器页签（页签保留、内容重载）

#### Scenario: 取消

- **WHEN** 确认态下用户按 Esc
- **THEN** SHALL 取消且不执行任何清空动作
