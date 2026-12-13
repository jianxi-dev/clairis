# browser-tab Specification — Delta（browser-batch4-page-interaction）

## ADDED Requirements

### Requirement: BR-14 页内查找

browser 页签激活时按 ⌘F SHALL 打开页内查找条（而非编辑器搜索浮窗）；编辑器页签 ⌘F 行为不变。用户输入关键词后，应用 SHALL 通过注入桥把关键词下发到子 webview，页内匹配 SHALL 被高亮显示并给出匹配计数；Enter / Shift+Enter SHALL 在匹配间向后/向前跳转并滚动到当前匹配；Esc 或关闭查找条 SHALL 清除全部高亮。大文档场景 SHALL 限制同时渲染的高亮节点数以保证可用性（具体上限见 design）。查找 SHALL 不修改页面内容语义（仅叠加展示层标记）且不影响页签导航状态。

#### Scenario: browser 页签内 ⌘F 打开查找

- **WHEN** 用户在 browser 页签按 ⌘F
- **THEN** 页内查找条 SHALL 出现，编辑器搜索浮窗 SHALL 不弹出

#### Scenario: 高亮与计数

- **WHEN** 用户在查找条输入关键词
- **THEN** 页内所有匹配 SHALL 被高亮，查找条 SHALL 显示「当前/总数」计数

#### Scenario: 逐个跳转

- **WHEN** 用户按 Enter（或 Shift+Enter）
- **THEN** 当前匹配 SHALL 向后（或向前）切换，页面 SHALL 滚动到该匹配处，计数 SHALL 同步更新

#### Scenario: 关闭清除

- **WHEN** 用户按 Esc 或关闭查找条
- **THEN** 页内高亮 SHALL 全部清除，页面恢复原状

### Requirement: BR-15 右键菜单

用户在子 webview 页面内右键时，应用 SHALL 阻止系统默认菜单并以自绘菜单替代；菜单按右键目标展示动作集：链接目标（新页签打开、复制链接地址）、图片（复制图片地址）、选中文本（复制选区）、无目标（后退、前进、刷新）。点击动作 SHALL 通过 eval 通道回传 guest 执行或在应用内执行（新页签打开走 `newBrowserTab`）；执行后菜单 SHALL 关闭且页面状态不被破坏。右键目标元数据 SHALL 由注入桥采集（`contextmenu` 事件 + linkUrl/imgSrc/选区文本）。

#### Scenario: 右键链接

- **WHEN** 用户在页面链接上右键
- **THEN** 自绘菜单 SHALL 出现并提供「新页签打开」「复制链接地址」，系统默认菜单 SHALL 不出现

#### Scenario: 新页签打开

- **WHEN** 用户点击「新页签打开」
- **THEN** 应用 SHALL 新建一个浏览器页签并加载该链接，原页签状态不变

#### Scenario: 复制图片地址

- **WHEN** 用户在图片上右键并点击「复制图片地址」
- **THEN** 图片 src SHALL 写入剪贴板

#### Scenario: 无目标右键

- **WHEN** 用户在页面空白处右键
- **THEN** 自绘菜单 SHALL 出现并提供「后退」「前进」「刷新」，动作按当前栈态可用性置灰
