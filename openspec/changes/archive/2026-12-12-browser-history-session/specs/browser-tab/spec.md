# browser-tab Specification — Delta（browser-history-session）

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: BR-3 前进后退刷新

browser 页签工具栏 SHALL 提供后退、前进、刷新三个控件。后退 / 前进 SHALL 通过重放应用自建的导航栈实现（见 BR-7），栈为空方向按钮 SHALL 禁用；刷新 SHALL 重新加载当前 URL 且不改变导航栈。

#### Scenario: 后退与前进

- **WHEN** 用户浏览多页后点击后退再点击前进
- **THEN** 子 webview SHALL 依次回到上一页与前进到下一页，加载方式为按栈重放导航

#### Scenario: 刷新

- **WHEN** 用户点击刷新
- **THEN** 子 webview SHALL 重新加载当前 URL，导航栈与按钮态不变
