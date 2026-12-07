## MODIFIED Requirements

### Requirement: DS-7 胶囊面

胶囊面 `capsules` SHALL 覆盖胶囊选区工具条的按钮集。项 SHALL 可增删、排序、改名（`label`）。默认集合 SHALL 覆盖 v2 两层按钮集（上层：复制 / 粘贴 / AI / 转换 / 行内代码 / 链接 / 对齐；下层：剪切 / 格式刷 / 粗体 / 斜体 / 下划线 / 删除线 / 颜色），每项 SHALL 带 `order` 与所属层（`row`）；`selectionToolbar` 默认 SHALL 为 `capsule`。

#### Scenario: 胶囊按钮集可配置

- **WHEN** 用户覆盖把胶囊面改为只留三个按钮
- **THEN** 选区工具条 SHALL 只渲染这三个按钮，顺序与面数据一致

#### Scenario: 胶囊改名生效

- **WHEN** 用户覆盖把某胶囊项 `label` 改名
- **THEN** 该按钮的 `title` 与 `aria-label` SHALL 显示新名称

#### Scenario: 默认胶囊两层

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** `selectionToolbar` SHALL 为 `capsule`，胶囊 SHALL 渲染 v2 两层默认按钮集
