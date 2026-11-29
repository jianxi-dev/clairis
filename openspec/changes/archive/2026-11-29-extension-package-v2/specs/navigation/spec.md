## MODIFIED Requirements

### Requirement: 扩展管理

扩展 SHALL 为文件夹形态（manifest.json + SKILL.md）可打包传播；导入 SHALL 支持拖入文件夹/.zip 或点击选择并即启用（无安装步骤）；管理列表 SHALL 含名称/来源徽章（内置|AI 生成）/启用开关/打开文件夹/卸载；SHALL 支持导出/分享自定义扩展打包；AI 生成 SHALL 为输入一句话→生成中→新扩展卡（默认启用）+ SKILL.md 预览。扩展目录扫描与列表命令 SHALL 消费既有扩展点基建，不重复实现。

启用开关 SHALL 读写 `settings.extensions.<id>.enabled`；停用某包 SHALL 立即移除其全部已声明贡献（菜单项/工具条项/主题 token/片段），重新启用 SHALL 恢复。旧包（缺 v2 字段）SHALL 仍列出且默认启用，其 `.disabled` 标记 SHALL 只读兼容。列表 SHALL 额外显示包的 `kind`（`config|registry|skill`）与声明的权限 scope 集合；加载期被拒的贡献与版本过高的包 SHALL 在扩展区显示聚合告警。

#### Scenario: 拖入即启用

- **WHEN** 用户把含 manifest.json 与 SKILL.md 的文件夹拖入设置·扩展区
- **THEN** 扩展 SHALL 出现在列表且默认启用，无安装步骤

#### Scenario: 卸载

- **WHEN** 用户对某 AI 生成扩展点击卸载
- **THEN** 该扩展 SHALL 从列表消失且其文件被移除

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某含菜单项/主题 token/片段贡献的包的启用开关
- **THEN** 该包的菜单项、主题 token 与片段 SHALL 同时从界面消失；重新启用后 SHALL 恢复
