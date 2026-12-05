## MODIFIED Requirements

### Requirement: 独立图片页签窗格内查看

独立图片页签 SHALL 在窗格内直接查看与操作，SHALL NOT 存在双击全屏查看层。

**默认尺寸**：图片初始渲染宽 SHALL 为 `min(960px, 窗格内容宽)`（容差 ±1px），高度 SHALL 按原始纵横比；窗格宽度变化时 SHALL 按新内容宽重算。

**缩放**：SHALL 支持 25%–400% 缩放（步进 <10%）；`Ctrl/⌘+滚轮` 与双指捏合 SHALL 缩放，普通滚轮 SHALL 滚动；缩放以图片中心为锚点。

**旋转**：控制条 SHALL 提供左旋/右旋 90°，连续点击 SHALL 累加。

**复位**：双击画面、点击百分比读数、`⌘/Ctrl+0` 均 SHALL 复位为缩放 100% + 旋转 0°；`⌘/Ctrl+±` SHALL 缩放。

**滚动**：内容尺寸超出窗格时容器 SHALL 双向滚动（`overflow: auto`），SHALL NOT 裁切不可达区域；容器 SHALL 抑制弹性回弹（`overscroll-behavior: contain`）。

**键盘（无需聚焦）**：当活动页签是图片查看器时（窗格或全屏），`←/→` SHALL 切换同目录图片、`↑/↓` SHALL 平移内容、`T` SHALL 开关缩略图、`Esc` SHALL 关闭缩略图或退出全屏。这些键 SHALL 在窗口级生效，SHALL NOT 要求用户先点击图片；焦点在输入框 / 文本域 / 可编辑元素内时 SHALL NOT 拦截；每次平移 SHALL 立即夹取在边界内（到边即停）。

**拖动平移**：内容超出窗格时，鼠标左键拖动 SHALL 平移内容，位移 SHALL 夹取在边界内；位移超过 4px SHALL 视为拖动，未超过 SHALL NOT 拦截点击/双击；内容未超出窗格时 SHALL NOT 启动拖动。

**控制条**：窗格顶部居中 SHALL 常驻**浮层**控制条（overlay，水平对齐图片中心）：SHALL NOT 占据布局高度或挤压图片，SHALL 浮在图片之上，滚动/缩放时 SHALL 保持可见；控件 SHALL 包含：全屏/退出全屏、上一张、下一张、−、百分比、+、左旋、右旋、缩略图；SHALL NOT 提供独立「复位」按钮（点击百分比读数即复位）。**显隐**：默认 SHALL 淡出（`opacity: 0`）；指针进入顶部居中热区或控制条时 SHALL 显示（显示态 `opacity: 0.9`，条上 hover `1.0`），移出后 SHALL 淡出；过渡 SHALL 为 200ms；淡出态 SHALL NOT 关闭 `pointer-events`（仍可点）；`focus-within` 时 SHALL 保持显示。

**全屏呈现**：控制条「全屏」按钮 SHALL 进入全屏呈现；全屏 SHALL 复用同一查看器与控制条（同一缩放/平移/切换逻辑），SHALL NOT 另建第二套实现；全屏层 SHALL 覆盖整个应用窗口，工具条位置与窗格一致（顶部居中浮层）；`Esc` SHALL 退出；点击背景 SHALL NOT 退出；退出后 SHALL 继续显示当前这张图片，SHALL NOT 回到进入前的图片。

**同目录切换**：查看器 SHALL 列出当前图片所在文件夹中的图片（按文件名自然序，上限 500），并提供上一张/下一张按钮与 `←/→` 快捷键切换；切换后 SHALL 将缩放重置为 100%、旋转重置为 0°、滚动归零。只有一张图片时 SHALL 隐藏切换控件；上一张/下一张 SHALL **循环切换**（第一张的上一张 = 最后一张，最后一张的下一张 = 第一张），SHALL NOT 在首尾禁用。独立图片页签切换时 SHALL 同步更新页签路径与标题。文档内联图片不提供全屏入口（沿用双击无动作）。

**缩略图抽屉**：控制条「缩略图」按钮 SHALL 打开/关闭缩略图抽屉；抽屉 SHALL 以网格展示同目录图片，文件名显示在缩略图下方，当前图片 SHALL 高亮；缩略图 SHALL 从图片**顶部**对齐裁切显示（`object-position: top`），SHALL NOT 垂直居中裁切。**单击**缩略图 SHALL 切换到该图片；点击抽屉外部区域 SHALL 关闭抽屉，关闭后焦点 SHALL 回到查看器（键盘可继续操作），全屏内同样适用；抽屉高度 SHALL NOT 被固定上限截断（随缩略图尺寸向上增高，最高到容器高度，超出部分在网格内滚动）；**尺寸条 SHALL 固定在抽屉底部**、高度 SHALL 不随缩略图尺寸变化，调整尺寸时 SHALL 保持可见且位置不移动；尺寸条默认 SHALL 置灰，鼠标悬停 SHALL 高亮；滑块调整缩略图尺寸（96–240px，默认 132px），尺寸 SHALL 持久化到 `localStorage` 且读取时夹取；抽屉打开时 `↑/↓` SHALL 按网格行上下切换缩略图（到边不越界），`←/→` SHALL 左右切换并循环；`Esc` SHALL 先关闭抽屉；缩略图 SHALL 懒加载。

**右键菜单**：SHALL 保留另存为、打开所在文件夹、复制路径、关闭预览。

#### Scenario: 默认宽度 960px

- **WHEN** 用户打开一个独立图片页签，窗格内容宽 ≥960px
- **THEN** 图片渲染宽 SHALL 为 960px（容差 ±1px），纵横比 SHALL 与原始一致

#### Scenario: 窄窗格按内容宽封顶

- **WHEN** 窗格内容宽小于 960px
- **THEN** 图片渲染宽 SHALL 等于窗格内容宽（容差 ±1px），SHALL NOT 出现横向溢出

#### Scenario: 缩放与百分比读数

- **WHEN** 用户按住 `Ctrl/⌘` 滚动滚轮或用双指捏合
- **THEN** 缩放倍率 SHALL 连续变化且步进 <10%，百分比读数 SHALL 同步，范围 SHALL 限制在 25%–400%

#### Scenario: 缩放后滚动可达

- **WHEN** 缩放使图片尺寸超出窗格
- **THEN** 容器 SHALL 可滚动到图片四边，SHALL NOT 出现不可达区域

#### Scenario: 方向键平移到边即停

> 场景名沿用旧名；自本 change 起方向键仅上下平移（左右改为切图）。

- **WHEN** 用户按住 `↑` 或 `↓` 把图片平移到边界并继续按住
- **THEN** 容器滚动位置 SHALL 停在边界，SHALL NOT 在松开后回弹

#### Scenario: 拖动平移并夹取

- **WHEN** 图片超出窗格，用户按住左键拖动
- **THEN** 内容 SHALL 随指针平移，滚动位置 SHALL 夹取在边界内；拖到边界后继续拖 SHALL NOT 越界

#### Scenario: 拖动不吞双击

- **WHEN** 用户在同一位置按下并松开（位移 ≤4px）
- **THEN** SHALL NOT 视为拖动，双击复位 SHALL 正常触发

#### Scenario: 未溢出不可拖

- **WHEN** 图片尺寸小于窗格
- **THEN** 左键拖动 SHALL NOT 产生平移（滚动位置保持不变）

#### Scenario: 双击复位

- **WHEN** 用户在任何缩放/旋转状态双击画面
- **THEN** 缩放 SHALL 回到 100%、旋转 SHALL 回到 0°，渲染宽 SHALL 回到基准宽

#### Scenario: 旋转 90°

- **WHEN** 用户点击左旋或右旋
- **THEN** 图片 SHALL 旋转 90°，连续点击 SHALL 累加；旋转后图片 SHALL 仍可滚动可达

#### Scenario: 无全屏查看层

> 场景名沿用旧名；全屏查看层仅在工具条按钮触发时出现，双击不再弹层。

- **WHEN** 用户双击图片
- **THEN** SHALL NOT 出现独立全屏浮层节点；全屏仅能通过工具条按钮进入

#### Scenario: 控制条常驻且可操作

- **WHEN** 用户打开独立图片页签
- **THEN** 顶部居中 SHALL 存在浮层控制条；默认 `opacity` SHALL 为 0，指针进入热区后 SHALL 变为 0.9（条上 hover 1.0），移出后 SHALL 回到 0；点击各控件 SHALL 产生对应行为；控件中 SHALL NOT 含独立复位按钮

#### Scenario: 工具条进入与退出全屏

- **WHEN** 用户点击控制条的「全屏」按钮
- **THEN** SHALL 进入全屏呈现，控制条仍在顶部居中；按 `Esc` 或点击「退出全屏」SHALL 退出，并显示当前这张图片

#### Scenario: 全屏点击背景不退出

- **WHEN** 用户在全屏查看时点击图片以外的背景
- **THEN** SHALL NOT 退出全屏

#### Scenario: 同目录按钮切换并重置

- **WHEN** 用户点击「上一张/下一张」或按 `←/→`
- **THEN** SHALL 切换到同目录相邻图片，缩放 SHALL 重置为 100%、旋转 SHALL 重置为 0°，滚动 SHALL 归零

#### Scenario: 首尾禁用且单图隐藏

- **WHEN** 当前图片是文件夹中的第一张/最后一张，或目录中只有一张图片
- **THEN** 切换 SHALL 循环（第一张的上一张 = 最后一张、最后一张的下一张 = 第一张）；目录中只有一张图片时 SHALL 隐藏切换控件

#### Scenario: 独立页签切换同步标题

- **WHEN** 用户在独立图片页签中切换到另一张图片
- **THEN** 页签路径与标题 SHALL 更新为新图片；退出全屏后仍显示新图片

#### Scenario: 缩略图抽屉与文件名

- **WHEN** 用户点击「缩略图」按钮
- **THEN** SHALL 打开缩略图抽屉，网格展示同目录图片，文件名显示在图下，当前图片高亮；再次点击或按 `T` SHALL 关闭

#### Scenario: 缩略图尺寸滑块与持久化

- **WHEN** 用户拖动缩略图尺寸滑块到 96–240px 之间
- **THEN** 缩略图尺寸 SHALL 实时变化；重开查看器后 SHALL 保持该尺寸；越界的持久化值 SHALL 被夹取到范围内

> 场景名沿用旧名；自本 change 起单击即切换。

#### Scenario: 双击缩略图切换

- **WHEN** 用户单击某个缩略图
- **THEN** SHALL 切换到该图片并重置缩放/旋转

#### Scenario: 缩略图抽屉优先关闭

- **WHEN** 缩略图抽屉打开时用户按 `Esc`
- **THEN** SHALL 先关闭抽屉；再按 `Esc` SHALL 退出全屏

#### Scenario: 无需聚焦即可方向键切图

- **WHEN** 用户只点击了图片页签、未点击图片本体，然后按 `←`/`→`
- **THEN** SHALL 切换同目录图片，SHALL NOT 影响其他文档/编辑器；`↑`/`↓` SHALL 平移当前图片

#### Scenario: 点击缩略图外部关闭并恢复键盘

- **WHEN** 缩略图抽屉打开时用户点击图片区域（抽屉外）
- **THEN** 抽屉 SHALL 关闭且不切图；关闭后无需点击图片，`←/→` SHALL 立即可切图

#### Scenario: 全屏内缩略图单击与外点关闭

- **WHEN** 用户在全屏内打开缩略图并单击某缩略图 / 点击背景
- **THEN** 单击 SHALL 切图并保持全屏；点击背景 SHALL 关闭抽屉且不退出全屏

#### Scenario: 缩略图抽屉随尺寸撑高且滑块可见

- **WHEN** 用户把缩略图尺寸调到最大
- **THEN** 抽屉 SHALL 继续增高（不被 40vh 上限截断），网格超出时 SHALL 在网格内部滚动，尺寸滑块 SHALL 始终可见可拖

#### Scenario: 上一张/下一张循环

- **WHEN** 当前是第一张并按上一张/`←`，或当前是最后一张并按下一张/`→`
- **THEN** SHALL 循环到另一端，SHALL NOT 禁用或停住

#### Scenario: 缩略图顶部对齐

- **WHEN** 缩略图以固定高度展示一张横图
- **THEN** 显示内容 SHALL 从图片顶部开始（`object-position` 顶部），SHALL NOT 居中裁切

#### Scenario: 尺寸条固定底部且置灰

- **WHEN** 用户调整缩略图尺寸或滚动网格
- **THEN** 尺寸条 SHALL 保持在抽屉底部、高度不变且可见；默认置灰，悬停 SHALL 高亮

#### Scenario: 抽屉内上下键按行切换

- **WHEN** 缩略图抽屉打开时按 `↑`/`↓`
- **THEN** SHALL 切换到网格中上一行/下一行对应缩略图（同列），到第一行/最后一行 SHALL NOT 越界

#### Scenario: 无独立复位按钮

- **WHEN** 查看器控制条显示
- **THEN** SHALL NOT 存在「复位」按钮；点击百分比读数 SHALL 复位到 100% + 0°，双击与 `⌘/Ctrl+0` 复位 SHALL 保留
