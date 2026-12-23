# delta — application-shell（plugin-invocation）

> 变更性质：MODIFIED `G-13 Chrome 显隐三档（熟练模式）`（瞬态浮层清单中「命令面板」口径同步统一面板）；MODIFIED `菜单与浮窗圆角阴影语法`（⌘P 统一面板浮层纳入面板级几何）。依据：总方案 §5.4，`docs/requirements/plugin-invocation/{requirements,input-package}.md`，`design.md` D6。

## MODIFIED Requirements

### Requirement: G-13 Chrome 显隐三档（熟练模式）

应用外壳 SHALL 提供 `paneMode` 三档（`simple | standard | hardcore`，默认 `standard`），只驱动应用根节点的 `data-pane-mode` 属性，SHALL NOT 写回 `statusBarHidden`、`railState` 持久化、`railPinHidden`、`immersiveChromeVisible` 或预览设置。范围内常驻 chrome 为顶栏 `.app-chrome`、底部 `.app-status-bar`、阅读轨 `.rail-root`、栏目头动作按钮 `.pane-actions` 与悬停预览（`FloatingPreviewList` / `previewSettings`）。simple SHALL 使范围内 chrome 恒显：顶栏、状态栏、阅读轨恒显，栏目头按钮恒显，悬停预览仍受用户预览开关约束；standard SHALL 保持现状：顶栏恒显，状态栏默认隐藏并由底部热区唤出，阅读轨按自身状态（折叠 + 左缘悬停唤出），栏目头按钮仅 hover 显现，悬停预览按用户开关；hardcore SHALL 使顶栏、状态栏、阅读轨全部隐藏且 SHALL NOT 提供任何悬停热区（左缘不唤出阅读轨、hover 不唤出栏目头按钮），SHALL 以 `Cmd+Shift+U` 临时一并显现全部范围内 chrome，显现后无操作超时或按 Esc SHALL 一并收起，并 SHALL 保留一条顶部提示线；栏目头按钮 SHALL 仅在临时显现期间显现；悬停预览 SHALL NOT 因档位被门控，三档均受用户预览开关约束；`Cmd+Shift+V` 钉住预览开关 SHALL 仍可用。热区高度、临时显现时长与提示线厚度的参数来源 SHALL 为 `pane-modes` 面（DS-11），取值在该面边界内（`hotzonePx` ∈ [12, 24]、`revealMs` ∈ [1000, 10000] 或 0 仅非 hardcore 行、`hintLinePx` ∈ [0, 2]），默认值与本要求上一版一致；机制 SHALL 不变，仅参数值可经面调整。交互触发的浮层（选区胶囊、AI 气泡、撤销条、捕获浮层、命令面板（⌘P 统一面板）、技能目录浮层、快捷键帮助、右键菜单）SHALL NOT 被 `paneMode` 隐藏，仍按既有动作 / 快捷键出现。阅读轨在 simple / hardcore 下的档内显隐 SHALL 使用会话内呈现态覆盖（进入时记住用户 `railState`、切回 standard 时恢复），SHALL NOT 写穿持久状态。`readingMode`（沉浸）SHALL 优先于 `paneMode`。切换 SHALL NOT 重建 EditorView。

#### Scenario: simple 常显

- **WHEN** `paneMode` 为 `simple`
- **THEN** 顶栏 `.app-chrome`、底部 `.app-status-bar`、阅读轨 `.rail-root` SHALL 恒显，栏目头 `.pane-actions` SHALL 恒显（计算 `opacity` 为 1），SHALL NOT 响应热区或快捷键；悬停预览 SHALL 仍受用户预览开关约束

#### Scenario: standard 热区唤出

- **WHEN** `paneMode` 为 `standard` 且状态栏处于隐藏态
- **THEN** 顶栏 SHALL 恒显；指针进入窗口底部热区（高度取 `pane-modes` 面 `--pane-hotzone-px`，默认 16px）SHALL 唤出状态栏，移出后 SHALL 隐藏；阅读轨 SHALL 按 `railState` 折叠 + 左缘悬停唤出；栏目头按钮 SHALL 仅 hover 显现；悬停预览 SHALL 按用户开关

#### Scenario: hardcore 隐藏且无悬停

- **WHEN** `paneMode` 为 `hardcore`，指针进入顶部、底部或左缘热区
- **THEN** 顶栏、状态栏、阅读轨 SHALL NOT 显现；栏目头 `.pane-actions` SHALL NOT 因 hover 显现；悬停预览 SHALL 仍按用户预览开关照常触发

#### Scenario: hardcore 快捷键临时显现

- **WHEN** `paneMode` 为 `hardcore`，用户按 `Cmd+Shift+U`
- **THEN** 顶栏、状态栏、阅读轨 SHALL 一并临时显现，栏目头 `.pane-actions` SHALL 显现（计算 `opacity` 为 1），顶部 SHALL 有提示线（厚度取 `--pane-hint-px`，默认 1px）；无操作超时（取该项 `revealMs`，默认 3000ms）或按 Esc SHALL 一并收起

#### Scenario: 瞬态浮层不被隐藏

- **WHEN** `paneMode` 为 `hardcore`，用户触发选区胶囊、AI 气泡、撤销条、捕获浮层、命令面板（⌘P 统一面板）、技能目录浮层、快捷键帮助或右键菜单
- **THEN** 对应浮层 SHALL 按既有动作 / 快捷键出现，SHALL NOT 因 `paneMode` 被隐藏

#### Scenario: 沉浸优先且不重建编辑器

- **WHEN** `readingMode` 为真且 `paneMode` 为 `hardcore`
- **THEN** chrome 显隐 SHALL 遵循沉浸规则，`paneMode` SHALL NOT 覆盖
- **AND WHEN** 用户切换 `paneMode` 三档
- **THEN** EditorView SHALL NOT 被重建，编辑态与选区 SHALL 保留

### Requirement: 菜单与浮窗圆角阴影语法

全部右键菜单、下拉菜单、块/斜杠菜单与类型浮层（菜单级）SHALL 使用面板圆角 `--radius-12`（12）、行圆角 `--radius-6`（6）、行高 32、面板内距 6、行左右 inset 5、阴影 `--shadow-menu`。hover SHALL 使用中性黑 4.5%，SHALL NOT 使用强调色；键盘 ↑↓ 与 hover SHALL 共用同一高亮；右键菜单出现 SHALL 无动画；快捷键 SHALL 以 12px 灰色列展示。浮动预览、浮动工具条与 popovers（浮层级）SHALL 使用面板圆角 12 与 `--shadow-panel`，卡片用 `--shadow-card`，按钮用 `--shadow-button`。临时 rgba 阴影 SHALL 全部收敛到本要求引入的 5 档 token。

⌘P 统一命令面板浮层 SHALL 按「浮层级」取几何：面板圆角 12、阴影 `--shadow-panel`、行高与高亮规则沿用菜单级（行圆角 6、hover 中性黑 4.5%、键盘与 hover 共用高亮）；面板内分组标题与来源徽标 SHALL 使用既有字号 / 间距 token，SHALL NOT 引入新阴影 / 圆角临时值。技能目录浮层与入口摘要卡 SHALL 同样使用浮层级 token。

#### Scenario: 菜单级几何与阴影

- **WHEN** 打开页面并唤起右键菜单（或斜杠菜单、块菜单）
- **THEN** 菜单面板计算样式的圆角 SHALL 为 12、行圆角为 6、行高为 32、阴影 SHALL 等于 `--shadow-menu` 变量值

#### Scenario: 浮层级阴影

- **WHEN** 打开浮动预览或浮动工具条
- **THEN** 浮层阴影 SHALL 等于 `--shadow-panel`；卡片与按钮分别 SHALL 使用 `--shadow-card` 与 `--shadow-button`

#### Scenario: hover 与键盘同步、右键菜单无动画

- **WHEN** 用键盘 ↓ 移动菜单选中项，或 hover 某一行
- **THEN** 两者 SHALL 落在同一高亮类上；hover 背景 SHALL 为中性黑 4.5%（不含强调色）；右键菜单出现时 transition SHALL 严格等于 none

#### Scenario: ⌘P 统一面板几何

- **WHEN** 用户按 `⌘P` 打开统一命令面板
- **THEN** 面板计算样式圆角 SHALL 为 12、阴影 SHALL 等于 `--shadow-panel`、行圆角 SHALL 为 6；分组标题与徽标 SHALL 使用既有 token，SHALL NOT 出现临时 rgba 阴影
