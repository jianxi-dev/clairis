# 需求输入包 — extension-package-v2

## 来源可追溯

- 实施计划：`docs/delivery/plans/malleability-delivery-plan.md` §3 M6（`ExtensionManifest` 增 `schemaVersion/kind/contributes/permissions/minAppVersion`；权限 scope 按面定义；启用态迁 `settings.extensions.<id>.enabled`；旧包 5 字段兼容读取；零代码执行）、§4 序 5。
- 设计稿：`docs/design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md` §4.2（manifest 字段统一 + 权限声明）、§4.3（加载管线：同步扫描、逐包读 manifest、校验权限、解析数据）、§4.7（风险评估：加载期校验 + 只读扩展面 + 聚合告警）。
- 前序 change：`surface-migration-batch2-v1`（B4，已归档）交付数据面底座（`SURFACES` + `load_surface` + 面级热应用 + 快照），本 change 的 contributes 投影复用该底座。
- 维护者裁定：2026-11-29 会话启动，B5/M6 为下一张可开工票（计划 §3 状态对账 + §4 序 5）。

## 空白显式化

- 无遗留 `open-question`：字段名（`kind` vs `type`）、落点目录（`extensions/` vs `data/plugins/`）、权限 scope 清单、启用态存储媒介、旧包缺省值、minAppVersion 版本源由下方对账表 1–8 条给出处置；第 9 条（Obsidian 插件兼容）按暂缓处理，裁决另立 #1804，不在本 change 范围。
- 明确不做：目录迁移到 `data/plugins/`（记为后续独立变更）；写入用户面文件（`menus.default.json` / `icons.default.json` 等）；执行包内任何内容；新增 `export-menu` 面或任何新数据面；M7 loader 元数据（另属 `surface-loader-complete-v1`）；Obsidian 社区插件（含 `main.js` 执行）兼容——与「零代码执行」/设计 C4 冲突，另立 #1804。

## 一手证据

- 现状 manifest 5 字段：`src-tauri/src/extension_packages.rs:50-57`（`ExtensionManifest { id, name, version, description, source }`，`#[serde(rename_all = "camelCase")]`）。
- 停用标记：`src-tauri/src/extension_packages.rs:26`（`DISABLED_MARKER = ".disabled"`）、`:160-162`（`package_enabled` = 标记文件不存在）、`:534-556`（`set_extension_package_enabled_at` 写/删标记）。
- 列表与读取：`src-tauri/src/extension_packages.rs:231-276`（`list_extension_packages_at`）、`:143-158`（`read_package_dir` 读 `manifest.json` + `SKILL.md`）、`:184-195`（`to_package`）、`:199-222`（`builtin_packages` 两个内置包）。
- 导入/导出/生成：`src-tauri/src/extension_packages.rs:371-423`（`import_extension_package_at`）、`:608-620`（`package_extension_package_at`）、`:682-728`（`generate_extension_package_at`）。
- 技能注入：`src-tauri/src/extension_packages.rs:741-750`（`enabled_skill_context_at` 只注入 `enabled && source != "builtin"` 的包）；消费点 `src-tauri/src/commands/ai_agent_cmd.rs:74`。
- 文件型扩展点扫描：`src-tauri/src/extensions.rs:366-378`（`scan_extensions`）、`:237-267`（`scan_snippets`）、`:272-313`（`scan_templates`）、`:315-363`（`scan_theme`）；主题 token 白名单 `src-tauri/src/extensions.rs:70-84`（`DECLARED_TOKENS` 13 个）、键规范化 `:88-101`（`normalize_token_key`）、颜色白名单 `:105-127`（`is_valid_color`）。
- 数据面底座：`src-tauri/src/surfaces.rs:55-60`（`SurfaceSpec { id, default_file, shape }`）、`:62-108`（`SURFACES` 9 面）、`:525-541`（`command_catalog_ids`）、`:544-549`（`menu_action_allowed`）、`:552-579`（`validate_menu_item`）、`:412-439`（`validate_toolbar_item`）、`:1973-1993`（`load_surface`）、`:1996-2001`（`load_all`）、`:1140-1160`（`materialize`）。
- 命令目录：`src-tauri/src/resources/commands.default.json:2`（`schemaVersion: 1`），`commands` 数组 91 项（含 `scope`）。
- 配置写边界：`src-tauri/src/config.rs:14-113`（`AppConfig`，无 `extensions` 字段）、`:1061-1086`（`known_config_keys` 从 `AppConfig::default()` 序列化派生）、`:1092-1135`（`validate_patch_keys`）、`:1160-1182`（`apply_patch_at`）、`:1021-1057`（`nested_defaults` 显式登记 `skip_serializing_if` 字段的形状）、`:2654-2670`（自由键容器 `capabilities` / `propAliasMap` 的 patch 用例）。
- 启用态消费端（前端）：`src/components/SettingsView.tsx:83-91`（`ExtensionPackage` 接口）、`:415-424`（`togglePackage` 调 `set_extension_package_enabled`）、`:562-600`（列表行渲染，含 `extension-toggle`）。
- 主题 token 消费端（前端）：`src/lib/extensions/bundle.ts:88-98`（`loadExtensionBundle`）、`src/lib/extensions/theme-tokens.ts:104-125`（`applyThemeTokens`）、`src/App.tsx:375-379`（启动应用）。
- 既有 e2e：`e2e/extensions-manage.spec.ts:97-169`（内置列表/导入/开关/卸载/导出/预览）、`:171-236`（AI 生成）；mock 桥 `e2e/mocks/tauri-mock.js:267-289`（`extensionPackages`）、`:734-790`（扩展包命令 mock）。
- 既有 Rust 用例：`src-tauri/src/extension_packages.rs:866-1397`（`mod tests`，24 个 `#[test]`）。

## 冲突显式

1. **字段名 `type` vs `kind`**：设计稿 §4.2 写 `type`（config/registry/skill），计划 §3 M6 写 `kind`。裁决：采用 `kind`（M6 为实施依据），旧包缺省 `skill`。
2. **落点目录 `extensions/` vs `data/plugins/`**：设计稿 §4.1/§4.3 裁定 `data/plugins/`；现状是 `<config_base>/extensions/<id>/`（`extension_packages.rs:96-98`），且 `navigation` 规格「扩展管理」与 24 条 Rust 用例均绑定该目录。裁决：保持 `extensions/`，目录迁移记为后续独立变更，不在本 change。
3. **contributes 应用方式（投影 vs 写文件）**：若把贡献写进 `menus.default.json` / `icons.default.json` 会违反 data-surface「单一落点」原则（`docs/agents/data-surface.md` §三约束 4：避免双写）。裁决：加载期投影到有效集合，不写用户面文件；停用即移除投影。
4. **权限 scope 清单**：计划 §3 M6 只列 `menus:add`、`theme:write`、`snippets:add` 三类，但 contributes 含工具条项（四类贡献）。裁决：补 `toolbar:add`，共四 scope；未声明对应 scope 的贡献项被拒并聚合告警。
5. **启用态存储媒介**：计划写 `settings.extensions.<id>.enabled`，现状是 `.disabled` 标记文件。裁决：新增 `AppConfig.extensions`（`HashMap<String, ExtensionState>`），读取优先级 `settings.extensions.<id>.enabled` > 旧 `.disabled` 标记 > 默认启用；旧标记只读兼容、不清除。
6. **`validate_patch_keys` 白名单派生约束**：`known_config_keys()` 从 `AppConfig::default()` 序列化派生（`config.rs:1061-1086`），`Option` + `skip_serializing_if = "Option::is_none"` 会把键藏出白名单（#1611 实测，`config.rs:1044-1046` 注释）。裁决：`extensions` 用 `#[serde(default)]` 的具名 HashMap（default 给 `Some(HashMap::new())`），勿用 `Option` + `skip_serializing_if`。
7. **minAppVersion 版本源**：仓库无 `VERSION` 文件；`src-tauri/tauri.conf.json:4` 与 `package.json:4` 均为 `0.4.0`。裁决：实现时取 `src-tauri/tauri.conf.json` 的 `version`（与打包产物一致）；高于宿主则跳过该包贡献并聚合告警。
8. **零代码执行**：沿用 `extension_packages.rs:4`（「绝不执行包内任何内容」）与 `extensions.rs:3`（「不执行任何文件内容、不写任何文件」）；contributes 只是 JSON 声明，全部引用命令 id / 数据面 key / 合法主题 token / 片段 id。
9. **Obsidian 插件兼容**：用户希望「插件最好能兼容 obsidian 的插件」，候选路径为数据面导入 vs 代码级运行时；Obsidian 社区插件含 `main.js` 执行，与本 change「零代码执行」及设计 C4 铁律直接冲突。裁决：暂缓，另立裁决票 #1804；本 change 只做 manifest v2，Obsidian 列入 Out of Scope。

## 验收锚点

见 `openspec/changes/extension-package-v2/anchors.md`：A-1.1…A-5.2（exact / state-machine），来源为计划条款、规格条款、设计稿章节与本次实测 `file:line`。无 perceptual 锚点（无 baseline PNG），故不建 `baseline/` 目录。
