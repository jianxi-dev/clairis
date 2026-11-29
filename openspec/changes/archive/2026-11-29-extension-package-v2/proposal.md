## Why

扩展包现状只有 5 字段 manifest（`src-tauri/src/extension_packages.rs:50`），能力通路只有整包 `SKILL.md` 注入 AI 上下文；启用态是包目录内的 `.disabled` 标记文件，不进 `settings.json`，AI 的 `patch_config` 通路碰不到。设计稿 §4.2 要求的 `permissions` 声明与宿主白名单校验完全缺失，任何包都能借 AI 生成写入任意内容。计划 §3 M6 与 §4 序 5 把本 change 列为 B5 下一张可开工票。

## What Changes

- manifest v2：保留原 5 字段，新增 `schemaVersion`、`kind`、`contributes`、`permissions`、`minAppVersion`；`kind ∈ {config, registry, skill}`，旧包缺省 `skill`。
- `contributes` 四类声明（菜单项 / 工具条项 / 主题 token / 片段），全部引用命令 id 或数据面 key；加载期投影到有效集合，不写用户面文件，停用即移除投影。
- 权限 scope 四类：`menus:add`、`toolbar:add`、`theme:write`、`snippets:add`；未声明对应 scope 的贡献项被拒并聚合告警。
- 启用态迁 `settings.extensions.<id>.enabled`（`AppConfig.extensions`）；读取优先级 settings > 旧 `.disabled` 标记 > 默认启用；旧标记只读兼容。
- `minAppVersion` 高于宿主版本则跳过该包贡献并聚合告警。
- 零代码执行沿用：contributes 只是 JSON 声明，绝不执行包内任何内容。
- **BREAKING**（行为面）：无。旧包（5 字段）导入/列出/启用行为不变；默认键位、默认菜单、默认主题均不变。

## Capabilities

### New Capabilities

（无。贡献注册与权限归入既有 `extensions` 能力；启用态管理归入既有 `navigation` 的「扩展管理」要求。）

### Modified Capabilities

- `extensions`: 新增 EXT-V2-1..5（manifest v2 字段与旧包兼容；贡献声明与权限 scope 白名单；加载期投影与停用移除；零代码执行与 minAppVersion 拒绝路径）。
- `navigation`: 「扩展管理」要求 MODIFIED——启用开关读写 `settings.extensions.<id>.enabled`，停用即移除贡献，列表增显 `kind` 与声明权限。

## Impact

- Rust：`src-tauri/src/extension_packages.rs`（manifest 结构 + 校验 + 投影 + 启用态读取）、`src-tauri/src/config.rs`（`AppConfig.extensions` + `known_config_keys` 派生 + `validate_config`）、`src-tauri/src/extensions.rs`（片段/主题 token 投影消费）、`src-tauri/src/surfaces.rs`（菜单/工具条投影注入 `load_surface`）。
- 前端：`src/components/SettingsView.tsx`（列表显示 kind/权限 + 告警）、`src/lib/extensions/bundle.ts` / `theme-tokens.ts`（投影消费）、`src/lib/dataSurfaces/store.ts`（投影后有效集合）。
- 规格与制品：`extensions` / `navigation` delta；`anchors.md` + `conformance.json` + `conformance.lock`。
- 兼容：旧 5 字段包读取不变；`.disabled` 标记只读兼容；默认启用不变；既有 24 条 Rust 用例保持绿。
