# 验收锚点 — browser-batch6-polish

## R-1 BR-18 站点图标

Rust 拉 `<host>/favicon.ico` 落盘缓存（host 小写归一键），data URL 返回前端；页签/历史/地址栏建议三处显示，失败回落 globe；异步后到后绘不阻塞导航。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 页签显示站点图标 | mock browser_favicon 返回 dataUrl 后页签条该页签图标切换到 img 元素（dataUrl 缺失时恢复 globe） | 决策#D1（三处消费） |
| A-1.2 | state-machine | 历史对话框消费 | 图标可用时历史条目图标切换到 img 元素（缺失时恢复 globe） | 决策#D1（三处消费） |
| A-1.3 | state-machine | 地址栏建议行消费 | 建议行图标切换到 favicon img；无 dataUrl 时恢复 globe | 决策#D1（三处消费） |
| A-1.4 | exact | 失败回落与会话缓存 | 命令返回 null 后同类请求调用数 = 0（会话内缓存失败态），页面恢复 globe | 决策#D1（失败态缓存） |
| A-1.5 | exact | 缓存命中不联网 | 缓存文件存在时命令直接返回（HTTP 请求数 = 0，用例断言） | 决策#D1（写前查缓存） |

## R-2 BR-19 清站点数据入口

QuickOpen「清空浏览器站点数据」命令两步确认：选中 Enter → 确认态；再 Enter 执行（清数据 + browser 页签重建 + 提示）；Esc/输入变化取消零动作。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 两步确认执行 | 选中命令按 Enter 后切换到确认提示行；再按 Enter 后 clear 调用数变为 1 且 QuickOpen 恢复关闭态 | 决策#D2（QuickOpen 内两步） |
| A-2.2 | state-machine | 取消零动作 | 确认态按 Esc 后确认提示消失且 clear 调用数 = 0 | 决策#D2（状态机） |
| A-2.3 | exact | 页签重建 | 执行后已创建 browser 页签切换到销毁态（收 browser_close 调用），切回时按原 URL 恢复重建 | 一手观察：dev 魔法词同款链路（BrowserView.tsx） |
| A-2.4 | exact | 结果提示 | 执行后出现 "清空" 结果提示文案 | 决策#D2（notifyApp） |
