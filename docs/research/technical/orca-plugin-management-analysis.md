---
title: "Orca 插件/主题/扩展管理机制一手调研"
type: research
source_of_truth: supporting
status: draft
last_updated: 2026-12-13
---

# Orca 插件/主题/扩展管理机制一手调研

> 对照对象：Orca（stablyai/orca，Electron + React，checkout 版本 `1.4.214`，源码 `/Users/mason/ToHighs/AI-doc/竞品分析学习/orca-main`）。
> 目的：为标月「插件管理与迁移功能」新方案提供 Orca 视角的对标证据。与 [插件管理对标研究](./plugin-management-benchmark.md)（Harness/Pi/Obsidian/Omarchy）和 [插件体系设计与对标评审](./plugin-system-design-review.md) 同系列。
> 方法：委托只读调研子代理静态阅读 Orca 源码，结论均带 `路径:行号`（对应 `1.4.214`）；未逐行读 plugin-service 全量刷新逻辑与市场 UI 组件实现细节。
> 效力：第 6 层 research（supporting），不参与行为裁定；行为真相源在 `openspec/specs/` 与 change。

## 一、插件系统：完整 VSCode 级体系

Orca 有正式插件系统，manifest 为仓库根的 `orca-plugin.json`（JSON + Zod 校验，v1/v2 两版），schema 由 `pnpm generate:plugin-schemas` 生成文档 `docs/reference/plugin-manifest.md`；类型定义 `src/shared/plugins/manifest/plugin-manifest.ts:1-256`。

- **形态**：`id`（安装身份 `<publisher>.<id>`，publisher 由 Git 仓库 owner 推导，Go module 风格）、`version`（semver）、`engines.orca`（宿主版本地板）、`execution`（四级权限档，见 §二）、`capabilities`（用户批准的宿主 API 授权，最多 32 个）、`contributes`（扩展点声明）、`main`（可信 worker 入口，支持 `.ts` 现场转译）。
- **生命周期**：发现 → 批准 → 启用 → worker 进程加载 → 停用。服务端 `src/main/plugins/plugin-service.ts`（`deactivatePlugin` 在 :312）；启用/批准策略 `activation/plugin-enablement.ts:105`、`activation/plugin-activation-policy.ts`。系统级开关默认开（`src/shared/settings/default-global-settings.ts:246` `pluginSystemEnabled: true`），关闭后 CLI 报 `PLUGIN_SYSTEM_DISABLED_CODE` 并提示「Settings → Plugins 点 Turn on plugins」（`src/main/plugins/development/plugin-dev-folders.ts:54-60`）。
- **存放位置**：用户插件 `userData/plugins`，插件数据 `userData/plugins-data`（`src/main/plugins/discovery/plugin-discovery.ts:82-86`）；内置插件随安装包分发 `resources/plugins/launch/`（含 `bundled-plugins.json` 索引，`src/main/plugins/bootstrap/plugin-bundled-bootstrap.ts:64-73`），升级时自动装新增、卸载停发的（bootstrap 返回 `installed/unchanged/retired`）；开发插件走 dev folder 注册 + watcher 热重载（`src/main/plugins/development/plugin-dev-watcher.ts`）。
- **API 面**：`await orca.host.call(name, params)`，每个调用绑定 capability + surface（worker/panel/editor）+ 审计日志，文档 `docs/reference/plugin-host-api.md`（约 465 行，含 `workspace.*`、`terminal.*`、`storage/secrets/settings`、`agents.list`、`automation` 绑定等）。参数严格校验，未知字段拒绝（`invalid_params`）。

## 二、execution 四级权限档（自动推导最小档）

`src/shared/plugins/contributions/plugin-execution-profile.ts:7-10`：`data` → `declarative` → `sandboxed-ui` → `trusted-worker`，由声明内容**自动推导最小档**（推导逻辑 :38-52）。声明越少，权限档越低，审批越容易。

## 三、主题系统：受控 token，三层来源

- **插件主题**：`contributes.themes/terminalThemes/iconThemes`，JSON token 文件（≤16KiB），格式 `{ schemaVersion:1, base:"light|dark", tokens:{ "--background": … } }`——CSS 变量命名，但**不是自由 CSS**：只接受单色值，禁 `var()/calc()/transparent/system colors`，且强制每对前景/背景 ≥4.5:1 对比度，不达标该 token 回退内置色（`docs/reference/plugin-themes.md`；注册表 `src/main/plugins/contributions/plugin-theme-registries.ts:15-47`，ID 形如 `plugin:<key>/<id>`）。省略的 token 从已设 token 派生，两 token 即可成套。
- **内置主题也是插件形态**随包分发：`resources/plugins/launch/stablyai.orca-vscode-default-themes`、`stablyai.orca-github-vscode-theme`。
- **竞品导入**：自动扫描 Warp 六个渠道目录解析 YAML 主题（`src/main/warp-themes/discovery.ts:7-14`），Settings → Appearance 一键导入（`src/renderer/src/components/settings/appearance/AppearancePane.tsx:39-61`）；Ghostty/Kitty 配置（含键位映射）导入走 `src/main/ghostty/`、`src/main/kitty/`，通用导入框架 `src/main/terminal-config-import/preview.ts`（预览 diff → 确认落设置）。无独立主题市场，主题随插件市场分发。

## 四、扩展点清单（声明式 + 数量上限 + 预留空槽）

声明式扩展点（`src/shared/plugins/contributions/plugin-contribution-points.ts:65-81`，每个有数量上限）：`panels`、`commands`、`events/hooks`、`languagePacks`、`keybindings`、`vmRecipes`、`themes/terminalThemes/iconThemes`、`fonts`、`syntaxes`、`customEditors`、`newFiles`、`settings`（插件自有设置，显示在 Settings 该插件下）、`statusBarItems`、`mcpServers`（Settings → MCP servers 的「From plugins」组，同步逻辑 `contributions/plugin-mcp-server-sync.ts:30,58`）。另有 5 个**预留空槽**（`agentHarnesses`/`skills`/`taskSources`/`connections`/`sidebarCards`，必须为空数组，:86-122）——用「占位 + 拒绝」给未来扩展点锁定命名。

非插件途径的定制：自动化任务（Settings → Automations，持久化在 profile state）、MCP servers（Settings UI）、快捷键文件 `~/.orca/keybindings.json`（`src/main/keybindings/keybinding-file.ts:33`，含冲突检测）。

## 五、管理 UI / CLI / 更新

- UI：`src/renderer/src/components/plugins/PluginsPage.tsx` + catalog/（市场卡片、详情页、review 审批流）；Settings 有 plugins 分区。
- CLI：`orca plugin` 子命令（install、dev-watch、approval、runtime），脚手架 `src/cli/plugins/authoring/plugin-create.ts` + 模板；`orca serve` 无窗主机同套插件运行时。
- 市场：官方 + 社区双目录，都是 Git 仓库形式的 `orca-marketplace.json` 索引（官方 `https://github.com/stablyai/orca-plugins.git`，`src/shared/plugins/catalog/plugin-marketplace.ts:229`；社区 `orca-community-plugins.git`，`plugin-install-link.ts:14-16`）；支持任意 Git URL 安装（`orca://plugins` 链接协议）。安装 = git clone → staging → 内容哈希（`artifacts/plugin-content-hash.ts:115` `orca-plugin-tree-v1`）→ 原子发布 → lockfile（`installation/plugin-install.ts:51-117`）；自动更新、更新审批、团队策略（`plugin-team-install-policy.ts`）、下架 kill-list（`plugin-kill-list-service.ts`）。保留发布者身份：`stablyai/orca*` 等保留名只能从官方市场装（`plugin-manifest.ts:60` 附近）。

## 六、迁移 / 导入导出

- **没有用户级「导出全部配置」**，替代物：多 profile（`src/main/orca-profiles/profile-storage-paths.ts`，整个 userData 按 profile 分目录隔离）。
- **迁移前自动备份 profile state**（`src/main/persistence/profile-state/backup/profile-state-pre-migration-backup.ts` + 轮换/临时文件清理）。
- **入站迁移做得很重**：Ghostty/Kitty/Warp 配置与主题导入（§三）；**安全边界**：渲染进程只能传 `{kind}` 不能传路径（`src/main/configuration-import/import-source-validation.ts:1-14`，主进程自己发现文件）。
- 技能分享走云端（Orca Cloud）而非文件导出。

## 七、agent/skill 资产管理

- **Skills**：按 Claude Code 风格目录发现（`~/.agents/skills`、workspace 级 `.agents/skills`，`src/main/skills/install/skill-install-paths.ts:13,22`），扫描器兼容多来源（bundled、Claude 插件目录、antigravity、远端 repo，`skill-discovery-sources.ts`）；安装走事务式 staging + 验证（`skill-install-transaction.ts`）；bundled 技能随版本自动更新。
- **分享**：`agentSkillSharingEnabled` 全局设置（`global-settings-types.ts:248`），UI 选择 → review → 发布到 Orca Cloud（`skill-share-preparation.ts`）。
- **MCP servers**：用户自配 + 插件贡献 + 远端 SSE 三路合一。

## 八、对标借鉴价值（对标月）

**值得抄：**

1. **主题 = 受控 token JSON**（§三）：只暴露语义 CSS 变量、省略即派生、对比度机检不过则回退——与本仓「视觉数值只在 spec.md 定义一次」哲学完全同构，比开放自由 CSS 安全且实现成本低。
2. **execution 四级档自动推导**（§二）：本仓若分层，`data`（主题/语法/模板）→ `declarative`（命令贡献）→（远期）代码档的分级比一把梭门槛低、审核容易。
3. **预留空槽扩展点**：声明未来扩展点名但强制空数组，低成本锁住命名空间。
4. **竞品/生态导入器**（Warp/Ghostty/Kitty 模式）：对标到标月即 Obsidian/Typora/VSCode 主题的一键导入，获客价值高。
5. **主进程代发现文件的导入安全边界**（`import-source-validation.ts`）：renderer 只能点名种类不能传路径——可直接映射为 Tauri IPC 设计（前端 invoke 只传 kind，Rust 侧用对话框/扫描发现文件）。

**不值得抄：**

- git-clone 式市场 + lockfile + 内容哈希整套重型分发——Orca 是 IDE、插件可执行 worker 代码，必须有；标月插件面窄，静态 JSON 包 + 目录约定即可。
- 多 profile 全 userData 隔离——单用户场景收益低。
- 60+ 方法全量 host API——按需长出来，别预设计。

## 九、与 agent 方案的关系

[Orca agent 能力迁移分析](../competitors/orca-agent能力迁移分析.md)（2026-12-13 定稿）已裁定：搬 agent 运行时、丢编排业务层，只做文档 suggestion 事务闭环。本文为插件管理维度的补充调研，两文互不覆盖：agent 方案管「agent 能力从哪来」，本文管「插件/主题资产怎么管、怎么迁」。
