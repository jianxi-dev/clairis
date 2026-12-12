# browser-tab Specification

## Purpose

主窗口内嵌浏览器页签的能力规格：以 Tauri 子 webview 承载网页浏览（地址栏导航、导航栈、多页签与窗格布局、会话恢复），配套全局访问历史、页签休眠降级、下载落盘与外部 scheme 路由等周边能力。涉及 ⌘ 修饰键与子 webview UA 的行为以真机取证为准（WKWebView 差异在 headless 不复现）。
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

browser 页签工具栏 SHALL 提供后退、前进、刷新三个控件。后退 / 前进 SHALL 通过重放应用自建的导航栈实现（见 BR-7），栈为空方向按钮 SHALL 禁用；刷新 SHALL 重新加载当前 URL 且不改变导航栈。

#### Scenario: 后退与前进

- **WHEN** 用户浏览多页后点击后退再点击前进
- **THEN** 子 webview SHALL 依次回到上一页与前进到下一页，加载方式为按栈重放导航

#### Scenario: 刷新

- **WHEN** 用户点击刷新
- **THEN** 子 webview SHALL 重新加载当前 URL，导航栈与按钮态不变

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

### Requirement: BR-7 导航栈态与后退/前进按钮态

应用 SHALL 为每个 browser 页签维护自建导航栈（后退列表 / 当前 URL / 前进列表），记录点为主框架页面加载完成后的最终 URL（连续相同 URL 与刷新 SHALL 不重复入栈）。后退 / 前进动作 SHALL 通过重放自建栈实现（`browser_navigate`）。`browser://state` 事件 SHALL 携带 `can_go_back` 与 `can_go_forward`，工具栏后退 / 前进按钮 SHALL 据此启用或禁用。已知限制：重放式后退 SHALL 丢失 SPA 页内状态，应用 SHALL 在 design 文档记录该取舍。

#### Scenario: 按钮态随导航变化

- **WHEN** 用户在 browser 页签内连续浏览多个页面
- **THEN** 后退按钮 SHALL 启用、前进按钮 SHALL 禁用；后退一步后前进按钮 SHALL 启用

#### Scenario: 栈顶截断

- **WHEN** 用户后退后输入新网址导航
- **THEN** 原 forward 列表 SHALL 被截断，前进按钮 SHALL 禁用

#### Scenario: 刷新不入栈

- **WHEN** 用户对当前页连续刷新
- **THEN** 导航栈 SHALL 不产生新条目，按钮态不变

### Requirement: BR-8 全局访问历史（⌘Y）

应用 SHALL 维护跨页签的全局访问历史（URL、标题、访问时间），主框架页面加载完成后追加（连续重复去重，上限 500 条），并 SHALL 持久化到配置目录（`user/browser-history.json`）。应用 SHALL 提供 ⌘Y 快捷键打开全局历史对话框：支持按 URL / 标题搜索、点击在新建浏览器页签打开、删除单条、清空全部。`biaoyue:clear-data` 诊断入口 SHALL 连带清空该历史。

#### Scenario: 打开历史对话框并跳转

- **WHEN** 用户按 ⌘Y 打开历史对话框并点击一条历史记录
- **THEN** 应用 SHALL 新建 browser 页签并加载该 URL，历史条目的访问时间 SHALL 更新

#### Scenario: 历史持久化

- **WHEN** 用户浏览若干页面后重启应用再按 ⌘Y
- **THEN** 对话框 SHALL 显示重启前的历史记录

#### Scenario: 删除单条

- **WHEN** 用户在历史对话框中删除一条记录
- **THEN** 该记录 SHALL 从列表与持久化文件中移除，其余条目不受影响

### Requirement: BR-9 地址栏历史建议

browser 页签地址栏获得焦点且输入非空内容时，应用 SHALL 按输入匹配全局历史（URL 与标题子串），以建议列表形式展示（最多 8 条，第 0 行显示「Enter 将执行的动作」）；键盘上下键 SHALL 可在建议间移动，回车 SHALL 导航到选中建议或原输入。无匹配时 SHALL 不显示建议层。

#### Scenario: 输入命中历史

- **WHEN** 用户在地址栏输入已访问过的域名片段
- **THEN** 地址栏下方 SHALL 出现匹配的历史建议，Enter SHALL 导航到第 0 行所示目标

#### Scenario: 无匹配

- **WHEN** 用户输入的内容无任何历史匹配
- **THEN** SHALL 不出现建议层，回车按 BR-2 的 URL / 搜索语义执行

### Requirement: BR-10 浏览器页签会话恢复

应用重启恢复窗格布局时，browser 页签 SHALL 被识别并以「最后访问 URL」重建（新建 browser 页签并加载该 URL）；浏览器页签的导航栈 SHALL 不被恢复（恢复后后退不可用直至新导航）。URL 加载失败时页签 SHALL 保留并显示错误态，不得静默移除。

#### Scenario: 重启还原浏览器页签

- **WHEN** 用户打开 browser 页签浏览到某 URL 后重启应用
- **THEN** 该页签 SHALL 在原窗格位置恢复，加载最后访问的 URL

#### Scenario: 恢复的页签栈为空

- **WHEN** 重启恢复的 browser 页签刚加载完成
- **THEN** 后退 / 前进按钮 SHALL 均为禁用态

### Requirement: BR-11 外部 scheme 路由

子 webview 主框架或链接触发非 http(s) scheme 导航请求（如 `mailto:`、`tel:`）时，应用 SHALL 弹出确认提示，用户确认后 SHALL 交系统默认处理方式打开（复用系统浏览器打开通道）；`file:`、`javascript:`、`data:` 等危险 scheme SHALL 一律拒绝且不提供确认入口。子框架（iframe）发起的外部 scheme 请求 SHALL 不重复触发确认。

#### Scenario: mailto 链接确认后交系统

- **WHEN** 用户点击页面内 `mailto:` 链接并确认提示
- **THEN** 系统 SHALL 以默认邮件应用打开该地址，browser 页签当前页不变

#### Scenario: 危险 scheme 拒绝

- **WHEN** 页面尝试导航到 `file:///etc/passwd`
- **THEN** 应用 SHALL 拒绝该导航且不弹确认提示

### Requirement: BR-12 页签休眠（两级降级）

browser 页签进入隐藏态（切换走 / 全屏遮挡）时应用 SHALL 记录隐藏起始时间，并按两个阈值降级：① 隐藏超过阈值 A（默认 30 分钟）SHALL 注入 JS 暂停页内媒体与动画；② 隐藏超过阈值 B（默认 24 小时）SHALL 销毁子 webview，页签保留 URL、标题与自建导航栈，用户切回时 SHALL 以当前 URL 重建子 webview 并重放导航栈到当前页。阈值 A/B SHALL 为可配置项并给出默认值；休眠状态 SHALL 不影响页签数据（保存/序列化跳过 browser 页签的既有语义不变）。

#### Scenario: 长时间隐藏后暂停媒体

- **WHEN** browser 页签隐藏超过阈值 A
- **THEN** 该页签的页内视频/动画 SHALL 被暂停，页签与子 webview 保持存活

#### Scenario: 超长隐藏后销毁重建

- **WHEN** browser 页签隐藏超过阈值 B 后用户切回
- **THEN** 子 webview SHALL 被重建并加载休眠时的当前 URL，后退/前进按钮态与休眠前一致（栈重放）

#### Scenario: 阈值可配置

- **WHEN** 用户在配置文件中把阈值 B 调小
- **THEN** 休眠销毁 SHALL 按新阈值生效，非法阈值 SHALL 被校验拒绝并回落默认值

### Requirement: BR-13 下载处理

子 webview 触发文件下载时，应用 SHALL 将下载落盘到系统下载目录（默认保留站点建议的文件名），完成后 SHALL 给出成功/失败提示。下载 SHALL 不影响当前页导航状态。「保存位置对话框」列为后续增强（spike 结论：阻塞式对话框不可在主线程调用，异步方案待研究，见 design D3）。

#### Scenario: 下载到下载目录

- **WHEN** 用户点击页内下载链接
- **THEN** 文件 SHALL 落盘到系统下载目录，完成后应用 SHALL 提示下载结果

#### Scenario: 下载失败提示

- **WHEN** 下载过程失败
- **THEN** 应用 SHALL 给出失败提示，当前页保持不变
