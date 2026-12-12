# browser-batch5-navigation — Tasks

> 垂直切片：3 张功能票（1.1/2.1/3.1）+ 收口段（不拆票）。
> 票间无硬依赖（策略化独立；两张地址栏票同面不同功能，可并行）。
> QG-3 接线归属见各票步骤末行；三票均用户可见。

## 1. 票 1.1 · BR-16 link routing 策略可配（blocked by 无）

- [x] 1.1 路由策略：config 字段 + guest 拦截经桥上报 + on_new_window 分流 + 前端新页签
  - Rust：config.rs `browserLinkRouting.policy`（枚举校验/缺省回落 new-tab）+ validate_config 单测；LINK_ROUTING_JS 改造（拦截后 `__biaoyueBridge.post('linkroute',{url})`，不再直接 location.href）；on_navigation 消费 'linkroute' 按策略（current-tab → eval 延迟跳转 / new-tab → emit `browser://linkroute`）；on_new_window 同策略分流（about:/blob: 纯 Deny 不变）+ 分流纯函数单测
  - 前端：BrowserView.tsx 监听 `browser://linkroute` → `newBrowserTab(url)`；useConfig 桥接核对
  - 测试：vitest 桥接 + e2e（策略②：window.open → 新页签且 browser_open 带目标 URL；策略①：→ browser_navigate）
  - 真机验收项：真实站点 _blank 链接、OAuth 流程页签承载
  - 接线归属：策略读取（Rust config 快照）与事件 emit 在本票接线（browser_cmd.rs）；前端消费挂 BrowserView.tsx

## 2. 票 2.1 · BR-17 地址栏输入建议：行内补全 + 已开页签切换提示（blocked by 无）

- [x] 2.1 行内补全（幽灵文字 + Tab 接受）与切页签提示行
  - 纯函数：browserHost.ts `inlineCompletion(input, history)`（前缀匹配、全等不补全）+ `matchingOpenTab(input, tabs)`（归一化比对）+ 单测
  - UI：幽灵文字叠加渲染 + Tab 回填；建议区「切换到已开页签：<标题>」行（选中聚焦既有页签，不新建不导航）
  - 测试：vitest 纯函数 + e2e（补全显示/Tab 接受/切页签行选中聚焦）
  - 真机验收项：补全手感（并入批收口）
  - 接线归属：建议区在 BrowserView.tsx 既有 suggestions 容器内扩展，无新导出

## 3. 票 3.1 · BR-17 地址显示策略：非聚焦隐藏 https:// + 公网 http 警示（blocked by 无）

- [x] 3.1 地址显示形态
  - 纯函数：browserHost.ts `displayAddress(url, focused)`（https 非聚焦去前缀 / 聚焦完整 / 公网 http 恒完整）+ 单测；localhost/127.0.0.1 不视为公网
  - UI：输入框展示层裁剪（内部状态 url 不变，聚焦即完整值）；http 警示色档（琥珀，语义 token）
  - 测试：vitest 纯函数 + e2e（非聚焦显示/聚焦恢复/http 警示形态）
  - 真机验收项：警示色可辨性（并入批收口）
  - 接线归属：地址栏 input 展示在 BrowserView.tsx，无新导出

## 4. 收口（不拆票）

- [x] 4.1 verify.sh 改由分票门禁覆盖（四件套 + 新增 e2e 全绿）；整仓 verify 存量失败归属核对沿用批四豁免记录（browser-native-overlays validate / 图标孤儿 / 表面常量 / eslint warning 预算均非本批引入）
- 4.2 真机验收：策略②真实 _blank 链接 + OAuth 页签承载 + 补全手感 + http 警示可辨（用户回贴日志）
- 4.3 `/opsx-archive` 归档 + requirements-status.md BR-16/17 回填
