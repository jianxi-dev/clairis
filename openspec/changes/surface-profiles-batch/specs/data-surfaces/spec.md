## MODIFIED Requirements

### Requirement: DS-4 面项形状校验

每个面 SHALL 声明自己的项形状；面加载时校验器 SHALL 拒绝非法项（缺字段、类型错、未知 action/id），非法项 SHALL 被过滤并聚合为一条告警，有效集合 SHALL NOT 因单个非法项而整体失败。

十种形状（与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举一一对应）：`toolbar`（`id`/`label`/`icon`/`group`）、`menu-item`（`id`/`group`/`label`/`icon`/`action`/`enabled`/`order`）、`icon`（概念键/`label`/`d?`/`s?`/`dash?`/`parts?`）、`capsule`（`id`/`label`/`icon`/`order`/`row`）、`reader-preset`（`id`/`label`/`fontSize`/`width`/`skin`）、`care-scale`（`id`/`label`/`scale`）、`pane-mode`（`id`/`label`/`hotzonePx`/`revealMs`/`hintLinePx`）、`keybinding`（`id`/`keys`/`command`/`family`/`label`/`remappable`/`context?`/`kind?`）、`new-doc`（`filenamePattern`/`templateId`/`initialContent`）、`underline-style`（`id`/`label`/`style`/`color`）。形状是闭集；新增形状 SHALL 同步更新 `SurfaceShape` 枚举、校验器、合并逻辑、AI schema、前端消费与测试。

#### Scenario: 非法菜单项被过滤

- **WHEN** 菜单面用户覆盖含一个缺 `action` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法项 SHALL 正常生效

#### Scenario: 图标面 path 组校验

- **WHEN** 图标面用户覆盖某概念键的定义缺 `d`/`s`/`parts` 全部 path 字段
- **THEN** 该定义 SHALL 被拒绝（回落默认 path），并产生一条聚合告警

#### Scenario: 形状闭集与枚举对账

- **WHEN** 比对规格声明的形状集合与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举
- **THEN** 两者 SHALL 恰为同一 10 元素闭集（toolbar / menu-item / icon / capsule / reader-preset / care-scale / pane-mode / keybinding / new-doc / underline-style），多一个或少一个元素即失败

## ADDED Requirements

### Requirement: DS-19 underline-styles 面

系统 SHALL 提供数据面 `underline-styles`：默认集合为既有 8 种下划线线型各一条预设（`solid` / `dashed` / `dotted` / `wavy` / `hollow-dot` / `filled-dot` / `sketch-pencil` / `sketch-marker`，标签 实线 / 虚线 / 点线 / 波浪 / 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔；`color` 缺省空串），项形状为 `{id, label, style, color}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`style` SHALL 属于受控值域 `solid` / `dashed` / `dotted` / `wavy` / `double` / `hollow-dot` / `filled-dot` / `sketch-pencil` / `sketch-marker`（与 `capsule-toolbar.ts` 的 `UNDERLINE_STYLE_VALUES`、`boldItalic.ts` 的 `UNDERLINE_CUSTOM_STYLES` 对账；默认集不含 `double`，但允许用户自定义 `double` 预设）；`color` SHALL 为 `#hex`（3–8 位）或空串（空串表示 `currentColor`）；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。语义标记 SHALL 走稳定 Markdown 语法 `<u style="text-decoration-style:<style>;text-decoration-color:<color>">` + CM6 decoration（`boldItalic.ts` / `cell-text.ts` 既有管线）；snippets SHALL 只能插静态模板，SHALL NOT 引入动态逻辑。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认八条预设可加载

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 含 8 条预设（既有 8 种线型），下划线二级面板按面数据渲染选项

#### Scenario: 新增自定义预设

- **WHEN** 用户覆盖新增 `{id: "my-style", label: "我的", style: "wavy", color: "#c2410c"}`
- **THEN** 该预设 SHALL 出现在下划线面板，点选后选区 `<u style="text-decoration-style:wavy;text-decoration-color:#c2410c">` 生效

#### Scenario: 非法预设被过滤

- **WHEN** 用户覆盖含 `style: "rainbow"` 或 `color: "red"` 或缺 `id` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法预设 SHALL 正常生效

#### Scenario: 点选预设应用线型与线色

- **WHEN** 用户在下划线面板点选某预设
- **THEN** 当前选区下划线的线型与线色 SHALL 按该预设的 `style` / `color` 生效，既有 `underlinePatchText` 管线行为不变

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `underline-styles` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落 8 条默认预设，且可用 `restore_surface_snapshot` 回到重置前的覆盖
