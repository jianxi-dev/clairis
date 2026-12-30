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

### Requirement: BR-18 站点图标

应用 SHALL 为 http(s) 站点拉取站点图标（`<host>/favicon.ico`，Rust 侧直取，5 秒超时 / 1MB 大小上限）并落盘缓存（缓存键为小写化 host）；页签条 browser 页签、全局历史对话框条目、地址栏建议行 SHALL 显示站点图标，拉取失败或无缓存 SHALL 回落 globe 占位图标。站点图标 SHALL 不阻塞导航与页签操作（异步加载，后到后绘）。缓存 SHALL 不被实现流程篡改（写前先查缓存，命中不发起网络请求）。

#### Scenario: 页签显示站点图标

- **WHEN** 某 browser 页签的站点图标拉取成功
- **THEN** 页签条该页签 SHALL 显示站点图标而非 globe 占位

#### Scenario: 历史与地址栏建议消费

- **WHEN** 全局历史对话框或地址栏建议行展示 http(s) 条目且图标可用
- **THEN** 对应条目 SHALL 显示站点图标；不可用时 SHALL 显示 globe 占位

#### Scenario: 失败回落

- **WHEN** 站点图标拉取失败（超时/超限/非图响应）
- **THEN** 相关位置 SHALL 回落 globe 占位，且 SHALL 不重复发起拉取（前端会话内缓存失败态）

### Requirement: BR-19 清站点数据入口

QuickOpen SHALL 提供「清空浏览器站点数据」命令；选中后 SHALL 进入确认态（命令行提示再按 Enter 执行、Esc 取消），二次确认后才 SHALL 执行既有清数据动作并按当前 URL 重建浏览器页签。入口 SHALL 为固定命令面（不开放配置）；dev 魔法词入口 SHALL 保留不变。

#### Scenario: 两步确认执行

- **WHEN** 用户在 QuickOpen 选中「清空浏览器站点数据」并按 Enter，再按 Enter 确认
- **THEN** 应用 SHALL 清空浏览器站点数据并重建浏览器页签（页签保留、内容重载）

#### Scenario: 取消

- **WHEN** 确认态下用户按 Esc
- **THEN** SHALL 取消且不执行任何清空动作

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

### Requirement: BR-26 浏览器弹层层级下沉（方案 A）

浏览器页签激活时 SHALL 启用层级下沉：子 webview 反转到主 webview 之下（NSWindowBelow 重挂载，不产生无窗中间态），主窗口透明化（opaque=false + clearColor + 主 webview drawsBackground 关 + DOM 沿占位区祖先链透明），使 DOM 层弹层——页签信息窗、地址栏建议、页内查找条、外部 scheme 确认条、状态栏/主题菜单/宽度面板/QuickOpen 等悬浮浮层——SHALL 显示在网页之上且可交互。指针路由 SHALL 由 hitTest 挖除承载（挖除区=占位区 rect，坐标系须做 superview→视口转换），配两级豁免：全局失效式（临时弹层打开期间挖除整体停用）与区域豁免（常驻/portal 浮层登记自身 rect，rect 内不挖除）。切走页签或关闭全部下沉页签 SHALL 恢复窗口不透明与标准背景色；关闭页签 SHALL 先以 WKWebView SPI `_close` 拆除页面（wry Drop 对 WKWebView 故意 retain 永不释放，仅 removeFromSuperview 停不了媒体）再销毁。诊断开关：`BIAOYUE_NO_SWIZZLE=1`（跳过挖除）、`VITE_BIAOYUE_NO_TRANSPARENT=1`（跳过前端透明链）。

#### Scenario: 弹层显示在网页之上且可交互

- **WHEN** 浏览器页签激活（网页下沉）且用户打开任一已接弹层（信息窗/地址栏建议/查找条/状态栏菜单等）
- **THEN** 弹层 SHALL 完整显示在网页之上且点击/输入可交互，网页其余区域保持直连可点

#### Scenario: 切页签恢复不透明

- **WHEN** 用户从浏览器页签切到文档页签
- **THEN** 窗口 SHALL 恢复不透明与标准背景色，文档页签显示正常无透明残留

#### Scenario: 关闭播放中的媒体页签

- **WHEN** 用户关闭正在播放音频/视频的浏览器页签
- **THEN** 页面 SHALL 被同步拆除，声音 SHALL 立即停止，且窗口无层级闪动

### Requirement: 滚动出界不露黑底

浏览器页签与预览页签的滚动容器 SHALL 设置 `overscroll-behavior` 使滚动出界（rubber-band）时呈现应用主题底色；`html/body` SHALL 铺主题底色（`var(--app-bg)`）兜底。滚动到顶 / 底继续滚动时 SHALL NOT 露出黑色或与主题不符的裸底色区域。本条属 WKWebView 平台特性，e2e 仅作防退化守卫（容器属性断言），真机表现需人工确认。

#### Scenario: 预览页签滚动出界属性就位

- **WHEN** 用户打开 MD 文档预览页签并滚动到顶部 / 底部继续滚动
- **THEN** 滚动容器 SHALL 带 `overscroll-behavior: contain`（或等效约束），文档容器 SHALL NOT 露出黑色裸底

#### Scenario: html/body 底色兜底

- **WHEN** 任意滚动容器发生出界回弹
- **THEN** 其下层可见底色 SHALL 为应用主题底色，SHALL NOT 为黑色

### Requirement: 浏览器只读提取桥（browser_extract）

浏览器页签 SHALL 提供 host↔guest 请求-响应提取桥：宿主经 `webview.eval` 下发带 `requestId` 的提取脚本，guest 经 `window.__biaoyueBridge.post('extract', {requestId, ok, ...})` 回传，Rust 侧按 `requestId` 关联 pending 表并做超时；命令 `browser_extract(tabId, mode, offset?, limit?)` SHALL 支持 `selection` 与 `page` 两模式并校验 `tabId` / `mode`：`selection` SHALL 返回 `{text, rect:{x,y,w,h}, title, url}`；`page` SHALL 返回 Readability 风格正文块 `{blocks:[{id, kind, text, headingPath?}], quality:0..1, gaps:[...], totalBlocks, offset, returned}`（跳过 `script` / `style` / `noscript` / `nav` / `footer` 与隐藏节点；块 id 为全页全局序号 `b-<n>`，从 1 起；`offset` 为 0 基起始块下标、缺省 0 且 SHALL 钳制到 `[0, totalBlocks]`；`limit` 缺省 12 且 SHALL 钳制到 1..=12；`blocks` SHALL 为全量块 `[offset, offset+limit)` 窗口，`totalBlocks` 为窗口前全量块数，`returned` 为窗口内块数；窗口外块 SHALL NOT 进入 guest 回传负载；`selection` 模式 SHALL 忽略 `offset` / `limit`），`gaps` SHALL 显式诊断 iframe / Shadow DOM / CSP 限制，且当请求 `offset` 大于 0 且 `offset ≥ totalBlocks` 时 SHALL 追加 `offset:` 缺口说明。提取负载 SHALL ≤ `BRIDGE_PAYLOAD_MAX`（64KB = 65536 字节）——约束对象为窗口化后的回传负载；超限 SHALL 按 UTF-8 边界截断并在 `gaps` 记 `truncated`；未知 `mode` 或未知 / 未授权 `tabId` SHALL 返回结构化校验错误且读取页面数 = 0。首版 SHALL NOT 提供 `source` 源码模式、无障碍树与截图 OCR；提取 SHALL NOT 读取 cookie / keyring、SHALL NOT 写入源目录或索引。

#### Scenario: selection 返回选区与几何

- **WHEN** 在浏览器页签选中一段文本并调用 `browser_extract(tabId, "selection")`
- **THEN** 结果 SHALL 含 `text` / `rect` / `title` / `url` 4 项，`rect` SHALL 含 `x` / `y` / `w` / `h` 4 键；选区为空时 SHALL 返回 `ok:false` 结构化错误

#### Scenario: page 返回正文块与缺口

- **WHEN** 对含正文段落、导航栏与 `script` 的页面调用 `browser_extract(tabId, "page")`
- **THEN** 结果 SHALL 含 `blocks` / `quality` / `gaps`，`blocks` 数组长度 ≥1 且块 id 形如 `b-<n>`，`quality` ∈ [0, 1]；页面含 iframe 时 `gaps` 数组长度 ≥1 且含 iframe 诊断

#### Scenario: 未知模式与页签被拒

- **WHEN** 调用 `browser_extract(tabId, "source")` 或传入未知 / 未授权 `tabId`
- **THEN** 系统 SHALL 返回校验错误 1 条，读取页面数 = 0，且不发起任何 guest 提取脚本

#### Scenario: 负载超限截断

- **WHEN** 提取结果序列化字节数超过 65536
- **THEN** 返回负载字节数 SHALL ≤ 65536，`gaps` SHALL 含 `truncated` 且截断标识数 ≥1，前缀文本按 UTF-8 边界保留

#### Scenario: page 按窗口切块

- **WHEN** 对含 20 个正文块的页面调用 `browser_extract(tabId, "page", 10, 5)`
- **THEN** `blocks` SHALL 长度 = 5、id 依序为 `b-11`…`b-15`，`totalBlocks` = 20、`offset` = 10、`returned` = 5，且 guest 回传负载只含该窗口块（序列化 ≤ 65536 字节）

#### Scenario: 窗口越界与 selection 忽略窗口参数

- **WHEN** 调用 `browser_extract(tabId, "page", 20, 5)`（页面共 20 块）与 `browser_extract(tabId, "selection", 5, 5)`
- **THEN** 前者 `blocks` 为空、`totalBlocks` = 20、`offset` = 20、`returned` = 0 且 `gaps` 含 `offset` 说明；后者 SHALL 返回选区形状且不含 `totalBlocks` / `offset` / `returned` 字段

### Requirement: 浏览器选区捕获与页面证据卡入口

浏览器页签存在非空选区时 SHALL 显示存为证据卡入口 `[data-browser-evidence-save]`（复用既有 sink 弹层豁免保持可交互）；点击 SHALL 把选区存为页面证据卡：`sourceRef.kind = "web"`、`docKey = "web:<url 去 fragment>"`、`sourceId` = 当前数据源 id（无当前数据源时 `"web"`）、`locator.unitId` = 选区锚点 `sel` 或正文块 id `b-<n>`、`quote` ≤200 字符、`revision = "sha256:<提取文本哈希>"`、`capturedAt` 为 ISO 时间；卡片额外可选字段 `url` 与 `extraction`（`selection` | `page`）SHALL 被保留。选区清空、切换页签或关闭页签后入口与浮层 SHALL 无残留。卡片 SHALL 落 `user-state/evidence/<evidenceId>.json`，SHALL NOT 写 `index/` 或 `sources.json`；系统 SHALL 支持生成 Markdown 引用块（含 `> ` 引用行与 URL 1 条）与证据卡列表关键词过滤。

#### Scenario: 选区出现保存入口并可保存

- **WHEN** 在浏览器页签选中文本
- **THEN** `[data-browser-evidence-save]` 可见数 SHALL 为 1；点击后 `user-state/evidence/<evidenceId>.json` SHALL 存在且含 `url` / `title` / `capturedAt` / `text` / `revision` / `extraction` 6 字段，`extraction` SHALL 为 `"selection"`

#### Scenario: 取消选区后无残留

- **WHEN** 用户清空选区、切换页签或关闭页签
- **THEN** `[data-browser-evidence-save]` 数 SHALL 为 0，浮层节点残留数 = 0

#### Scenario: 源联动与索引隔离

- **WHEN** 在已选当前数据源时保存页面证据卡
- **THEN** `sourceRef.sourceId` SHALL 等于当前源 id（无源时严格等于 `"web"`）；`index/` 下新增文件数 SHALL 为 0，`sources.json` 字节变化数 = 0

#### Scenario: Markdown 引用块与过滤

- **WHEN** 对已存页面证据卡生成引用块并在证据卡列表输入关键词
- **THEN** 引用块 SHALL 含 `> ` 引用行与 URL 各 1 条；过滤后命中卡片数 SHALL ≥1

### Requirement: 浏览器动作桥与分级执行

浏览器页签 SHALL 提供 host↔guest 动作桥：注入脚本 `ACTION_JS` 暴露 `window.__biaoyueAction.run(op, requestId, payload)`，执行结果经 `window.__biaoyueBridge.post('action', {requestId, ok, ...})` 回传，Rust 侧按 `requestId` 关联 pending 表并有 5 秒超时（`ACTION_TIMEOUT_SECS = 5`）。命令 `browser_action_probe(tabId, selector)` SHALL 返回 `{found, targetText, targetUrl, fieldType, pageUrl}`（`targetText` ≤80 字符；`fieldType` ∈ `input|textarea|contenteditable|tag|none`）；`browser_action_exec(tabId, action, selector?, text?, direction?, amount?, query?)` SHALL 校验动作白名单并执行：`click` 调用目标元素 `el.click()`、`type` 聚焦目标写入文本并派发 `input` 与 `change` 事件、`scroll` 按 `direction ∈ up|down|top|bottom` 滚动（`amount` 钳制 ≤2000）、`find` 调用页内查找高亮；未知动作 / 非法 selector / 目标不存在 / 超时 SHALL 返回结构化错误且执行次数 = 0。动作桥 SHALL NOT 读取 cookie / 密码 / keyring，SHALL NOT 访问 `file://`，SHALL NOT 发起跨源网络请求。

#### Scenario: probe 返回目标摘要

- **WHEN** 对一个存在的链接元素调用 `browser_action_probe(tabId, "#buy")`
- **THEN** 结果 SHALL 含 `found` / `targetText` / `targetUrl` / `fieldType` / `pageUrl` 5 键，`targetUrl` 为链接 `href` 或当前页 URL，`targetText` 长度 ≤80 字符

#### Scenario: 确认后 click 执行一次

- **WHEN** 用户在确认卡确认一个 `click`（`selector = "#buy"`）动作
- **THEN** 动作桥 SHALL 对匹配元素调用 `el.click()` 1 次并返回 `ok:true`；目标页实际点击次数 = 1

#### Scenario: 确认后 type 写入并派发事件

- **WHEN** 用户在确认卡确认一个 `type`（`selector = "#email"`，文本 = `me@example.com`）动作
- **THEN** 动作桥 SHALL 聚焦目标、写入该文本 1 次并派发 `input` 与 `change` 事件各 1 次

#### Scenario: 目标不存在与超时零执行

- **WHEN** 传入不存在的 selector 或页面 5 秒内未回传动作结果
- **THEN** 命令 SHALL 返回结构化错误 1 条、执行次数 = 0，且不产生任何点击 / 输入副作用

### Requirement: 浏览器动作下载目的地与 inbox staging

浏览器 Agent 的 `download` 动作 SHALL 经用户确认并在确认卡选择目的地：`downloads`（默认，系统下载目录 `dirs::download_dir()`，回退临时目录）或 `inbox`（`<app_config_dir>/inbox/` 独立显式可写 staging）。目的地 SHALL NOT 位于任何已登记数据源 root 内（否则返回 `destination_forbidden` 且落盘文件数 = 0）。文件名 SHALL 从 URL 路径末段百分号解码并净化（剥除 `/`、`\`、`..` 与控制字符，空回落 `download`），重名 SHALL 自增（`name (1).ext`）不覆盖既有文件。`inbox/` SHALL NOT 自动成为或移入数据源；下载 SHALL NOT 修改 `sources.json` 或写 `index/`；命令 `browser_action_download(tabId?, url, destination)` 的 `destination` 仅接受 `downloads` / `inbox`，其它值 SHALL 返回校验错误 1 条且落盘文件数 = 0。

#### Scenario: 默认下载目录

- **WHEN** 用户在确认卡不修改目的地（默认 `downloads`）并确认 `download`
- **THEN** 文件 SHALL 落系统下载目录（回退临时目录），返回 `path` 位于该目录内，`sources.json` 字节变化数 = 0

#### Scenario: inbox staging 路径且不写 source root

- **WHEN** 用户在确认卡选择 `inbox` 并确认 `download`
- **THEN** 返回 `path` 前缀 SHALL 严格等于 `<app_config_dir>/inbox/`，且不在任何已登记 source root 内；`index/` 新增文件数 = 0

#### Scenario: 非法目的地与文件名净化

- **WHEN** 调用下载命令传入 `destination = "source-root"`，或 URL 路径末段为 `..%2F..%2Fevil.xlsx`
- **THEN** 非法目的地 SHALL 返回校验错误 1 条且落盘文件数 = 0；文件名 SHALL 被净化为不含 `/` 与 `..` 的名称；重名文件 SHALL 自增为 `name (1).ext` 而不覆盖

