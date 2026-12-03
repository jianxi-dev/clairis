## MODIFIED Requirements

### Requirement: D-1 大纲侧栏

应用 SHALL 提供 `Cmd+Shift+E` 打开的大纲侧栏：hover 时展开、可用图钉（Pin）固定展开，不占用标签页。

**尺寸与滚动**：大纲面板 SHALL 支持拖拽调整宽度与高度（右缘 / 下缘 / 右下角 / 左缘 / 左下角把手），尺寸 SHALL 持久化保存（宽 `outlineW` + 高度上限 `outlineMaxH`，引用 `docs/design/system/spec.md` §3 尺寸 token），重开 / 重启后沿用保存值。面板最大显示高度 SHALL 为保存的高度上限（默认 420）；**拖拽态高度上限 SHALL 为窗格可用高**（未拖拽过的默认态仍以保存上限为顶），用户拖高后可拉至接近窗格底，SHALL NOT 被固定上限压回；面板高度 SHALL 取「内容高」「保存上限」「窗格高度 - 边距」三者较小者——内容不足时 SHALL 自动收缩，窗格变矮时内容区 SHALL 可完整滚动，SHALL NOT 被裁切。

**列表跟随当前标题**：正文滚动、当前标题变化时，大纲列表 SHALL 自动滚动到高亮项（`scrollIntoView`，`block: "nearest"`），SHALL NOT 只高亮而不滚动列表；点击大纲项跳转正文时列表跟随同样生效。

**层级折叠**：大纲列表 SHALL 支持上级标题折叠——hover 标题层级徽标（H1/H2/H3…）时徽标 SHALL 切换为折叠箭头（▼），点击该徽标 SHALL 折叠 / 展开该标题的子级（层级更深且在其后的连续标题，遇同级或更高级即止）。折叠 SHALL 仅作用于大纲列表层，SHALL NOT 修改文档正文；折叠态 SHALL NOT 持久化（重开恢复全展开）。有子级的标题 SHALL 才显示折叠箭头。折叠隐藏的子级 SHALL NOT 参与列表跟随当前标题的滚动定位（跟随定位到最近的可见祖先）。

#### Scenario: Hover 展开与 Pin 固定

- **WHEN** 用户按 `Cmd+Shift+E` 唤出大纲侧栏并把鼠标悬停其上
- **THEN** 大纲 SHALL 展开显示；用户点击 Pin 后 SHALL 保持固定展开，不再依赖 hover

#### Scenario: 拖拽调整宽高并持久化

- **WHEN** 用户拖动大纲面板的右缘 / 下缘 / 右下角 / 左缘 / 左下角把手调整宽高后关闭，再次打开
- **THEN** 面板宽度 / 高度上限 SHALL 沿用上次保存值（持久化），SHALL NOT 回默认尺寸

#### Scenario: 高度按上限收缩

- **WHEN** 用户把高度上限保存为 420 而大纲内容不足 420
- **THEN** 面板高度 SHALL 自动收缩到内容高度，SHALL NOT 保留 420 空壳

#### Scenario: 拖高至接近窗格底

- **WHEN** 用户拖动大纲面板下缘把手向上拖高
- **THEN** 面板高度 SHALL 真实增大并可拉至接近窗格底（受窗格可用高约束），SHALL NOT 被固定上限压回

#### Scenario: 左缘拖宽不越界

- **WHEN** 用户拖动大纲面板左缘把手向左拖宽
- **THEN** 面板左缘跟随指针左移、右缘锚死，宽度增大且左缘 SHALL NOT 越出所在窗格左界

#### Scenario: 高度随窗格自适应

- **WHEN** 用户把所在窗格调矮后面板高度超过窗格可用高度
- **THEN** 面板高度 SHALL 收缩到窗格可用高度，内容区 SHALL 可完整滚动，SHALL NOT 溢出窗格

#### Scenario: 列表跟随当前标题

- **WHEN** 用户滚动正文使当前标题从第 1 项变为第 5 项
- **THEN** 大纲列表 SHALL 自动滚动使第 5 项进入可视区（高亮项可见），无需手动滚列表

#### Scenario: hover 层级徽标变折叠箭头

- **WHEN** 用户把鼠标悬停到某个有子级的标题层级徽标（如 H2）
- **THEN** 该徽标 SHALL 切换为折叠箭头（▼）；无子级的标题 SHALL NOT 显示箭头

#### Scenario: 点击折叠子级

- **WHEN** 用户点击某标题的折叠箭头
- **THEN** 该标题的子级 SHALL 被隐藏（不再渲染）；再次点击 SHALL 展开恢复

#### Scenario: 折叠不持久且不改文档

- **WHEN** 用户折叠若干标题后关闭并重开大纲
- **THEN** 大纲 SHALL 恢复全展开（折叠态不持久）；文档正文 SHALL 未被修改

#### Scenario: 折叠隐藏子级不参与跟随定位

- **WHEN** 当前标题落在被折叠隐藏的子级
- **THEN** 列表跟随高亮 SHALL 定位到最近的可见祖先，SHALL NOT 滚动到不可见项
