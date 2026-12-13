# browser-tab Specification — Delta（browser-batch7-startpage）

## ADDED Requirements

### Requirement: BR-21 初始页

新建浏览器页签（未指定 URL 且配置未设默认主页）SHALL 显示应用内初始页而非加载任何网址：初始页 SHALL 含搜索框（提交后以默认搜索引擎导航）、常用站点区（全局访问历史按最近去重的前 8 个站点，点击直接导航）与设置入口。初始页状态 SHALL NOT 产生历史记录。当配置了默认主页（`browserHome`）时，新建浏览器页签 SHALL 直接加载该地址而不显示初始页。初始页页签 SHALL 在首次导航时才创建子 webview。

#### Scenario: 新页签显示初始页

- **WHEN** 用户新建浏览器页签且未配置默认主页
- **THEN** 页签 SHALL 显示初始页（搜索框/常用站点/设置入口），地址栏为空，且不创建子 webview、不产生历史记录

#### Scenario: 初始页搜索直达

- **WHEN** 用户在初始页搜索框输入关键词并提交
- **THEN** 页签 SHALL 以默认搜索引擎导航到搜索结果页

#### Scenario: 常用站点直达

- **WHEN** 用户点击初始页常用站点区中某一站点
- **THEN** 页签 SHALL 直接导航到该站点地址

#### Scenario: 默认主页直达

- **WHEN** 配置了 `browserHome` 为某 URL 且用户新建浏览器页签
- **THEN** 页签 SHALL 直接加载该 URL 而不显示初始页

### Requirement: BR-22 浏览器设置

应用 SHALL 提供浏览器设置入口（工具栏齿轮按钮与 QuickOpen「浏览器设置」命令双入口），打开模态设置面板；面板打开期间 SHALL 抑制子 webview（页面暂隐），关闭 SHALL 恢复。首版设置项 SHALL 为默认主页：设为空 SHALL 表示新建页签显示初始页，设为合法 URL SHALL 表示新建页签直达该主页；非法 URL SHALL 被拒绝保存。设置 SHALL 写入 config `browserHome` 并即时生效。

#### Scenario: 打开设置面板

- **WHEN** 用户点击浏览器工具栏齿轮按钮或 QuickOpen「浏览器设置」命令
- **THEN** 模态设置面板 SHALL 打开，浏览器页签 SHALL 显示初始页或设置期间暂隐子 webview，关闭面板 SHALL 恢复

#### Scenario: 设置默认主页

- **WHEN** 用户在面板中输入合法 URL 并保存
- **THEN** config `browserHome` SHALL 更新且即时生效（下一张新建页签直达该 URL）

#### Scenario: 清空默认主页

- **WHEN** 用户清空默认主页输入并保存
- **THEN** 新建页签 SHALL 回到显示初始页

#### Scenario: 非法 URL 拒绝

- **WHEN** 用户输入非 URL 文本并保存
- **THEN** 面板 SHALL 提示无效且不写入 config
