## MODIFIED Requirements

### Requirement: S-1 浮窗形态与默认位置

`Cmd/Ctrl+F` SHALL 在当前编辑器窗格内弹出自研搜索/替换浮窗（替换 CM6 内置搜索面板），SHALL NOT 新开窗口。浮窗壳 SHALL 复用文件卡片悬浮窗（悬浮预览窗 `FloatingPreview`）的样式能力与操作语言——surface 底、border 描边、圆角、系统投影，与悬浮预览窗视觉范式一致；其**边框 / 顶栏 / 状态栏 SHALL 与阅读空间文件卡片悬浮窗（`ReadingRail` 悬浮卡）同构**，SHALL NOT 另写一套外壳或状态栏机制。缩放 SHALL 为四边 + 四角 8 向缩放，SHALL 复用 `src/lib/previewAnchor.ts` 的 `RESIZE_EDGES`/`resizePreview`/`clampPreviewSize` 能力（SHALL NOT 另写一套缩放实现），标题栏拖动移动保持。

浮窗 SHALL 只有**浮窗形态**一种：撤销原「右栏停靠态 / 拖到右缘吸附 / 拖离恢复」条款，浮窗拖到窗格右缘阈值内 SHALL NOT 吸附为右栏面板，SHALL NOT 出现右栏停靠态样式或 `data-search-float-form="right-dock"` 标记。

默认宽度 SHALL 为现状的一半：由 `min(600px, calc(100% - 48px))` 改为约 `min(300px, calc(100% - 48px))`；**宽度 SHALL 持久化保存（`searchFloatW`，默认 300），每次打开用保存宽度**，窄窗继续按比例收缩，SHALL NOT 横向溢出。默认高度 SHALL 由内容驱动（见 S-3），空查询/无关键字时收缩为「输入行 + 分布条 + 状态栏」高度；默认位置居中，SHALL 可在设置中配置为左 / 中 / 右三档；拖拽后的位置会话内优先（改设置即回默认），位置三档语义保持不变。预览态为只读，替换能力 SHALL 仅在编辑/源码态可用。

**顶栏与输入区**：浮窗顶栏 SHALL 显示标题「搜索和替换」；关闭按钮 SHALL 位于顶栏最右侧，SHALL NOT 位于视图切换（替换 ⇄）图标之后。搜索输入框 SHALL 提供一键清空按钮，输入非空时可用，点击后 SHALL 清空关键词（不关闭浮窗）。

#### Scenario: 默认位置设置

- **WHEN** 用户把「搜索浮窗默认位置」设为右侧后按 ⌘F
- **THEN** 浮窗停靠窗格右侧（与右缘留边距），拖动到新位置后再次打开保持在拖后位置

#### Scenario: 预览态不出现替换

- **WHEN** 用户在预览态按 ⌘F
- **THEN** 浮窗仅提供搜索与定位，无替换行与替换操作

#### Scenario: 八向缩放

- **WHEN** 用户以指针拖动浮窗的上、下、左、右四边或四角任一方向
- **THEN** 浮窗沿该方向实时缩放，缩到最小尺寸后不再缩小（钳制生效），缩放行为与文件卡片悬浮窗一致

#### Scenario: 宽度减半

- **WHEN** 用户在常规宽度窗口按 ⌘F
- **THEN** 浮窗默认宽度 SHALL ≈ `min(300px, 可用宽 - 48px)`（即现状基准的一半，容差 ±2px）

#### Scenario: 宽度持久化

- **WHEN** 用户拖宽浮窗到 420 后关闭，再次按 ⌘F 打开
- **THEN** 浮窗宽度 SHALL 为保存的 420（受可用宽钳制），SHALL NOT 回默认 300

#### Scenario: 窄窗不溢出

- **WHEN** 窗口收缩到窄宽后打开浮窗
- **THEN** 浮窗宽度 SHALL ≤ 可用宽 - 边距，页面横向溢出宽度 SHALL 为 0

#### Scenario: 边框/顶栏与参照同构

- **WHEN** 用户对比搜索浮窗与阅读空间文件卡片悬浮窗
- **THEN** 两者的边框宽度 / 圆角 / 顶栏与状态栏计算样式 SHALL 一致（同一套视觉与显隐机制）

#### Scenario: 顶栏标题与关闭按钮位次

- **WHEN** 用户按 ⌘F 打开搜索浮窗
- **THEN** 顶栏显示标题「搜索和替换」，关闭按钮位于顶栏最右侧，其后无兄弟节点

#### Scenario: 输入框一键清空

- **WHEN** 搜索输入非空时用户点击输入框内的一键清空按钮
- **THEN** 关键词被清空，浮窗保持打开

#### Scenario: 拖到右缘不吸附右栏

- **WHEN** 用户把浮窗拖到窗格右缘 24px 阈值内
- **THEN** 浮窗 SHALL 保持浮窗态（计算 `position` 为浮窗态），SHALL NOT 出现右栏停靠态
