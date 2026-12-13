## MODIFIED Requirements

### Requirement: EXT-V2-1 manifest v2 字段与旧包兼容

扩展包 manifest SHALL 在既有 5 字段（`id`/`name`/`version`/`description`/`source`）之上支持 v2 字段：`schemaVersion`、`kind`、`contributes`、`permissions`、`minAppVersion`。`kind` SHALL 属于 `{config, registry, skill}`；旧包缺省 `schemaVersion` SHALL 视为 1、缺省 `kind` SHALL 视为 `skill`、缺省 `contributes`/`permissions` SHALL 视为空。`source` SHALL 保留为声明元数据（仍校验属于 `builtin|ai|user`），但 SHALL NOT 参与启用态、贡献投影与 SKILL 注入的安全判断——信任标签以宿主计算的 `verifiedSource` 为准。

manifest SHALL 支持 `execution` 声明档（由宿主从 `contributes` 自动推导，现有四类 contributes 推导为纯声明档），以及预留空槽 `skills` / `commands`：二者可出现但必须为空数组，非空 SHALL 被拒并聚合告警。旧 `schemaVersion`（1/2）包携带本 change 新增字段（如 `execution`）SHALL 按未知字段告警并忽略，SHALL NOT 拒绝整包；`schemaVersion: 3` 仍 SHALL 被拒绝，直到正式升版。旧 5 字段包的导入、列出与启用行为 SHALL 保持不变。

#### Scenario: 旧 5 字段包仍可用

- **WHEN** 用户导入一个只含 `id/name/version/description/source` 的包
- **THEN** 该包 SHALL 正常列出且默认启用，`kind` SHALL 显示为 `skill`，`contributes`/`permissions` SHALL 为空

#### Scenario: v2 包字段解析

- **WHEN** 用户导入一个含 `schemaVersion: 2`、`kind: "registry"`、非空 `contributes` 与 `permissions` 的包
- **THEN** 列表 SHALL 显示 `kind` 为 `registry` 与其声明的权限 scope 集合

#### Scenario: source 不再决定信任

- **WHEN** 用户包 manifest 写 `source: "builtin"`
- **THEN** 导入 SHALL 被拒并给出可读错误，该包 SHALL NOT 拿到内置徽章、SHALL NOT 被当作内置包静默跳过贡献

#### Scenario: 预留空槽非空拒收

- **WHEN** 某包 manifest 写 `"skills": ["x"]` 或 `"commands": ["y"]`
- **THEN** 该包 SHALL 被拒并出现一条聚合告警；写 `"skills": []` / `"commands": []` 时 SHALL 正常列出

#### Scenario: 旧包携带新字段

- **WHEN** 一个 `schemaVersion: 1` 或 `2` 的包携带 `execution` 字段
- **THEN** 该包 SHALL 正常列出，并出现一条未知字段告警；宿主推导的 `execution` 仍 SHALL 生效

### Requirement: EXT-V2-2 贡献声明、命令目录校验与权限 scope 白名单

`contributes` SHALL 仅允许四类声明：菜单项（`menus`）、工具条项（`toolbar`）、主题 token（`theme`）、片段（`snippets`），全部引用命令 id 或数据面 key。菜单项 `action` SHALL 存在于命令目录（`commands.default.json`）；主题 token SHALL 属于已声明 token，且值形状 SHALL 与 token 名一致——颜色 token 走颜色校验，`radius` 走长度形状，`shadow` 走阴影形状（声明与校验必须一致，不得出现「名单收但校验器拒」的矛盾）；片段 id SHALL 匹配 `[a-z0-9-]+`。每类贡献 SHALL 要求包声明对应权限 scope：`menus:add`、`toolbar:add`、`theme:write`、`snippets:add`；未声明对应 scope 的贡献项 SHALL 被拒并聚合为一条告警，包本身 SHALL 仍列出。

SKILL.md 注入 SHALL 受门控：仅当包 `kind == "skill"` 或包声明 `skill:inject` scope 时才注入 agent 上下文；`kind != skill` 且未声明该 scope 的包 SHALL NOT 注入。SKILL.md 长度超过宿主上限时 SHALL 截断到上限并聚合一条告警，SHALL NOT 整包拒绝。设置页 SHALL 提供「将注入哪些 SKILL」清单，逐包列出 id、名称、长度与是否注入；未注入的包 SHALL 显示原因（kind 不符 / 未声明 scope / 停用）。

#### Scenario: 缺 scope 的贡献被拒

- **WHEN** 某包声明工具条贡献但未声明 `toolbar:add`
- **THEN** 该工具条贡献 SHALL 被拒并出现一条聚合告警，其余已声明 scope 的贡献 SHALL 正常生效

#### Scenario: 未知命令 id 被拒

- **WHEN** 某包菜单项的 `action` 不在命令目录中
- **THEN** 该项 SHALL 被拒并告警，其余贡献 SHALL 不受影响

#### Scenario: radius/shadow 不再被颜色校验误拒

- **WHEN** 某包 theme 贡献写 `"radius": "8px"` 或 `"shadow": "0 1px 2px rgba(0,0,0,.2)"`
- **THEN** 该值 SHALL 被接受并生效；写 `"radius": "red"` 等非法形状时 SHALL 被拒并告警

#### Scenario: 非 skill 包默认不注入

- **WHEN** 一个启用包 `kind: "config"` 且未声明 `skill:inject`
- **THEN** 其 SKILL.md SHALL NOT 进入 agent 注入上下文，设置页清单 SHALL 把它列在「未注入」侧并显示原因

#### Scenario: 声明 scope 后注入

- **WHEN** 一个启用包 `kind: "config"` 且声明 `skill:inject`
- **THEN** 其 SKILL.md SHALL 进入注入上下文，设置页清单 SHALL 把它列在「已注入」侧

## ADDED Requirements

### Requirement: EXT-V2-6 卸载确认与备份

卸载扩展包与 AI 同 id 重新生成 SHALL 先备份、后删除：备份为目标包整目录复制到 `snapshots/extensions/<id>-<时间戳>/`（含 `manifest.json` 与 `SKILL.md`），备份成功后才执行删除；备份失败 SHALL 中止操作且旧包保持原状。设置页「卸载」SHALL 先展示确认卡，列出将删除的包名与贡献类别，用户确认后才执行。AI 同提示词重新生成同 id 包 SHALL 复用同一备份路径，不再「先删后写」。备份可从 `snapshots/extensions/<id>-<时间戳>/` 复制回 `extensions/<id>/` 恢复。

#### Scenario: 卸载前备份可恢复

- **WHEN** 用户在设置页点击某包的「卸载」并在确认卡上确认
- **THEN** `snapshots/extensions/<id>-<时间戳>/` SHALL 存在且含 `manifest.json` 与 `SKILL.md`，随后包目录才被删除；从备份复制回 `extensions/<id>/` 后该包 SHALL 重新列出且贡献恢复

#### Scenario: 备份失败中止

- **WHEN** 备份目标无法写入（如磁盘错误）
- **THEN** 卸载 SHALL 中止、旧包 SHALL 保持原状，界面 SHALL 出现可读错误

#### Scenario: 取消卸载

- **WHEN** 用户在确认卡上取消
- **THEN** 包 SHALL 保持原状，不产生备份也不删除

### Requirement: EXT-V2-7 extensions/ 文件指纹 watcher

宿主 SHALL 对 `extensions/` 下每个包的 `manifest.json` 与 `SKILL.md` 建立 per-file `(mtime, len)` 指纹并轮询；任一文件指纹变化时 SHALL 发 `extensions-changed` 事件，前端重载扩展与数据面。目录级 mtime SHALL NOT 作为判据（原地编辑不改变目录 mtime）。无指纹变化时 SHALL NOT 发事件。

#### Scenario: 原地编辑 SKILL 立即生效

- **WHEN** 用户在磁盘上原地编辑某启用包的 `SKILL.md` 且不重启应用
- **THEN** 宿主 SHALL 在轮询窗口内发 `extensions-changed`，设置页预览与注入上下文 SHALL 反映新内容

#### Scenario: 原地编辑 manifest 生效

- **WHEN** 用户在磁盘上原地编辑某包的 `manifest.json`（如改 `contributes`）
- **THEN** 列表与贡献投影 SHALL 在轮询窗口内随之更新，无需重启

#### Scenario: 无变化不刷屏

- **WHEN** 包内文件未发生任何变化
- **THEN** 宿主 SHALL NOT 发 `extensions-changed`
