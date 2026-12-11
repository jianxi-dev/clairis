# browser-tab Specification

## Purpose
TBD - created by archiving change browser-in-tab. Update Purpose after archive.
## Requirements
### Requirement: BR-1 新建浏览器页签

应用 SHALL 提供入口（QuickOpen 命令「新建浏览器页签」与 ⌘⌥T / Ctrl+Alt+T 快捷键）在当前窗格新建 `browser` 页签；新页签 SHALL 加载默认起始页 URL，并在页签栏以 globe 图标与网页标题显示。⌘T 已被「新页签」（新建文档）占用，故浏览器另取 ⌘⌥T，不改动既有键位。

#### Scenario: QuickOpen 新建

- **WHEN** 用户打开 QuickOpen 并执行「新建浏览器页签」命令
- **THEN** 当前窗格 SHALL 新增一个 browser 页签并激活，加载默认起始页

#### Scenario: 快捷键新建

- **WHEN** 用户按 ⌘⌥T（macOS）/ Ctrl+Alt+T（其它平台）
- **THEN** SHALL 新建一个 browser 页签并加载默认起始页

### Requirement: BR-2 地址栏导航

browser 页签 SHALL 显示地址栏；用户输入网址或搜索词回车后，应用 SHALL 导航到对应目标：合法 http(s) URL 直接加载，非 URL 文本用默认搜索引擎搜索。地址栏 SHALL 反映当前页 URL。

#### Scenario: 输入 URL 导航

- **WHEN** 用户在地址栏输入 `https://example.com` 并回车
- **THEN** 当前 browser 页签 SHALL 加载该网址，地址栏显示该 URL

#### Scenario: 输入搜索词

- **WHEN** 用户在地址栏输入非 URL 文本并回车
- **THEN** 应用 SHALL 用默认搜索引擎搜索该文本并在当前页签加载结果

### Requirement: BR-3 前进后退刷新

browser 页签工具栏 SHALL 提供后退、前进、刷新三个控件，分别 SHALL 触发当前子 webview 的后退、前进、重载。

#### Scenario: 后退与前进

- **WHEN** 用户浏览多页后点击后退再点击前进
- **THEN** 子 webview SHALL 依次返回上一页与前进到下一页

#### Scenario: 刷新

- **WHEN** 用户点击刷新
- **THEN** 子 webview SHALL 重新加载当前 URL

### Requirement: BR-4 bounds 同步与可见性

原生子 webview SHALL 与 browser 页签占位区对齐：当页签切换、分屏拖动、窗口 resize、进入/退出全屏时，子 webview 的 bounds SHALL 跟随占位区矩形更新。非激活的 browser 页签 SHALL 隐藏其子 webview（不销毁）；占位区尺寸为零时子 webview SHALL 不可见。

#### Scenario: 切换页签隐藏

- **WHEN** 用户从 browser 页签切换到其它页签
- **THEN** 该 browser 页签的子 webview SHALL 被隐藏且不再显示，切换回来时 SHALL 重新显示并保持原页面

#### Scenario: resize 跟随

- **WHEN** 用户调整窗口大小或拖动分屏分隔线
- **THEN** 子 webview 的 bounds SHALL 与占位区新矩形一致，无残留或错位

### Requirement: BR-5 关闭销毁

关闭 browser 页签时 SHALL 销毁对应的原生子 webview 并释放资源。

#### Scenario: 关闭浏览器页签

- **WHEN** 用户关闭一个 browser 页签
- **THEN** 对应子 webview SHALL 被关闭，无遗留原生视图

### Requirement: BR-6 URL 白名单

browser 页签 SHALL 仅接受 http/https 协议网址；file、javascript、data 等非 http(s) 协议 SHALL 被拒绝且不加载。

#### Scenario: 拒绝危险协议

- **WHEN** 用户尝试在地址栏导航 `file:///etc/passwd` 或 `javascript:alert(1)`
- **THEN** 应用 SHALL 拒绝该导航并显示错误提示，子 webview 不加载该地址

