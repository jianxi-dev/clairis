## ADDED Requirements

### Requirement: Markdown 演示模式

应用 SHALL 支持把当前 Markdown 文档按**分页规则**切成若干幻灯片，以**只读全屏演示视图**逐页呈现。演示 SHALL 复用既有 Markdown 渲染管线（`renderMarkdown`），SHALL NOT 进入 CM6 编辑器、SHALL NOT 改变文档本身、SHALL NOT 新增常驻 UI（无边栏、零弹窗）。演示态是只读的：SHALL NOT 可编辑、SHALL NOT 可保存或自动保存回写。

分页规则 SHALL 固定（非用户可配置）：`---`（thematic break，含 `***` / `___` 等价形态）为主分页符；文档不含任何 `---` 时 SHALL 按 ATX 标题（`#` / `##`）分节回退。切片 SHALL 对剥离 frontmatter 后的正文进行；代码块 / 围栏内的 `#` 与 `---` SHALL NOT 作分页符。空文档 / 无可演示内容 SHALL NOT 可进入演示。

#### Scenario: 分页规则

- **WHEN** 用户打开一篇含 2 个 `---` 的 Markdown 并进入演示
- **THEN** 演示 SHALL 把它切为 3 张有序幻灯片，页码指示 SHALL 显示 `1 / 3`

#### Scenario: 标题分节回退

- **WHEN** 用户打开一篇不含 `---` 但含 2 个 `##` 的 Markdown 并进入演示
- **THEN** 演示 SHALL 按标题分节为 3 张幻灯片

#### Scenario: 代码块内不分页

- **WHEN** 文档的代码块内含 `#` 或 `---`
- **THEN** 该代码块 SHALL NOT 被误切为分页点

#### Scenario: 空文档不可进入

- **WHEN** 用户打开一个空 / 纯空白 / 只有 frontmatter 的 Markdown
- **THEN** 演示入口 SHALL 禁用，或进入后 SHALL 立即退出并提示「无内容可演示」

### Requirement: 只读全屏演示视图

演示视图 SHALL 逐页渲染当前幻灯片的 HTML（复用 `renderMarkdown` 与其 post-process：callout / 图片属性 / 公式 / 链接 / 深色变量注入），铺满视口、水平垂直居中、按视口**等比缩放**（保持宽高比）。演示态 SHALL NOT 挂载 EditorView、SHALL NOT 渲染页签条 / 侧栏 / 属性面板 / 工具条；唯一 chrome SHALL 为右下角轻量页码指示 `n / N`。演示态内文档链接 SHALL NOT 触发跳转。

#### Scenario: 全屏只读

- **WHEN** 用户进入演示
- **THEN** 页面 SHALL 出现全屏只读视图，当前页内容可见、居中、等比缩放，页面上 SHALL NOT 出现页签条 / 侧栏 / 工具条 / 保存入口

#### Scenario: 页码指示

- **WHEN** 用户进入一个 3 张幻灯片的演示
- **THEN** 右下角 SHALL 显示 `1 / 3`，翻页后同步更新

#### Scenario: 渲染与预览一致

- **WHEN** 文档含 callout / 图片 / 公式 / 链接
- **THEN** 演示视图的排版 SHALL 与预览态一致（同一渲染管线）

#### Scenario: 不挂载编辑器

- **WHEN** 用户在演示态尝试切换编辑 / 源码模式或触发保存
- **THEN** 页签 SHALL 保持只读演示，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

### Requirement: 演示零执行

演示视图 SHALL NOT 执行任何脚本 / 宏 / 外链资源；SHALL 沿用既有 sanitize 与 CSP 边界（`SANITIZE_CONFIG`、DOMPurify 白名单、媒体解析器）。含脚本 / 外链的元素 SHALL 被既有 sanitize 剥离，SHALL NOT 执行、SHALL NOT 发起网络请求。

#### Scenario: 脚本不执行

- **WHEN** 文档含 `<script>` 或外链图片
- **THEN** 演示态 SHALL NOT 执行脚本、SHALL NOT 发起网络请求

### Requirement: 演示键盘翻页与退出

演示态内 `→` / `空格` / `PageDown` SHALL 下一页，`←` / `PageUp` SHALL 上一页，`Home` / `End` SHALL 跳首 / 末张；到头 / 尾 SHALL 停住（不循环、不越界）。`Esc` SHALL 退出演示，回到进入前的视图（保留原页签、原模式、原滚动位置）。上述键位 SHALL 仅演示态生效（局部上下文键），SHALL NOT 注册进全局 `keybindings` 数据面；演示态外键位行为 SHALL 不变。

#### Scenario: 翻页与边界

- **WHEN** 用户在 3 张幻灯片的演示中按 `→` 三次
- **THEN** 页码 SHALL 依次到 `2 / 3`、`3 / 3`，第三次按 `→` 停在 `3 / 3`

#### Scenario: 首末跳转

- **WHEN** 用户按 `End` 后按 `Home`
- **THEN** 页码 SHALL 到 `3 / 3` 后回到 `1 / 3`

#### Scenario: Esc 退出

- **WHEN** 用户按 `Esc`
- **THEN** 应用 SHALL 退出演示，回到进入前的视图，页签、模式与滚动位置 SHALL 保持

#### Scenario: 键位仅演示态

- **WHEN** 用户退出演示后按 `→` / `空格`
- **THEN** 键位行为 SHALL 与进入演示前一致

### Requirement: 演讲者视图（可选）

演示态 SHALL 提供可选的演讲者视图开关：左窗格显示当前页，右窗格显示下一页与备注。备注 SHALL 取该页正文纯文本摘要或 frontmatter `speaker` 字段（若有）。演讲者视图 SHALL 为同一演示态的另一种布局，SHALL NOT 引入独立状态机；末页时右窗格 SHALL 显示「末页」而非空白。

#### Scenario: 双窗格

- **WHEN** 用户开启演讲者视图
- **THEN** 左窗格 SHALL 显示当前页，右窗格 SHALL 显示下一页与其备注；翻页时两窗格 SHALL 同步更新

#### Scenario: 末页

- **WHEN** 用户在末页开启演讲者视图
- **THEN** 右窗格 SHALL 显示「末页」，SHALL NOT 为空白

### Requirement: 演示入口与只读约束

当前 Markdown 页签 SHALL 提供演示入口（格头 ⋯ 菜单「演示」项 + 局部快捷键）；非 Markdown 页签 SHALL NOT 出现该入口。进入演示 SHALL NOT 改变文档字节、SHALL NOT 触发保存 / 自动保存、SHALL NOT 改变页签 `editorMode`；退出后 SHALL 回到进入前状态。

#### Scenario: 入口可见性

- **WHEN** 用户打开一个 Markdown 页签
- **THEN** 格头 ⋯ 菜单 SHALL 含「演示」项
- **AND WHEN** 用户打开一个图片 / 视频页签
- **THEN** 格头 ⋯ 菜单 SHALL NOT 含「演示」项

#### Scenario: 只读不改文档

- **WHEN** 用户进入演示再退出
- **THEN** 文件字节 SHALL 保持不变，页签模式与滚动位置 SHALL 保持
