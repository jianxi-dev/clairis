# browser-tab Specification — Delta（browser-batch5-navigation）

## ADDED Requirements

### Requirement: BR-16 链接路由策略

子 webview 内 target=_blank 链接与 window.open 的导航请求 SHALL 按 `browserLinkRouting.policy` 路由：策略为 new-tab（默认）SHALL 新建浏览器页签加载目标 URL 并保持当前页签不变；策略为 current-tab SHALL 保持现状（当前页签内导航）。策略 SHALL 为可配置项并给出默认值；非法值 SHALL 被校验拒绝并回落默认。原生 popup 请求（on_new_window）与页面级拦截 SHALL 采用同一策略。

#### Scenario: 默认策略新页签打开

- **WHEN** 策略为 new-tab 且用户点击 target=_blank 链接
- **THEN** 应用 SHALL 新建浏览器页签加载该链接，当前页签 URL 不变

#### Scenario: 策略回退当前页签

- **WHEN** 策略为 current-tab 且用户点击 target=_blank 链接
- **THEN** 当前页签 SHALL 直接导航到该链接（现状行为）

#### Scenario: 策略可配置

- **WHEN** 用户在配置文件中把 policy 设为 current-tab
- **THEN** 路由 SHALL 即按 current-tab 生效，非法值 SHALL 被校验拒绝并回落 new-tab

### Requirement: BR-17 地址栏输入建议与地址显示

地址栏输入时 SHALL 基于全局访问历史（BR-8）对输入做行内补全：补全候选以幽灵文字显示在输入后，Tab 键 SHALL 接受补全；无候选时不显示。输入内容命中已打开的浏览器页签 URL 时，地址栏建议区 SHALL 出现「切换到已开页签」行（含页签标题），选中 SHALL 聚焦该页签且不新建页签。地址栏 SHALL 按显示策略呈现：非聚焦时隐藏 `https://` 前缀、聚焦时显示完整 URL；公网 http 站点 SHALL 保留 `http://` scheme 并以警示样式显示（无论聚焦与否）。

#### Scenario: 行内补全与 Tab 接受

- **WHEN** 用户输入的历史 URL 存在唯一前缀匹配（如输入 `git` 命中 `github.com/...`）
- **THEN** 输入框 SHALL 以幽灵文字显示补全后缀，按 Tab 后输入值 SHALL 变为完整候选

#### Scenario: 命中已开页签提示切换

- **WHEN** 用户输入的 URL 与某个已打开的浏览器页签一致（忽略尾部斜杠）
- **THEN** 建议区 SHALL 出现「切换到已开页签」行，选中后 SHALL 聚焦该页签且不新建页签

#### Scenario: 地址显示策略

- **WHEN** 地址栏非聚焦且当前 URL 为 https
- **THEN** 地址栏 SHALL 显示去掉 `https://` 前缀的 URL；聚焦时 SHALL 显示完整 URL

#### Scenario: 公网 http 警示

- **WHEN** 当前 URL 为公网 http 站点
- **THEN** 地址栏 SHALL 保留 `http://` scheme 并以警示样式显示
