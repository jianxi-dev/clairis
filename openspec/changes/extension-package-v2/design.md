## Context

扩展包现状：`ExtensionManifest` 5 字段（`extension_packages.rs:50-57`），启用态 = 包目录内 `.disabled` 标记（`:26`、`:160-162`、`:534-556`），能力通路只有 `enabled_skill_context_at`（`:741-750`）把整包 `SKILL.md` 注入 AI 上下文。数据面底座已就绪（`surfaces.rs:62-108` 的 9 面 + `load_surface` + 面级快照），文件型扩展点扫描已就绪（`extensions.rs:366-378` 的 snippets/templates/theme），配置三层（defaults/user/state + 快照）与 `patch_config` 写边界已就绪（`config.rs:1061-1135`）。

缺口：包无法声明贡献；权限无边界；启用态不在配置面；`contributes` 若写用户面文件会与数据面「单一落点」原则冲突（`docs/agents/data-surface.md` §三约束 4）。

## Goals / Non-Goals

**Goals:**

- manifest v2 字段落地，旧 5 字段包行为不变。
- 四类贡献（菜单/工具条/主题/片段）声明式注册，加载期投影到有效集合，停用即移除。
- 权限 scope 白名单：未声明对应 scope 的贡献被拒并聚合告警。
- 启用态迁 `settings.extensions.<id>.enabled`，settings 优先、旧 `.disabled` 只读兼容、默认启用。
- `minAppVersion` 拒绝路径：高于宿主则跳过该包贡献并告警，不崩溃、不影响其他包。
- 零代码执行沿用。

**Non-Goals:**

- 不迁目录到 `data/plugins/`；不写用户面文件；不执行包内内容。
- 不新增数据面（含 `export-menu`）；不做 M7 loader 元数据。
- 不做包签名/信任门、包内脚本沙箱。
- 不做 Obsidian 社区插件兼容（含 `main.js` 执行，与零代码执行/C4 冲突；另立 #1804）。

## Decisions

### D1 manifest 字段与 `kind`

v2 = 现 5 字段（`id/name/version/description/source`）保留 + 新增 `schemaVersion`、`kind`、`contributes`、`permissions`、`minAppVersion`。设计稿 §4.2 写 `type`，计划 §3 M6 写 `kind` → 采用 `kind`（M6 为实施依据）；`kind ∈ {config, registry, skill}`，旧包缺省 `skill`。

### D2 落点目录保持 `extensions/`

保持 `<config_base>/extensions/<id>/`（`extension_packages.rs:96-98`），不做目录迁移。设计稿 §4.1/§4.3 的 `data/plugins/` 记为后续独立变更。理由：迁移会破坏既有用户包、`navigation` 规格「扩展管理」与 24 条 Rust 用例（`extension_packages.rs:866-1397`）。

### D3 contributes 加载期投影，不写用户面文件

`contributes` 在加载期投影到有效集合：菜单项投影进 `load_surface("menus")` 的有效项、工具条项投影进 `html-toolbar`、主题 token 投影进 `applyThemeTokens` 的输入、片段投影进 `scan_extensions` 的 snippets。**不写** `menus.default.json` / `icons.default.json` 等用户面文件；停用即移除投影。守住 data-surface「单一落点」原则，避免双写。

### D4 权限 scope 四类

四类贡献四 scope：`menus:add`、`toolbar:add`、`theme:write`、`snippets:add`。计划只列 3 个、漏 `toolbar:add` → 补齐（计划自相矛盾，已在冲突列记录）。未声明对应 scope 的贡献项 SHALL 被拒并聚合告警；包级 `permissions` 为 scope 数组。

### D5 启用态存储与写边界约束

新增 `AppConfig.extensions`（`HashMap<String, ExtensionState>`，`ExtensionState { enabled: bool }`）。读取优先级：`settings.extensions.<id>.enabled` > 旧 `.disabled` 标记文件 > 默认启用。旧标记只读兼容、不清除。

**重要约束**：`validate_patch_keys` 从 `known_config_keys()` 派生白名单（`config.rs:1061-1086`），而 `known_config_keys()` 从 `AppConfig::default()` 序列化结果派生。`Option` + `skip_serializing_if = "Option::is_none"` 会把键藏出白名单（#1611 实测，`config.rs:1044-1046` 注释与 `nested_defaults` 的显式登记）。故 `extensions` 必须在默认序列化中可见：用 `#[serde(default)]` 的具名 HashMap，`AppConfig::default()` 给 `HashMap::new()`；勿用 `Option` + `skip_serializing_if`。若漏掉，`patch_config` 会报「未知配置键 extensions」。

### D6 旧包兼容

缺 `schemaVersion` 视为 1；缺 `kind` 视为 `skill`；缺 `contributes`/`permissions` 视为空；`source` 保留原语义（`builtin|ai|user`）。旧 5 字段包导入/列出/启用行为不变（既有 24 条用例保持绿）。

### D7 minAppVersion 拒绝路径

`minAppVersion` 与宿主应用版本比较，版本源取 `src-tauri/tauri.conf.json:4`（当前 `"version": "0.4.0"`；仓库无 `VERSION` 文件）。高于宿主 → 跳过该包全部贡献并聚合告警，不崩溃、不影响其他包；等于或低于宿主 → 正常生效。

### D8 零代码执行

零代码执行沿用：contributes 只是 JSON 声明，全部引用命令 id / 数据面 key / 合法主题 token / 片段 id；绝不执行包内任何内容（`extension_packages.rs:4`、`extensions.rs:3`）。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D3/D4/D5 | — | EXT-V2-1..5 与 navigation「扩展管理」MODIFIED 先于实现；旧包行为不变 |
| 存储 | src-tauri/src/config.rs | extensions | `AppConfig.extensions` 为 `#[serde(default)]` 具名 HashMap，default 给 `Some(HashMap::new())`，默认序列化可见 |
| 校验 | src-tauri/src/extension_packages.rs | validate_manifest | 贡献引用命令 id 存在、scope 白名单、主题 token 合法；缺 scope 的项被拒并聚合告警 |
| 桥接 | src/lib/extensions/bundle.ts | loadExtensionBundle | 投影后的有效集合经既有 bundle/theme-tokens 桥进入前端；停用即移除 |
| 消费 | src/lib/dataSurfaces/store.ts | getMenuItems | 投影项出现在 `menus` / `html-toolbar` 有效集合；设置页显示 kind 与权限 |
| 回滚 | snapshots/ | restore_config_snapshot | 写前快照 10 份；启用态经 `patch_config` 写入，回滚沿用既有快照机制 |

## Risks / Trade-offs

- [写边界白名单失效] → `extensions` 用具名 HashMap + default `Some(HashMap::new())`，并在 `nested_defaults` 显式登记形状作双保险；e2e 断言 `patch_config` 写 `extensions.<id>.enabled` 不报未知键。
- [投影与用户覆盖冲突] → 投影只在加载期合成有效集合，不改写用户覆盖文件；停用即移除，重启后状态由 settings 决定。
- [旧包回归] → 既有 24 条 Rust 用例 + `e2e/extensions-manage.spec.ts` 全绿才算交付；缺字段默认值由新增用例锁定。
- [权限误拒] → 未声明 scope 的项被拒但包本身仍列出（`enabled` 不受影响），告警可读；聚合为一条而非每项一条。
- [minAppVersion 版本源漂移] → 取 `src-tauri/tauri.conf.json` 的 `version`，单测锁定比较语义；宿主版本升级时无需改代码。
- [贡献引用悬空] → 命令 id 必须存在于 `commands.default.json`（`command_catalog_ids`），主题 token 必须过 `DECLARED_TOKENS` + `is_valid_color`；非法引用被拒并告警。

## Migration Plan

1. **Expand**：manifest v2 字段 + 兼容读取 + 列表显示 kind/权限（1.1）。
2. **贡献**：contributes 校验 + 加载期投影 + scope 白名单（2.1）。
3. **启用态**：`settings.extensions` 承载 + 停用即移除贡献 + 旧 `.disabled` 兼容（3.1）。
4. **拒绝路径**：minAppVersion 拒绝 + 坏包聚合告警（4.1）。
5. **Rollback**：启用态经 `patch_config` 写入，沿用 `snapshots/` 写前快照（10 份）与 `restore_config_snapshot`；单票 PR 可独立 revert。

## Open Questions

- 无遗留待裁决项。字段名、落点、scope 清单、启用态媒介、旧包缺省、版本源、零代码执行由输入对账 1–8 条处置；第 9 条 Obsidian 插件兼容按暂缓处理（与零代码执行/C4 冲突，裁决见 #1804）。
