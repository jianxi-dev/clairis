# 验收锚点 — browser-batch4-page-interaction

## R-1 BR-14 页内查找

browser 页签内 ⌘F 打开页内查找条（编辑器搜索浮窗不弹）；输入即高亮+计数；Enter/Shift+Enter 逐个跳转；Esc/关闭清除高亮；大文档渲染上限（design D2：500 高亮节点）。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | ⌘F 按 fileKind 分流 | browser 页签按 ⌘F 后查找条可见且编辑器搜索浮窗（SearchReplacePanel）不可见；切回编辑器页签按 ⌘F 后 SearchReplacePanel 恢复可见 | 决策#D2（分流不改键位注册） |
| A-1.2 | exact | 输入关键词出高亮与计数 | 查找条计数文本为 "1/N"（N=桥回传 total）且 CSS.highlights 含 "biaoyue-find" 注册（匹配数 ≤500 时） | 决策#D2（Custom Highlight API，2026-12-13 修订） |
| A-1.3 | state-machine | 逐个跳转 | 按 Enter 或点「下一个」按钮后查找条当前序号 +1 且 "biaoyue-find-active" 层切换到新当前 Range，页面滚动到该匹配处；Shift+Enter / 「上一个」反向 | 决策#D2（goto 动作 + 2026-12-13 晨测反馈按钮） |
| A-1.4 | exact | 关闭清除 | 关闭后 CSS.highlights 不含 "biaoyue-find"/"biaoyue-find-active" 注册，计数复位 "0/0"，DOM 标记节点数 = 0（API 零 DOM 变更，本就无节点） | 决策#D2（delete 注册，2026-12-13 修订） |
| A-1.5 | exact | 大文档渲染上限 | 匹配数 > 500 时批量层 Range 数 = 500 且计数仍显示真实总数，active 层恒渲染（跳转可用） | 决策#D2（虚拟化上限，2026-12-13 修订） |

## R-2 BR-15 右键菜单

guest 内右键 preventDefault 系统菜单，主 webview 自绘菜单按目标出动作集；动作经既有命令/eval 执行后菜单关闭、页面状态不破坏。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 链接上右键出菜单 | 桥 context 消息（linkUrl 非空）到达后自绘菜单可见且含 "新页签打开" 与 "复制链接地址" 两项 | 决策#D3（采集→自绘） |
| A-2.2 | exact | 新页签打开动作 | 点击后页签条新增 1 个 browser 页签且其 URL 等于 linkUrl，原页签 URL 不变 | 一手观察：newBrowserTab 前端现成（stores/index.ts） |
| A-2.3 | exact | 复制图片地址 | 点击后剪贴板文本严格等于 "imgSrc" 原值 | 决策#D3（前端剪贴板） |
| A-2.4 | state-machine | 空白右键动作置灰 | 无目标 context 到达后菜单含后退/前进/刷新；栈底态时 "前进" 项计算样式切换到置灰档 | 一手观察：BR-7 栈态（browser_cmd.rs 自建栈） |
| A-2.5 | exact | 菜单关闭无残留 | 动作执行或点击外部后菜单节点从 DOM 移除（残留节点数 = 0） | 决策#D4（createPortal 逃逸） |
