## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §2.3 与 §4 优先级 4 指出：现状「一个主题位」——所有启用扩展包的颜色贡献被**先到先得静默合并**（`src-tauri/src/extensions.rs:519` 的 `or_insert`、`src-tauri/src/extension_packages.rs:1016`），没有「当前主题」概念，因此主方案 T5「一包一套、一键切换」在当前模型上没有落点。优先级 0 已交付主题激活模型设计（`docs/design/approved/plugin-management/theme-activation-model.md`），本 change 是该设计的实现票。

同时交接 §2.6 修正了排期依赖倒挂：T5 依赖 P1-8 冲突合并规则，故 **P1-8 前移到优先级 4，与主题包 T 批同窗**，避免主题包生态踩「先到先得静默」的已知缺陷。

本 change 交付优先级 4 的两块：**主题包体系 T1–T3 / T5 / T6** 与 **P1-8 冲突合并规则**。T4 竞品主题导入器不在本 change（优先级 5，前置 = 迁移批 M2 导入边界）。

## What Changes

- **T1 主题包 = kind=theme 的扩展包**：复用 `contributes.theme`，一包一套 token；内置默认主题收编为 builtin 主题包（`builtin-theme`），作为基底与兜底。
- **T2 activeThemeId 选择层 + 省略即派生**：新增 `activeThemeId`（`user/settings.json` 顶层），只有一个主题包激活，其 token 集构成基底；主题只需声明关键 token（背景 / 前景 / 强调），其余按 `docs/design/system/spec.md` 语义关系派生。
- **T3 对比度与合法性机检**：导入 / 生成 / 激活切换时校验单色值、禁函数式值；前景背景对比不达标回退默认 + 聚合告警。阈值引 `docs/design/system/spec.md` §7.8，不复制数值。`radius` / `shadow` 已在 P0-4 修复，本批只消费。
- **P1-8 冲突合并规则（前移）**：主题 / 片段重复不再「先到先得静默」；声明 `priority` 或显式冲突；包 id 顺序不再隐式决定胜负；冲突聚合告警。
- **T5 主题管理入口**：设置页「外观」分区——主题列表（内置 / 已安装 / 导入）+ 一键切换（`activeThemeId`）+ 从文件导入；不做市场 / 常驻 UI；同 id 冲突按 P1-8。
- **T6 与 theme.toml 关系**：`theme.toml` 保持最高优先级覆盖层（白名单覆盖 + AI 直写 + 扫描生效），与主题包是「基底 + 覆盖」，不迁移不废弃、不双写。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `extensions`：新增主题包（`kind=theme` + `contributes.theme` 一包一套）、`activeThemeId` 选择层、省略即派生、对比度 / 合法性机检、P1-8 冲突合并规则、设置页主题管理入口；`theme.toml` 保持最高优先覆盖层。
- `configuration`：新增 `activeThemeId` 配置字段（校验、补丁写边界、持久化）。

## Impact

- 规格：`openspec/specs/extensions/spec.md`（新增主题包 / activeThemeId / 冲突合并 / 主题管理 requirement）；`openspec/specs/configuration/spec.md`（新增 `activeThemeId` 字段 requirement）。
- 代码：`src-tauri/src/extension_packages.rs`（`kind=theme` 收编、builtin 主题包、`priority` / 冲突声明、`activeThemeId` 聚合）、`src-tauri/src/extensions.rs`（激活层合并、派生、机检、冲突告警）、`src-tauri/src/config.rs`（`activeThemeId` 字段 + 校验 + `nested_defaults` 登记）、`src/lib/extensions/theme-tokens.ts`（派生 + 机检消费）、`src/components/SettingsView.tsx`（外观分区主题列表 / 切换 / 导入）。
- 数据面：触及配置字段（`activeThemeId`）、主题 token、设置页，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧配置 / `theme.toml` / 旧包行为保持不变）；无新增外部依赖；无数据库迁移。用户可见改动：设置页新增主题列表与一键切换；主题包可导入并激活；冲突与非法 token 聚合告警。
