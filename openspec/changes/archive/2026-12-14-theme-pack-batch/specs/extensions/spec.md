## ADDED Requirements

### Requirement: TP-1 主题包（kind=theme）与内置主题收编

扩展包 `kind` 闭集 SHALL 由 `{config, registry, skill}` 扩为 `{config, registry, skill, theme}`。`kind=theme` 的包 SHALL 复用 `contributes.theme`，一包一套 token，作为可激活的整套主题基底。主题包 `contributes.theme` 的每个 token SHALL 经 `normalize_token_key` + `is_valid_token_value` 校验（颜色 / `radius` / `shadow` 按名分派），非法项 SHALL 被拒并聚合一条告警，包本身 SHALL 仍列出。主题包 SHALL 声明 `theme:write` scope，缺 scope 的贡献 SHALL 被拒并告警。

内置默认主题 SHALL 收编为 builtin 主题包 `builtin-theme`（`kind=theme`，`contributes.theme` = 现有默认 token 集），`verified_source=builtin`，作为基底与兜底。包 id SHALL 沿用 `[a-z0-9-]+` 与 `builtin-` 占用检查。

#### Scenario: kind=theme 包可导入并列出

- **WHEN** 用户导入一个 `kind: "theme"`、含合法 `contributes.theme` 的包
- **THEN** 该包 SHALL 正常列出且可激活，其 token 作为一整套基底参与生效集合

#### Scenario: 非法 token 被拒但包仍列出

- **WHEN** 某 `kind=theme` 包的 `contributes.theme` 含未声明键或非法值（如 `accent = "url(http://evil)"`）
- **THEN** 该 token SHALL 被拒并出现一条聚合告警，其余合法 token 与该包 SHALL 正常列出

#### Scenario: 内置主题作为兜底

- **WHEN** 系统无任何激活主题包
- **THEN** 生效 token SHALL 为 `builtin-theme` 的整套默认 token，设置页主题列表 SHALL 显示内置主题

### Requirement: TP-2 activeThemeId 选择层与省略即派生

系统 SHALL 引入 `activeThemeId`（`user/settings.json` 顶层，缺省 `None` = 内置基底）。生效 token 的合并顺序 SHALL 为：**内置基底主题 → 当前激活主题包（整套）→ `theme.toml`**（后者覆盖前者）。未激活的主题包 SHALL NOT 参与生效集合。`activeThemeId` 指向的包必须已启用，否则 SHALL 回落内置基底并聚合一条告警；未知 id SHALL 同样回落 + 告警，不阻塞启动。

主题包 SHALL 只需声明关键 token（`--app-bg` / `--app-text` / `--app-accent` 等），其余 token SHALL 按 `docs/design/system/spec.md` 的语义关系派生；派生缺失关键 token 时 SHALL 回落内置基底对应值并聚合告警。派生结果 SHALL 仍被 `theme.toml` 覆盖。

`activeThemeId` 若为 `skip_serializing_if = "Option::is_none"` 的顶层字段，SHALL 同步登记进 `nested_defaults()`，使 `patch_config` 不误判为未知键。

#### Scenario: 切换激活包生效整套基底

- **WHEN** 用户把 `activeThemeId` 切到某主题包
- **THEN** 该包整套 token SHALL 生效（覆盖内置基底），未激活包 token SHALL 不出现，前端 1 秒内重建 token 表

#### Scenario: 省略即派生

- **WHEN** 某激活主题包只声明 `--app-bg` / `--app-text` / `--app-accent`
- **THEN** 其余 token SHALL 按 spec 语义关系派生补齐，视觉与包声明一致

#### Scenario: 未知 id 回落

- **WHEN** `activeThemeId` 指向未知或未启用的包
- **THEN** 生效 token SHALL 回落内置基底，出现一条可读告警，应用 SHALL NOT 崩溃或阻塞启动

#### Scenario: 补丁写 activeThemeId

- **WHEN** 通过 `patch_config` 写 `{"activeThemeId": "<id>"}`
- **THEN** 写入 SHALL 成功且不报未知配置键，重启后 `activeThemeId` 保持

### Requirement: TP-3 主题 token 对比度与合法性机检

导入 / AI 生成 / 激活切换时，系统 SHALL 对「激活包 + `theme.toml`」的最终 token 集合跑机检：

1. **单色值**：token 值必须是单一颜色字面量（`#rgb` / `#rrggbb` / `rgb()` / `rgba()` / `hsl()` / `hsla()` / 具名色），复用 `is_valid_color`。
2. **禁函数式值**：SHALL 拒绝 `url(` / `expression(` / `var(` 等可注入 CSS 的值。
3. **前景 / 背景对比**：语义色对下限 SHALL 引 `docs/design/system/spec.md` §7.8（正文 4.5 / 大字 3 / 增强 7 三档），不在此复制数值。

不达标处置 SHALL 为：该 token 回退默认值并聚合一条告警，SHALL NOT 整包拒绝。`radius` / `shadow` SHALL 消费既有 `is_valid_token_value` 的名分派校验。

#### Scenario: 非法值回退并告警

- **WHEN** 某 token 值为 `url(http://evil)` 或未声明的函数式值
- **THEN** 该 token SHALL 被拒并聚合告警，其余合法 token SHALL 正常生效

#### Scenario: 对比不达标回退默认

- **WHEN** 某语义色对的 WCAG 对比度低于 §7.8 下限
- **THEN** 该 token SHALL 回退默认值并聚合一条告警，整套主题 SHALL 仍可用

### Requirement: TP-4 P1-8 冲突合并规则

主题 / 片段重复 SHALL NOT 再「先到先得静默」。manifest SHALL 支持可选 `priority`（整数，缺省 0）；同 key 冲突时 `priority` 高者胜，**包 id 顺序 SHALL NOT 隐式决定胜负**。manifest SHALL 支持显式 `conflicts` 声明（同 id / 同 key 的已知冲突列表）；未声明 `priority` 且无显式冲突声明时，SHALL 回落内置基底并聚合一条告警。被覆盖 / 被丢弃的项 SHALL 走既有 `warnings` 通道聚合，SHALL NOT 静默丢弃。片段同 id 重复 SHALL 沿用 id 去重并聚合告警。

#### Scenario: priority 裁决

- **WHEN** 两个主题包声明同 key 不同 `priority`
- **THEN** `priority` 高者 SHALL 生效，包列表顺序变化 SHALL NOT 改变胜负结果

#### Scenario: 无声明冲突回落

- **WHEN** 两个主题包声明同 key、同 `priority` 且无显式 `conflicts`
- **THEN** 该 key SHALL 回落内置基底并出现一条聚合告警，SHALL NOT 静默先到先得

#### Scenario: 冲突可观测

- **WHEN** 任一冲突发生
- **THEN** 被覆盖 / 被丢弃的项 SHALL 在告警中可读列出，无冲突时 SHALL NOT 产生告警

### Requirement: TP-5 设置页主题管理入口

设置页「外观」分区 SHALL 新增主题列表（内置 / 已安装 / 导入）+ 一键切换（写 `activeThemeId`）+ 从文件导入。切换 SHALL 触发 `config-changed` / `extensions-changed`，前端 1 秒内重载。导入时前端 invoke SHALL 只传导入种类，路径 SHALL 由 Rust 侧对话框产生（O5 边界）；导入后主题包 SHALL 落 `extensions/<id>/` 并可激活。同 id 冲突 SHALL 遵循 TP-4。系统 SHALL NOT 提供主题市场、常驻 UI 或边栏零弹窗。

#### Scenario: 一键切换

- **WHEN** 用户在设置页「外观」选择某主题包
- **THEN** `activeThemeId` SHALL 切到该包，对应 token 生效，前端 1 秒内重载；切回内置基底后默认 token 恢复

#### Scenario: 从文件导入

- **WHEN** 用户触发「从文件导入」并选定一个主题包文件
- **THEN** 前端 invoke 只传导入种类、路径由 Rust 侧产生；导入后包出现在主题列表且可激活；非法包被拒并聚合告警

### Requirement: TP-6 与 theme.toml 的关系（基底 + 覆盖）

`theme.toml` SHALL 保持**最高优先级覆盖层**，维持现状语义（白名单 token + AI 可直写 + 扫描即生效）。主题包与 `theme.toml` 是「基底 + 覆盖」关系：主题包提供成套基底，`theme.toml` 只覆盖 token 值。系统 SHALL NOT 迁移或废弃 `theme.toml`，SHALL NOT 双写（`theme.toml` 不承载主题包文件、不复制激活包内容）。`theme`（明暗模式）字段语义 SHALL 保持不变。

#### Scenario: theme.toml 覆盖激活包

- **WHEN** 激活某主题包且 `theme.toml` 含同名 token
- **THEN** `theme.toml` 的值 SHALL 覆盖激活包值，`theme.toml` 文件本身 SHALL 不被改写

#### Scenario: 无双写

- **WHEN** 检查 `theme.toml` 与激活主题包
- **THEN** `theme.toml` SHALL 只含 token 值覆盖，SHALL NOT 含主题包文件副本；`theme` 字段行为 SHALL 与现状一致
