## ADDED Requirements

### Requirement: 用户图形库（AI 可增删）

用户 SHALL 可通过 AI 工具与设置页维护用户级图形库：`<app_config>/user/shape-library.json` 保存自定义 SVG 图形与隐藏的内置品牌 id；内置品牌 SHALL 只隐藏/恢复、不物理删除；drawio 的「网页徽标」「网页图标」palette SHALL 合并内置与用户图形并过滤隐藏项；SVG SHALL 经白名单与体积上限校验；每次写入 SHALL 先快照、支持恢复默认与恢复快照。内置品牌库 SHALL 保持 226 个品牌（含中国热门品牌与 AI 工具），图标/徽标 SHALL 只使用 CC0/MIT 等明确可商用来源，Orca 图标 SHALL 正常显示非空；品牌显示顺序本 change SHALL NOT 调整（排序调整暂停）。

#### Scenario: AI 添加自定义图形并在 drawio 中显示

- **WHEN** AI 调用 `shape_library_add` 添加合法 SVG（id/label/palettes），随后打开或已打开 drawio 编辑器
- **THEN** `user/shape-library.json` 保存该图形；drawio 对应 palette 出现该图形，显示名与 id 可用于搜索，SVG 以 data URL 正常渲染；已打开的编辑器热刷新且文档内容不丢失

#### Scenario: 删除用户图形 / 隐藏内置品牌 / 恢复

- **WHEN** AI 调用 `shape_library_remove` 删除自定义 id，或传入内置品牌 id；随后调用 `shape_library_restore`
- **THEN** 自定义项从用户清单与 palette 消失；内置品牌仅加入/移出 `hiddenBuiltins`，打包资产不变；`shape_library_restore` 无 id 恢复默认（清空自定义与隐藏），带 id 恢复该内置，带 snapshot 恢复指定快照

#### Scenario: SVG 安全校验与大小限制

- **WHEN** 添加含 `<script>`、`on*` 事件、外链 `href`、`foreignObject`、超过 48KB、非法 id/label/palettes 或超过 200 项的输入
- **THEN** 工具返回结构化校验错误，`user/shape-library.json` 字节不变，不写入快照

#### Scenario: 设置页图形库入口

- **WHEN** 用户打开设置「图形库」
- **THEN** SHALL 可查看自定义图形（预览/名称/id/显示位置/删除）、选择本地 SVG 添加、搜索并隐藏/恢复内置品牌、恢复默认；操作后状态即时刷新并通知已打开 drawio 编辑器热更新

#### Scenario: 内置品牌补充与版权来源

- **WHEN** 用户展开网页徽标/网页图标或查看内置品牌清单
- **THEN** 两套品牌库 SHALL 含 226 个品牌（含携程、搜狗、月之暗面、大疆、OPPO、vivo、联想、荣耀、米哈游、Dify、扣子等新 20 项）；Orca 图标 SHALL 为非空鲸鱼图形；图标来源 SHALL 限于 CC0/MIT 等明确可商用来源；排序 SHALL 保持现状（排序调整暂停）
