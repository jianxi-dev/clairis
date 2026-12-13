# 验收锚点 — browser-batch5-navigation

## R-1 BR-16 链接路由策略

target=_blank/window.open 按 `browserLinkRouting.policy` 路由：默认 new-tab 新页签打开且当前页签不变；current-tab 回退现状；非法值回落默认；双通道（页面级拦截 + 原生 popup）同策略。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 策略②新页签打开 | 策略 new-tab 下 window.open/target=_blank 触发后页签数恰好 +1（不双开）且新页签 URL = 目标 URL，原页签 URL 不变 | 决策#D1（单通道化修订，2026-12-13 晨测） |
| A-1.2 | state-machine | 策略①回退现状 | 策略 current-tab 下同动作切换到 browser_navigate（当前页签导航），页签数 = 原值不变 | 决策#D1（现状行为） |
| A-1.3 | exact | 策略可配置与回落 | policy 设为 "current-tab" 生效；设为 "bogus" 校验拒绝并回落 "new-tab" | 决策#D1（validate_config 枚举） |
| A-1.4 | state-machine | 原生 popup 同策略 | on_new_window 在策略②下切换到新页签事件路径；"about:"/"blob:" scheme 仍纯 Deny 不路由 | 一手观察：browser_cmd.rs 现有 popup 处理（2026-12-12 quiet.md 实测语义） |

## R-2 BR-17 地址栏输入建议与地址显示

行内补全（历史前缀候选，Tab 接受）、已开页签切换提示（命中建议行，选中聚焦不新建）、地址显示策略（非聚焦去 https:// 前缀，公网 http 恒完整 + 警示）。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 行内补全显示 | 输入为某历史 URL 前缀（或裸词命中 host 前缀）时幽灵文字显示候选后缀；输入与候选全等时后缀长度 = 0（不显示） | 决策#D2（inlineCompletion 纯函数，2026-12-13 裸词修订） |
| A-2.2 | state-machine | Tab 接受补全 | 按 Tab 后输入值切换到完整候选 URL | 决策#D2（Tab 回填） |
| A-2.3 | state-machine | 切页签提示 | 输入命中已开 browser 页签 URL（去尾部斜杠）时建议区出现 "切换到已开页签" 行，选中后该页签获得焦点且页签数不变 | 决策#D2（matchingOpenTab + focusTab） |
| A-2.4 | exact | 非聚焦隐藏前缀 | 非聚焦且 https 时输入框显示值不含 "https://" 前缀且等于去前缀 URL；聚焦时显示完整 URL | 决策#D3（displayAddress） |
| A-2.5 | exact | 公网 http 警示 | 公网 http 站点非聚焦时输入框显示值含 "http://" 前缀且带警示色档；localhost 不触发警示 | 决策#D3（displayAddress + 语义 token） |
