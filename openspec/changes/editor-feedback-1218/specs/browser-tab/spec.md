## ADDED Requirements

### Requirement: 滚动出界不露黑底

浏览器页签与预览页签的滚动容器 SHALL 设置 `overscroll-behavior` 使滚动出界（rubber-band）时呈现应用主题底色；`html/body` SHALL 铺主题底色（`var(--app-bg)`）兜底。滚动到顶 / 底继续滚动时 SHALL NOT 露出黑色或与主题不符的裸底色区域。本条属 WKWebView 平台特性，e2e 仅作防退化守卫（容器属性断言），真机表现需人工确认。

#### Scenario: 预览页签滚动出界属性就位

- **WHEN** 用户打开 MD 文档预览页签并滚动到顶部 / 底部继续滚动
- **THEN** 滚动容器 SHALL 带 `overscroll-behavior: contain`（或等效约束），文档容器 SHALL NOT 露出黑色裸底

#### Scenario: html/body 底色兜底

- **WHEN** 任意滚动容器发生出界回弹
- **THEN** 其下层可见底色 SHALL 为应用主题底色，SHALL NOT 为黑色
