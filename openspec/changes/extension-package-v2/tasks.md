# 任务 — extension-package-v2

> 切片原则：每票贯穿「manifest → 校验 → 投影/接线 → 守护」，做完有可点可核验的交付物；票标题前缀 `[change=extension-package-v2/<任务号>]`；1 任务 = 1 票。
> 依赖：2.1 依赖 1.1（要用 v2 manifest 与列表显示）；3.1 依赖 2.1（投影就绪后才接启用态）；4.1 依赖 1.1（manifest 解析与列表告警位）。
> 票数 4 < 6，按 QG-6 无需集成 checkpoint。

## 1. manifest v2 与兼容读取

- [x] 1.1 manifest v2 字段与兼容读取 + 列表/设置显示 kind 与权限
  - `src-tauri/src/extension_packages.rs`：`ExtensionManifest` 增 `schemaVersion`（`#[serde(default = "default_schema_version")]`，缺省 1）、`kind`（缺省 `skill`）、`contributes`（缺省空）、`permissions`（缺省空）、`minAppVersion`（缺省空）；`ExtensionPackage` 增 `kind` 与 `permissions` 字段
  - `validate_manifest`（`extension_packages.rs:118`）：校验 `kind ∈ {config, registry, skill}`；`schemaVersion` 只接受 1|2；`source` 原语义不变
  - 旧包兼容：缺 `schemaVersion` → 1、缺 `kind` → `skill`、缺 `contributes`/`permissions` → 空；旧 5 字段包导入/列出/启用行为不变
  - `src/components/SettingsView.tsx`：`ExtensionPackage` 接口（`:83`）增 `kind` / `permissions`；列表行（`:562`）显示 kind 徽章与权限 scope
  - 接线归属：本票完成 manifest → 列表 → 设置页显示的整条接线；贡献投影由 2.1 接通
  - 守护：`cargo test` 旧 24 条用例保持绿 + 新增 v2 解析用例；e2e 列表显示 kind 与权限；旧包仍列出且默认启用
  - **数据面**: 规格,桥接

## 2. 贡献声明与投影

- [x] 2.1 contributes 校验与加载期投影（四类贡献 + 命令目录校验 + scope 白名单）
  - `src-tauri/src/extension_packages.rs`：`contributes` 四类（`menus` / `toolbar` / `theme` / `snippets`）；菜单项 `action` 必须 ∈ `command_catalog_ids`（`surfaces.rs:525`）；主题 token 必须过 `DECLARED_TOKENS` + `is_valid_color`（`extensions.rs:70`、`:105`）；片段 id 必须匹配 `[a-z0-9-]+`
  - 权限 scope：`menus:add` / `toolbar:add` / `theme:write` / `snippets:add`；未声明对应 scope 的贡献项被拒并聚合告警（包仍列出）
  - 加载期投影：菜单项注入 `load_surface("menus")` 有效集合（`surfaces.rs:1973`）、工具条项注入 `html-toolbar`、主题 token 注入 `applyThemeTokens` 输入（`theme-tokens.ts:104`）、片段注入 `scan_extensions` 的 snippets（`extensions.rs:366`）
  - **不写**用户面文件（`menus.default.json` / `icons.default.json` 等）
  - 接线归属：投影在 `load_surface` / `loadExtensionBundle` 两处接通；设置页告警位由本票提供
  - 守护：`cargo test` 贡献校验（未知命令 id / 缺 scope / 非法 token 被拒并告警）；e2e 三贡献包（菜单 + 主题 + 片段）投影生效
  - **数据面**: 校验,消费

## 3. 启用态迁移

- [ ] 3.1 启用态迁 settings.extensions + 停用即移除贡献 + 旧 .disabled 兼容
  - `src-tauri/src/config.rs`：`AppConfig` 增 `extensions: HashMap<String, ExtensionState>`（`ExtensionState { enabled: bool }`），`#[serde(default)]` 且 `AppConfig::default()` 给 `HashMap::new()`（勿用 `Option` + `skip_serializing_if`，否则 `patch_config` 报未知键）；`nested_defaults`（`:1021`）登记 `"extensions": {}`；`validate_config`（`:630`）加 `enabled` 布尔校验
  - `extension_packages.rs`：`package_enabled`（`:160`）读取优先级改为 `settings.extensions.<id>.enabled` > 旧 `.disabled` 标记 > 默认启用；`set_extension_package_enabled_at`（`:534`）改写 settings（经 `apply_patch_at` 语义），旧标记只读兼容、不清除
  - 停用即移除投影：`list_extension_packages_at`（`:231`）返回 `enabled=false` 的包，投影消费端（2.1 的 `load_surface` / bundle 注入）跳过其贡献
  - 接线归属：启用开关（`SettingsView.tsx:415`）经 `set_extension_package_enabled` 写入 settings；投影消费端读 `enabled`
  - 守护：`cargo test` 优先级（settings > 标记 > 默认）+ `patch_config` 写 `extensions.<id>.enabled` 不报未知键；e2e 停用后菜单/主题/片段同时消失、再启用回来、重启保持
  - **数据面**: 存储,回滚

## 4. 拒绝路径

- [ ] 4.1 minAppVersion 拒绝与坏包聚合告警（设置页可见）
  - `src-tauri/src/extension_packages.rs`：`minAppVersion` 与宿主版本比较（取 `src-tauri/tauri.conf.json` 的 `version`）；高于宿主 → 跳过该包全部贡献并聚合告警，不崩溃、不影响其他包
  - 坏包聚合：缺 scope / 未知命令 id / 非法 token / minAppVersion 过高 → 统一聚合为一条可读告警，经 `list_extension_packages` 返回给设置页
  - `src/components/SettingsView.tsx`：告警显示在扩展区（复用 `extension-notice`，`:652`）
  - 接线归属：告警通路在本票接通（`list_extension_packages` → 设置页 notice）
  - 守护：`cargo test` minAppVersion 边界（等于宿主通过、高于跳过）；e2e 高版本包被跳过且其他包正常、告警可见
  - **数据面**: 校验,消费

## 集成 checkpoint

本 change 共 4 张票（4 < 6），按 QG-6 免集成 checkpoint。
