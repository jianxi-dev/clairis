## ADDED Requirements

### Requirement: CT-1 竞品主题格式解析与语义映射

系统 SHALL 提供竞品主题导入器，把三种竞品主题格式解析为标月主题包（`kind=theme`）：

- **Obsidian**：CSS 变量片段（`--background-primary` / `--background-secondary` / `--background-modifier-border` / `--text-normal` / `--text-muted` / `--text-faint` / `--interactive-accent` 等）。
- **Typora**：CSS 主题（`#write` / `:root` / `.theme` 选择器的变量与颜色声明，如 `--bg-color` / `--text-color` / `--code-background`）。
- **VSCode**：JSON 主题（`colors` 的 `editor.background` / `editor.foreground` / `sideBar.background` / `focusBorder` 等，与 `tokenColors` 的 `settings.foreground` / `settings.background`）。

每种格式 SHALL 维护一张**语义映射表**（宿主常量，非用户可配置面），把竞品颜色角色映射到 13 个已声明 `--app-*` token 的子集。映射 SHALL 按语义固定，SHALL NOT 按出现顺序或包 id 顺序决定。

任何无法映射到已声明 token 的竞品项 SHALL 被丢弃并聚合一条告警（含来源格式与原始键名），SHALL NOT 猜测映射、SHALL NOT 静默丢弃。映射后的 token 值 SHALL 过既有 `normalize_token_key` + `is_valid_token_value`（颜色 / `radius` / `shadow` 按名分派）；不能归一为单一颜色字面量的值（`var(--x)` / `url(...)` / 渐变等）SHALL 被丢弃并告警。映射结果为空（一个 token 都未映射上）SHALL 拒绝导入并给出可读错误，SHALL NOT 落盘。

解析产物 SHALL 与既有主题包同构：`kind=theme`、`contributes.theme`（`--app-*` token 子集）、`source: "user"`。`radius` / `shadow` SHALL NOT 参与竞品映射（竞品格式无对应语义角色），沿用内置基底默认，且不产生丢弃告警。

#### Scenario: Obsidian 变量映射

- **WHEN** 导入一个含 `--background-primary` / `--text-normal` / `--interactive-accent` 的 Obsidian CSS 片段
- **THEN** 这些变量 SHALL 按语义映射到对应 `--app-*` token，产出 `kind=theme` 的 `contributes.theme`

#### Scenario: 无法映射项丢弃并告警

- **WHEN** 竞品主题含无法映射到任何已声明 token 的颜色角色
- **THEN** 该项 SHALL 被丢弃并出现一条聚合告警（含来源格式与原始键名），其余可映射 token SHALL 正常产出

#### Scenario: 形状非法值丢弃

- **WHEN** 某竞品颜色值为 `var(--x)` / `url(...)` / 渐变等不能归一为单一颜色字面量的写法
- **THEN** 该 token SHALL 被丢弃并聚合告警，其余合法 token SHALL 正常产出

#### Scenario: 映射结果为空拒绝

- **WHEN** 竞品主题没有任何可映射到已声明 token 的颜色角色
- **THEN** 导入 SHALL 被拒绝并给出可读错误，`extensions/` SHALL 不产生新包

### Requirement: CT-2 导入前映射 diff 预览与确认落盘

导入前系统 SHALL 先执行**只读**预览（`preview_competitor_theme_import_at`），产出映射 diff，包含三分类：

- `mapped`：竞品项 → 标月 token + 值；
- `discarded`：无法映射 / 形状非法被丢弃的项（含可读原因）；
- `conflict`：目标 `extensions/<id>/` 已存在（将按 MIG-4 替换 + 旧版备份）。

设置页 SHALL 展示该 diff 并等用户确认后才落盘；用户取消时环境 SHALL 逐字节不变（不产生备份、不落盘）。确认后系统 SHALL 复用 `import_extension_package_at` 的暂存 + 原子 rename + 写前备份纪律落盘。

同名包 SHALL 按 MIG-4 处置：旧版先进 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败 SHALL 中止操作且旧包保持原状。

#### Scenario: 预览只读

- **WHEN** 用户对某竞品主题触发导入
- **THEN** 系统 SHALL 先返回 `mapped` / `discarded` / `conflict` diff，环境 SHALL 逐字节不变

#### Scenario: 取消不写入

- **WHEN** 用户在确认卡上取消
- **THEN** 环境 SHALL 保持原状，不产生备份也不落盘

#### Scenario: 确认后落盘并可激活

- **WHEN** 用户确认导入
- **THEN** 主题包 SHALL 落 `extensions/<id>/`（`kind=theme`），出现在设置页主题列表且可激活

#### Scenario: 同名包替换备份

- **WHEN** 导入的竞品主题 id 与当前环境已有包同名且用户确认
- **THEN** 旧版 SHALL 先备份到 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败时旧包 SHALL 保持原状且导入中止

### Requirement: CT-3 零执行与资源边界

竞品主题导入 SHALL NOT 执行竞品包内任何代码 / 脚本 / 外链资源。解析 SHALL 只读文本（CSS / JSON），产物 SHALL 只写标月 token 字面量。

zip 源 SHALL 走既有 `extract_zip`：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限（`MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES`）；任一超限 SHALL 使导入整体失败并聚合一条告警，SHALL NOT 产生部分文件。文件夹源 SHALL 走 `copy_dir`（拒绝符号链接）。

不支持的格式 / 缺关键文件 / 解析失败 SHALL 被拒绝并给出可读错误，SHALL NOT 落盘。

#### Scenario: 非法 zip 条目整体拒绝

- **WHEN** 竞品主题 zip 含绝对路径、`..` 穿越或符号链接条目
- **THEN** 导入 SHALL 整体被拒绝并聚合告警，SHALL NOT 产生部分文件

#### Scenario: 超限整体失败

- **WHEN** 竞品主题 zip 超过条目数 / 单文件 / 总字节上限
- **THEN** 导入 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分文件

#### Scenario: 产物不含可执行内容

- **WHEN** 检查导入产出的主题包
- **THEN** 包 SHALL 只含标月 token 字面量，SHALL NOT 含竞品 CSS / 脚本 / 外链资源

### Requirement: CT-4 IPC 边界与导入后激活

竞品主题导入的 IPC SHALL 遵守 O5 边界：前端 invoke SHALL 只传导入种类（`obsidian` / `typora` / `vscode`），路径 SHALL 由 Rust 侧文件对话框产生（`pick_competitor_theme_source`）。渲染进程 SHALL NOT 能传路径或指定任意文件。预览与导入 SHALL 为两个独立命令（`preview_competitor_theme_import` / `import_competitor_theme`），与 `preview_migration_import` / `import_migration_package` 同构。

导入成功后主题包 SHALL 出现在设置页主题列表，可被既有 `set_active_theme` 一键激活；导入本身 SHALL NOT 自动激活（激活是独立用户动作）。激活后 token SHALL 走既有三层合并（内置基底 → 激活包 → `theme.toml`）与既有 T3 对比度 / 合法性机检——本 change SHALL NOT 重复实现机检。

#### Scenario: 前端只传种类

- **WHEN** 用户触发「导入竞品主题」
- **THEN** 前端 invoke SHALL 只传导入种类，路径 SHALL 由 Rust 侧对话框产生；未知种类 SHALL 被拒并给出可读错误

#### Scenario: 导入后一键激活

- **WHEN** 导入成功后用户在设置页选择该主题并激活
- **THEN** `activeThemeId` SHALL 切到该包、对应 token 生效、前端 1 秒内重载；导入本身 SHALL NOT 改 `activeThemeId`

#### Scenario: 机检继承

- **WHEN** 导入主题被激活且某语义色对对比度低于 `docs/design/system/spec.md` §7.8 下限
- **THEN** 该 token SHALL 回退默认并聚合一条告警，整套主题 SHALL 仍可用（由既有 T3 机检处置）
