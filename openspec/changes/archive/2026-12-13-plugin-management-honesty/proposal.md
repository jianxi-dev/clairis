## Why

扩展包管理面在「诚实与可信」上有 6 个 P0 级缺口（`docs/research/technical/plugin-system-design-review.md` §八 P0，2026-11-30 评审；交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §4 优先级 1），全部在现有零执行架构内可修，不需要引入代码执行：

- **卸载不可逆**：设置页「卸载」直接 `remove_extension_package` → `remove_dir_all`（`src-tauri/src/extension_packages.rs:1008`），无确认卡、无备份；AI 同提示词重新生成同 id 也先 `remove_dir_all` 旧目录（同文件 `:1159`）。点错即永久丢失包内 SKILL 与贡献，违反 D8「用户破坏性操作必有回退路径」。
- **来源可伪装**：`source` 由包自报，`validate_manifest` 接受任意 `builtin|ai|user`（同文件 `:191`）；用户包写 `builtin` 会拿到内置徽章且贡献/SKILL 被静默跳过（`enabled_skill_context_at` 跳过 `source == "builtin"`，`:1204`），写 `ai` 则拿到 AI 徽章。无宿主盖章的信任标签。
- **SKILL 是无门注入通道**：`enabled_skill_context_at`（`:1201`）对**所有**启用包无条件拼接 SKILL.md，不论 `kind`、不论 `permissions`，无长度上限；设置页只展示 SKILL 预览，没有「将注入哪些 SKILL」的清单。
- **无 manifest Schema / validate**：`validate_manifest` 只在导入路径（`resolve_import_source`）调用，直接落盘的 v3 包 list/加载不校验；`radius`/`shadow` 在 `DECLARED_TOKENS`（`src-tauri/src/extensions.rs:70`）里，但主题校验只接受颜色（`is_valid_color`，`:105`），声明与校验器矛盾。
- **`extensions/` 无 watcher**：配置（`spawn_config_watcher`）与数据面（`spawn_surfaces_watcher`）都有 500ms `(mtime, len)` 轮询，`extensions/` 没有；直接改磁盘上的 manifest/SKILL 不生效，要重启。
- **AI 工具面清单漂移**：`tool_schemas`（`src-tauri/src/ai_agent.rs:232`）手写「当前已登记: html-toolbar, menus, icons, capsules, reader-presets, care-scale, pane-modes, keybindings」8 个面，而 `SURFACES`（`src-tauri/src/surfaces.rs:151`）是 9 个（漏 `new-doc`）。

同时承接 Orca 对标两条结构项：E1（execution 声明档自动推导，O2）与 E2（预留空槽 `skills`/`commands` 占位 + 非空拒收，O3）。

## What Changes

- **P0-1 卸载确认 + 备份**：设置页「卸载」先弹确认卡（列出将删除的包名与贡献类别），确认后把包目录备份到 `snapshots/extensions/<id>-<时间戳>/` 再删除；AI 同 id 重新生成走同一备份路径，备份失败则中止且不删旧包。
- **P0-2 宿主盖章 `verifiedSource`**：新增宿主计算的 `verifiedSource`（文件夹/zip 导入 = `user`，仅 `generate_extension_package` 写出的包 = `ai`），用旁路标记（包目录内 sidecar 或宿主状态）承载，不写进 manifest；`source` 降级为声明元数据、不再用于安全判断；用户包 `source: "builtin"` 强制拒收；设置页徽章改读 `verifiedSource`。导出→再导入保持包内容严格相等，只是信任标签由宿主重新盖章。
- **P0-3 SKILL 注入门**：注入需满足 `kind == "skill"` 或声明 `skill:inject` scope（默认关闭）；SKILL.md 长度超上限时截断并聚合告警；设置页新增「将注入哪些 SKILL」清单（按包列出 id/名称/长度/是否注入）。明说「仅背景、不覆盖系统指令」是文案边界、不是安全边界。
- **P0-4 manifest JSON Schema + validate**：为 `ExtensionManifest` 提供 JSON Schema，新增 `validate` 命令/脚本（错误带字段路径）；同时修 `radius`/`shadow` 与颜色校验的矛盾——名单里声明的 token 必须给合法值形状，或从名单移除，二者取一并写入规格。
- **P0-5 `extensions/` per-file watcher**：照 `surfaces.rs` 的 per-file `(mtime, len)` 指纹轮询，对每个包的 `manifest.json` / `SKILL.md` 建指纹清单，变化时发 `extensions-changed`，前端重载扩展与数据面。
- **P0-6 AI 工具面清单去漂移**：`tool_schemas` 的面 id 清单从 `SURFACES` 生成（单一真相源），不手写；补对账测试锁定「工具描述面集合 = `SURFACES` 面集合」。
- **E1 execution 声明档**：manifest 增 `execution` 字段，由 `contributes` 内容自动推导——现有四类 contributes 推导为纯声明档；推导规则写入规格。
- **E2 预留空槽**：manifest 预留 `skills` / `commands` 空槽，字段可出现但必须为空数组，非空拒收 + 告警；旧 `schemaVersion` 包携带新字段（如 `execution`）按未知字段告警并忽略，`schemaVersion` 升 3 时才正式解析。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `extensions`：EXT-V2-1（manifest 字段与旧包兼容）——新增 `verifiedSource` 盖章语义、`execution` 声明档、`skills`/`commands` 预留空槽与未知字段告警规则；EXT-V2-2（贡献校验与权限 scope）——新增 `skill:inject` scope 与 SKILL 注入门；EXT-V2-4（启用态归属）——启用/停用与注入清单联动；新增「卸载确认与备份」「extensions/ 文件指纹 watcher」两条 requirement。

## Impact

- 规格：`openspec/specs/extensions/spec.md`（EXT-V2-1 / EXT-V2-2 / EXT-V2-4 修改 + 新增 2 条 requirement）。
- 代码：`src-tauri/src/extension_packages.rs`（卸载备份、verifiedSource、注入门、Schema/validate、execution 推导、空槽校验）、`src-tauri/src/extensions.rs`（radius/shadow 校验、SKILL 长度上限）、`src-tauri/src/ai_agent.rs`（面清单从 `SURFACES` 生成）、`src/components/SettingsView.tsx`（卸载确认卡、注入清单、徽章读 verifiedSource）、新增 `extensions/` watcher（挂载点待实现时核实，参照 `spawn_surfaces_watcher`）。
- 数据面：触及设置页注入清单/卸载确认/verifiedSource 徽章与可能的 config 落点，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧包行为保持不变）；无新增外部依赖；无数据库迁移。用户可见改动：卸载确认卡、注入清单、徽章文案。
