## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §4 优先级 5 与主方案 §三 T4 指出：竞品主题导入器（Orca O4「Warp / Ghostty / Kitty 主题一键导入，预览 diff → 确认落设置」）是六条采纳机制中**获客价值最高**的一条——它把「喜欢别家主题」的直接冲动转成标月用户，而现状标月只能靠用户手改 `theme.toml` 或导入已有主题包。

优先级 2（迁移批 M1–M5）已交付导入安全边界（`extract_zip` 零执行 / 路径安全 / 配额、`preview_migration_import_at` 只读 diff、MIG-4 确认才落盘），优先级 4（theme-pack-batch）已交付主题包（`kind=theme` + `contributes.theme`）、`activeThemeId` 选择层、T3 对比度机检与设置页主题列表。因此 T4 高度复用既有设施，只补「竞品格式 → 标月主题包」的解析与导入闭环。

本 change 交付优先级 5：**Obsidian / Typora / VSCode 三种竞品主题格式 → 标月主题包**，预览映射 diff、用户确认后落 `extensions/<id>/`，导入即可一键激活并天然继承 T3 机检。

## What Changes

- **三种竞品格式解析器**：Obsidian（CSS 变量片段，`--background-primary` 等 → `--app-*` token）、Typora（CSS 主题选择器 / 变量）、VSCode（JSON `colors` / `tokenColors` token 映射）。解析产出 `kind=theme` 的标月主题包 `contributes.theme`——13 个 `--app-*` token 的**子集**，按语义映射；无法映射的项**丢弃并聚合告警**，不猜、不硬塞。
- **预览 diff → 确认 → 落盘**：复用 M2 导入边界设施（`extract_zip` 零执行 / 路径安全 / 配额）与 `preview_migration_import` / `preview_profile_diff` 的只读 diff 风格——解析后先展示「将导入的主题（映射到的 token + 未映射丢弃项）」，用户确认后才落 `extensions/<id>/`。取消不落盘。
- **导入后即标准主题包**：产出物就是 `kind=theme` 包，天然继承 T3 对比度 / 合法性机检（不达标回退默认 + 聚合告警）与 `activeThemeId` 激活；导入后可在设置页一键激活（`set_active_theme`）。
- **IPC 边界（O5）**：前端只传「导入竞品主题」种类，路径由 Rust 侧文件对话框产生（沿用 `pick_extension_source` 边界，新增 `pick_competitor_theme_source`）。
- **设置页入口**：外观分区新增「导入竞品主题」动作（Obsidian / Typora / VSCode 三选一），与既有「从文件夹 / 从 .zip 导入主题」并列。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `extensions`：新增竞品主题导入器（三种格式解析 → `kind=theme` 包）、导入前映射 diff 预览与确认、导入后激活与 T3 机检继承；IPC 遵守 O5 边界。

## Impact

- 规格：`openspec/specs/extensions/spec.md`（新增竞品主题导入 requirement：格式解析 / 映射丢弃告警 / diff 预览确认 / 零执行边界 / 导入后激活）。
- 代码：`src-tauri/src/extension_packages.rs`（三种解析器、`preview_competitor_theme_import_at`、`import_competitor_theme_at`、`pick_competitor_theme_source`）、`src-tauri/src/lib.rs`（命令注册）、`src/components/SettingsView.tsx`（外观分区导入入口 + 确认卡）。
- 数据面：触及主题包落点（`extensions/<id>/`）、token 映射与激活，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（不改 manifest / 配置字段 / 既有包行为）；无新增外部依赖；无数据库迁移。用户可见改动：设置页新增「导入竞品主题」入口；导入前出现映射 diff 确认卡；导入后主题出现在主题列表且可激活。
- 明确不做：通用 CSS 渲染、外链资源、脚本（零执行铁律）；不做主题市场。
