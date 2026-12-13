# 设计 — theme-pack-batch

> 归属：优先级 4（交接 §4）。上游依据：`docs/design/approved/plugin-management/theme-activation-model.md`（优先级 0 设计）、`docs/design/plugin-management-and-migration-plan.md` §三 T1–T6 / §四 P1-8、交接 §2.3 / §2.6 / §4。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 主题包模型（T1）**：主题包 = `kind=theme` 的扩展包，复用 `contributes.theme`，一包一套 token。`kind` 闭集由 `{config, registry, skill}` 扩为 `{config, registry, skill, theme}`（`extension_packages.rs` 的 `kind` 校验 + JSON Schema + `derive_execution` 同步）。内置默认主题收编为 builtin 主题包 `builtin-theme`（`builtin_packages()` 追加一项，`kind=theme`，`contributes.theme` = 现有默认 token 集），作为基底与兜底。主题包 id 沿用 `is_valid_id`（`[a-z0-9-]+`）与 `builtin-` 占用检查。
- **D2 activeThemeId 选择层（T2）**：新增 `activeThemeId`（`user/settings.json` 顶层，`Option<String>`，缺省 `None` = 内置基底）。合并顺序自下而上三层，后者覆盖前者：**内置基底主题 → 当前激活主题包（整套）→ `theme.toml`**。即 `最终 token = theme.toml ⊕ 激活主题包 ⊕ 内置基底`。未激活的主题包不参与生效集合（与现状「所有启用包都进池」的根本差异）。`activeThemeId` 指向的包必须已启用，否则回落内置基底 + 告警；未知 id 同样回落 + 告警，不阻塞启动。`activeThemeId` 若加 `skip_serializing_if = "Option::is_none"`，必须同步登记进 `nested_defaults()`（`config.rs:1442`），否则 `patch_config` 误判未知键（#1611 同类）。
- **D3 省略即派生（T2）**：主题包只需声明关键 token（背景 `--app-bg` / 前景 `--app-text` / 强调 `--app-accent` 等），其余按 `docs/design/system/spec.md` 的语义关系派生（如 `surface` / `sunken` / `text-2` / `text-3` / `border` 等由已设 token 推导）。派生规则是**宿主行为**，不是主题包声明：主题包声明值优先，未声明的走派生，派生结果再被 `theme.toml` 覆盖。派生缺失关键 token 时回落内置基底对应值 + 告警。
- **D4 对比度与合法性机检（T3）**：导入 / AI 生成 / 激活切换时，对「激活包 + `theme.toml`」的最终 token 集合跑机检：
  - **单色值**：token 值必须是单一颜色字面量，复用 `is_valid_color`（`extensions.rs:112`）与前端 `theme-tokens.ts` 值白名单。
  - **禁函数式值**：继续拒绝 `url(` / `expression(` / `var(`（现状已拒绝）。
  - **前景 / 背景对比不达标回退默认**：语义色对下限引 `docs/design/system/spec.md` §7.8（正文 4.5 / 大字 3 / 增强 7 三档），**不在此复制数值**。不达标处置：该 token 回退默认值并聚合一条告警，不做整包拒绝。
  - `radius` / `shadow` 随 P0-4 修复，本批只消费（`is_valid_token_value` 已按名分派 `is_valid_radius` / `is_valid_shadow`）。
- **D5 P1-8 冲突合并规则（前移）**：主题 / 片段重复不再「先到先得静默」。
  - **声明式优先级**：manifest 可选 `priority`（整数，缺省 0）；同 key 冲突时 `priority` 高者胜，**包 id 顺序不再隐式决定胜负**。
  - **显式冲突声明**：manifest 可声明 `conflicts`（同 id / 同 key 的已知冲突列表），命中即聚合告警并按 `priority` 裁决。
  - **聚合告警**：被覆盖 / 被丢弃的项走既有 `warnings` 通道聚合，不再静默。
  - 适用范围：主题 token（本 change）+ 片段（同 id 重复，沿用 `enabled_contributions` 的 id 去重）。菜单 / 工具条既有 id 去重保持不变。
  - 回退：激活包 token 全非法或包缺失时，回落内置基底 + 告警，不留半写状态。
- **D6 设置页主题管理入口（T5）**：设置页「外观」分区新增主题列表（内置 / 已安装 / 导入）+ 一键切换（写 `activeThemeId` → 触发 `config-changed` / `extensions-changed`）+ 从文件导入（前端只传导入种类，路径由 Rust 侧对话框产生，O5 边界）。不做市场、不新增常驻 UI、无边栏零弹窗。同 id 冲突按 D5。
- **D7 与 theme.toml 的关系（T6）**：`theme.toml` 保持**最高优先级覆盖层**，维持现状语义（白名单 token + AI 可直写 + 扫描即生效）。与主题包是「基底 + 覆盖」：主题包提供成套基底，`theme.toml` 只覆盖 token 值，**不迁移、不废弃、不双写**（`theme.toml` 不承载主题包文件、不复制激活包内容）。`theme`（明暗模式）字段语义不动。
- **D8 T4 不在本 change**：竞品主题导入器（Obsidian / Typora / VSCode → 标月主题包）归优先级 5，前置 = 迁移批 M2 导入边界。本 change 只做「从文件导入主题包」（用户已有主题包文件），不做竞品格式解析。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D4,D5 | — | 主题包 / activeThemeId / 冲突规则写入 `openspec/specs/extensions/spec.md`；`activeThemeId` 字段写入 `openspec/specs/configuration/spec.md`；对比度阈值只引 `docs/design/system/spec.md` §7.8 |
| 存储 | `src-tauri/src/config.rs`（`user/settings.json` 顶层） | `activeThemeId` | 未知 id 回落内置基底并告警，不阻塞启动；缺省 `None` = 内置基底 |
| 校验 | `src-tauri/src/config.rs` `validate_config` | 存在性校验（id 属于已安装主题包） | 未知 id、非字符串值拒绝并回落；`nested_defaults()` 登记 `activeThemeId` 使补丁边界认键 |
| 桥接 | `src-tauri/src/commands/config_cmd.rs` `list_extensions` / `scan_extensions` | `activeThemeId` 参与 token 合并 | 切换后返回的 token 表与激活包 + `theme.toml` 一致；未激活包不进生效集合 |
| 消费 | `src/lib/extensions/theme-tokens.ts` `applyThemeTokens`、`src/components/SettingsView.tsx` | 单个 `<style id="user-theme-tokens">`；外观分区主题列表 | 切换即重建，无残留旧 token；主题列表列出内置 / 已安装 / 导入，一键切换生效 |
| 回滚 | `src-tauri/src/config.rs` `snapshots/`（写前快照） | `restore_config_snapshot` | 切换前快照可一步恢复；激活包缺失回落内置基底；冲突 / 非法 token 聚合告警不静默丢弃 |

> 六栏说明：本 change 触及配置字段（`activeThemeId`）、主题 token、设置页，命中数据面信号（`src-tauri/src/config.rs`、`src-tauri/src/extensions.rs`、`src/components/SettingsView.tsx`、`src/lib/extensions` 均在 `DATA_SURFACE_PATHS` 内；`主题色` / `白名单` / `可配置` 关键词命中）。新增配置字段 `activeThemeId`；主题包落 `extensions/<id>/`（`kind=theme`），builtin 主题包收编；冲突规则落 manifest `priority` / `conflicts`；消费落设置页外观分区与 `theme-tokens.ts`。

## 非目标

- T4 竞品主题导入器（优先级 5，前置 = 迁移批 M2 导入边界）。
- 设置页浮窗完整重排（9 分类）——归优先级 3 之后的独立批次（surface-profiles-batch D8 已裁定延后）。
- 主题市场 / 常驻 UI / 边栏零弹窗——不做。
- `theme`（明暗模式）字段语义——不动。
- `theme.toml` 的「最高优先覆盖层」语义——不动（D7）。
- 多 profile 全 userData 隔离（Orca 式）——不做。

## 风险与回退

- **D2 激活包缺失 / 未知 id** → 回落内置基底 + 告警，不阻塞启动。
- **D3 派生缺关键 token** → 回落内置基底对应值 + 告警，不留半写。
- **D4 对比不达标 / 非法值** → 该 token 回退默认 + 聚合告警，不整包拒绝。
- **D5 冲突** → 按 `priority` 裁决 + 聚合告警；未声明 `priority` 时按显式 `conflicts` 声明裁决，均无则回落内置基底 + 告警（不静默先到先得）。
- **D6 切换失败** → `activeThemeId` 不变，回滚到切换前快照。
- **D7 theme.toml** → 维持现状语义，无迁移负担。
