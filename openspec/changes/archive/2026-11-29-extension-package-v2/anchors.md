# 验收锚点 — extension-package-v2

锚点来源：spec issue #1799 输入对账确认「全按以上处置执行；第 9 条（Obsidian 兼容）按暂缓处理，裁决见 #1804，无其他待裁决项」；计划 `docs/delivery/plans/malleability-delivery-plan.md` §3 M6、§4 序 5；设计稿 `docs/design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md` §4.2/§4.3/§4.7；规格 delta `extensions` EXT-V2-1..5、`navigation`「扩展管理」MODIFIED；一手证据见 `docs/requirements/extension-package-v2/input-package.md`。

## R-1 manifest v2 字段与旧包兼容

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | v2 字段集 | `ExtensionManifest` 序列化键集 = 原 5 字段 + `schemaVersion`/`kind`/`contributes`/`permissions`/`minAppVersion`，共 10 键 | 实测 src-tauri/src/extension_packages.rs:50-57 |
| A-1.2 | state-machine | 旧包缺省值 | 缺字段的 5 字段包导入后 `schemaVersion=1`、`kind="skill"`、`contributes=[]`、`permissions=[]`，且列表默认启用 | 计划 §3 M6 / EXT-V2-1 |
| A-1.3 | exact | 设置页显示 kind 与权限 | 打开设置·扩展后，每个包行显示 1 个 kind 徽章（`config`/`registry`/`skill`）与 0–4 个权限 scope | 实测 src/components/SettingsView.tsx:562-583 |

## R-2 贡献声明、命令目录校验与权限 scope 白名单

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 缺 scope 被拒 | 声明工具条贡献但未声明 `toolbar:add` 时，该贡献被拒并出现 1 条聚合告警，其余贡献仍生效 | EXT-V2-2 |
| A-2.2 | state-machine | 未知命令 id 被拒 | 菜单项 `action` 不在命令目录（91 项）时被拒并告警，其余贡献不受影响 | 实测 src-tauri/src/surfaces.rs:525-549 |
| A-2.3 | exact | 四类 scope 名 | scope 集合严格等于 `menus:add`/`toolbar:add`/`theme:write`/`snippets:add` 4 个字符串 | 计划 §3 M6（补 toolbar:add） |

## R-3 加载期投影与停用移除

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 停用即移除 | 关闭启用后，该包的菜单项/工具条项/主题 token/片段同时消失（4 类各 0 残留），默认项不残留 | EXT-V2-3 / navigation 扩展管理 |
| A-3.2 | exact | 不写用户面文件 | 启用含贡献包前后，`user/menus.json` 与 `menus.default.json` 的 sha256 逐字节相等 | design D3 / data-surface §三约束 4 |
| A-3.3 | state-machine | 主题 token 生效 | 声明 `accent = "#c2410c"` 的包启用后，`style#user-theme-tokens` 的文本含 `--app-accent: #c2410c` | 实测 src/lib/extensions/theme-tokens.ts:104-125 |

## R-4 启用态归属

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | settings 优先于旧标记 | 包目录含 `.disabled` 且 `settings.extensions.<id>.enabled` 为 1（true）时包为启用，`.disabled` 文件仍存在（未被删除） | EXT-V2-4 / 实测 extension_packages.rs:160-162 |
| A-4.2 | state-machine | 补丁写启用态 | `patch_config` 写 `{"extensions":{"<id>":{"enabled":false}}}` 返回成功，不出现「未知配置键 extensions」，该包贡献随即移除 | 实测 src-tauri/src/config.rs:1061-1086 |
| A-4.3 | exact | 白名单可见 | `known_config_keys()` 的顶层键集含 `extensions` 共 1 项（默认序列化可见，非 `Option`+`skip_serializing_if`） | 实测 src-tauri/src/config.rs:1044-1046 |

## R-5 零代码执行与 minAppVersion 拒绝路径

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 版本过高跳过并告警 | `minAppVersion` 高于宿主版本 0.4.0（`src-tauri/tauri.conf.json:4` 的 `version`）时，该包贡献全部跳过且设置页出现 1 条可读告警，其他包正常 | EXT-V2-5 / 实测 src-tauri/tauri.conf.json:4 |
| A-5.2 | exact | 零代码执行 | 贡献消费路径只读 JSON 声明；包内脚本/命令执行次数为 0 | design D7 / 实测 extension_packages.rs:4 |
