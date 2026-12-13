# 验收锚点 — browser-batch7-startpage

## R-1 BR-21 初始页

新建浏览器页签（无 browserHome 配置）显示应用内初始页（搜索框/常用站点/设置入口），无子 webview、无历史记录；搜索与站点直达；browserHome 配置后新建直达。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 新页签显示初始页 | 新建后 "browser-start-page" 可见、browser_open 调用数 = 0、地址栏值为 "" | 决策#D1（空 path 语义） |
| A-1.2 | state-machine | 初始页搜索直达 | 搜索框提交 "测试" 后 browser_navigate args.url 切换到 "bing.com/search?q=" 形态（含 encodeURIComponent 结果） | 决策#D1（searchUrl 复用） |
| A-1.3 | state-machine | 常用站点直达 | 点击常用站点格后 browser_navigate 调用 args.url = "https://example.com/docs"（top 站点） | 决策#D1（historyTopSites） |
| A-1.4 | state-machine | 主页直达 | config browserHome = "https://home.example.com" 后新建页签：browser_open args.url = "https://home.example.com" 且初始页节点数 = 0 | 决策#D1（browserHome 优先） |

## R-2 BR-22 浏览器设置

工具栏齿轮 + QuickOpen 双入口打开模态设置面板；默认主页写回 config 即时生效；非法 URL 拒绝；关闭恢复子 webview。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 双入口打开面板 | 点齿轮或执行 QuickOpen 命令后 "browser-settings-panel" 可见 | 决策#D2（模态 + 抑制） |
| A-2.2 | state-machine | 写回生效 | 面板保存 "https://home.example.com" 后设置保存调用数 = 1，下一张新建页签 browser_open args.url = "https://home.example.com" | 决策#D2（即时生效） |
| A-2.3 | state-machine | 清空回初始页 | 清空保存后新建页签切回初始页态（"browser-start-page" 可见） | 决策#D2（空 = 初始页） |
| A-2.4 | exact | 非法 URL 拒绝 | 输入 "not a url" 保存后面板出现 "无效" 提示且 config 写调用数 = 0 | 决策#D2（行内校验） |
