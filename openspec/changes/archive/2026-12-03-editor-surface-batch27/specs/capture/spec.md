## MODIFIED Requirements

### Requirement: D-1 大纲侧栏

应用 SHALL 提供 `Cmd+Shift+E` 打开的大纲侧栏：hover 时展开、可用图钉（Pin）固定展开，不占用标签页。

**尺寸与滚动**：大纲面板 SHALL 支持拖拽调整宽度与高度（右缘 / 下缘 / 右下角 / 左缘 / 左下角把手），尺寸会话内保持、重开回默认。面板最大显示高度 SHALL 可配置（以默认上限 + 拖拽覆盖实现，上限值引用 `docs/design/system/spec.md` §3 尺寸 token）；**拖拽态高度上限 SHALL 为窗格可用高**（未拖拽过的默认态仍以配置上限为顶），用户拖高后可拉至接近窗格底，SHALL NOT 被固定上限压回；面板高度 SHALL 随所在窗格高度自适应（取「当前态上限」与「窗格高度 - 边距」的较小者），窗格变矮时内容区 SHALL 可完整滚动，SHALL NOT 被裁切。

**列表跟随当前标题**：正文滚动、当前标题变化时，大纲列表 SHALL 自动滚动到高亮项（`scrollIntoView`，`block: "nearest"`），SHALL NOT 只高亮而不滚动列表；点击大纲项跳转正文时列表跟随同样生效。

#### Scenario: Hover 展开与 Pin 固定

- **WHEN** 用户按 `Cmd+Shift+E` 唤出大纲侧栏并把鼠标悬停其上
- **THEN** 大纲 SHALL 展开显示；用户点击 Pin 后 SHALL 保持固定展开，不再依赖 hover

#### Scenario: 拖拽调整宽高

- **WHEN** 用户拖动大纲面板的右缘 / 下缘 / 右下角 / 左缘 / 左下角把手
- **THEN** 面板宽度 / 高度 SHALL 随之实时变化，拖拽会话内保持，重开回默认尺寸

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
