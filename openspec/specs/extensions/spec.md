# extensions — 数据文件扩展点当前规格

## Purpose

P0 只做「放一个文件到某个目录就生效」的三类扩展：`snippets`（斜杠菜单额外命令）、
`templates`（新建页模板）、`theme.toml`（主题 token 覆盖），外加内置能力的幂等开关。
数据文件不执行任何代码，单文件非法只跳过该文件。

## 设计来源与参考

- `openspec/changes/extension-points/design.md`（D1–D6）
- `docs/research/technical/plugin-management-benchmark.md`
- Rust 侧实现：`src-tauri/src/extensions.rs`；前端：`src/lib/extensions/`、`src/editors/user-extensions.ts`
## Requirements
### Requirement: X-1 数据文件扩展点

系统 SHALL 从 `~/.config/clairis/snippets/*.md` 与 `~/.config/clairis/templates/*.md` 读取用户扩展，且 SHALL NOT 执行其中的任何代码。snippets SHALL 以 frontmatter 声明的 `id`/`label`/`keywords` 出现在斜杠菜单中，插入 SHALL 为单事务且可撤销；templates SHALL 以文件名作为模板名，并支持 `{{date}}` 与 `{{title}}` 两个占位符。单个文件格式非法 SHALL 只跳过该文件并记录原因，不得影响其它文件或启动。

#### Scenario: 放入 snippet 即可用

- **WHEN** 用户把带 `id/label` frontmatter 的 Markdown 放进 `~/.config/clairis/snippets/`
- **THEN** 斜杠菜单 SHALL 出现该命令，插入后源码等于文件正文，其余行逐字节不变

#### Scenario: 非法文件隔离

- **WHEN** 同一目录里有一个缺少 `id` 的文件
- **THEN** 该文件 SHALL 被跳过并在设置里列出原因，其它扩展 SHALL 正常可用

#### Scenario: 模板占位替换

- **WHEN** 用户选择名为 `周报` 的模板新建文件 `2026-11-02.md`
- **THEN** `{{title}}` SHALL 替换为 `2026-11-02`，`{{date}}` SHALL 替换为当天日期，未知占位符原样保留

### Requirement: X-2 主题 token 覆盖

系统 SHALL 支持 `~/.config/clairis/theme.toml` 覆盖内置设计 token；只接受已声明的 `--app-*` 名与合法颜色值，未知键或非法值 SHALL 被忽略并聚合为一条告警，不得导致样式崩溃或应用启动失败。

#### Scenario: 合法覆盖生效

- **WHEN** `theme.toml` 写入 `accent = "#c2410c"`
- **THEN** 界面的 `--app-accent` SHALL 生效，内置 CSS 文件不被修改

#### Scenario: 非法值被忽略

- **WHEN** `theme.toml` 写入 `accent = "url(http://evil)"` 或未声明的键
- **THEN** 该键 SHALL 被忽略，其余合法键仍生效，并产生一条聚合告警

### Requirement: X-3 核心能力开关

系统 SHALL 为内置能力提供幂等的 `enable()/disable()`，默认全开，入口位于设置深处，不出现常驻 UI、弹窗或红点。关闭能力 SHALL 移除其扩展与监听，但 SHALL NOT 删除用户数据。

#### Scenario: 关闭再打开

- **WHEN** 用户关闭「图表水合」后再打开
- **THEN** 关闭后图不再渲染、源码仍可见；重新打开后恢复渲染，且不出现重复监听或重复 DOM

#### Scenario: 默认全开

- **WHEN** 用户首次安装并未进入设置
- **THEN** 所有内置能力 SHALL 处于开启状态，界面上 SHALL NOT 出现任何常驻开关入口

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

### Requirement: EXT-V2-3 加载期投影与停用移除

启用包的 `contributes` SHALL 在加载期投影到有效集合：菜单项进入 `menus` 面有效集合、工具条项进入 `html-toolbar` 面有效集合、主题 token 进入主题 token 应用输入、片段进入片段集合。投影 SHALL NOT 写入用户面文件（`menus.default.json` / `icons.default.json` 等），SHALL NOT 修改默认文件。包停用后其贡献 SHALL 立即从有效集合移除；重新启用后恢复。

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某包的启用开关
- **THEN** 该包的菜单项、工具条项、主题 token 与片段 SHALL 同时从界面消失，默认项 SHALL 不残留

#### Scenario: 不写用户面文件

- **WHEN** 某启用包含贡献菜单项
- **THEN** `user/menus.json` 与 `menus.default.json` SHALL 逐字节不变，投影只在加载期合成

### Requirement: EXT-V2-4 启用态归属

启用态 SHALL 由 `settings.extensions.<id>.enabled` 承载（`AppConfig.extensions`）。读取优先级 SHALL 为：`settings.extensions.<id>.enabled` > 包目录内旧 `.disabled` 标记 > 默认启用。旧 `.disabled` 标记 SHALL 只读兼容、不被清除。`patch_config` 写 `extensions.<id>.enabled` SHALL 成功（该键须在补丁写边界白名单内可见）。

#### Scenario: settings 优先于旧标记

- **WHEN** 某包目录含 `.disabled` 标记但 `settings.extensions.<id>.enabled` 为 `true`
- **THEN** 该包 SHALL 视为启用，标记文件 SHALL 保留不被删除

#### Scenario: 补丁写启用态

- **WHEN** 通过 `patch_config` 写 `{"extensions": {"<id>": {"enabled": false}}}`
- **THEN** 写入 SHALL 成功且不报未知配置键，该包贡献 SHALL 随即移除

### Requirement: EXT-V2-5 零代码执行与 minAppVersion 拒绝路径

扩展包贡献 SHALL 仅为 JSON 声明，宿主 SHALL NOT 执行包内任何内容。`minAppVersion` 高于宿主应用版本时，该包的全部贡献 SHALL 被跳过并聚合为一条告警，SHALL NOT 崩溃、SHALL NOT 影响其他包。等于或低于宿主版本时 SHALL 正常生效。

#### Scenario: 版本过高跳过并告警

- **WHEN** 某包 `minAppVersion` 高于当前宿主版本
- **THEN** 该包贡献 SHALL 全部跳过，设置页 SHALL 出现一条可读告警，其他包 SHALL 正常生效

#### Scenario: 零代码执行

- **WHEN** 审查贡献消费路径
- **THEN** 宿主 SHALL 只读取 JSON 声明并投影，SHALL NOT 执行包内脚本、命令或任何内容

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

