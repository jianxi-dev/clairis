## Why

「插件管理与迁移方案」已经两轮对抗评审（Oracle + Codex consult）定稿，但交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §2 记录六条经仓库实测成立的阻断项：数据面文档与 spec 只写 3–5 种形状而代码是 9 种；主题无「当前主题」选择层；快照是单文件语义；批量换装缺多面导出/跨面 diff/原子应用/整套回滚；CSP 为 `null` 且 asset protocol 范围 `**`；主题批与 P1-8 排期倒挂。这些是开工前必须修正的基线事实错误与安全前置，否则后续优先级 1–13 会踩在错误前提上。本 change 只做基线修正（文档勘误、设计、ADR、设置页盘点），不产出用户功能。

## What Changes

- **数据面形状闭集勘误**：把 `docs/agents/data-surface.md` 与 `openspec/specs/data-surfaces/spec.md` DS-4 的「三种/五种形状」更正为与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举一一对应的九种形状闭集，并补「形状闭集与枚举对账」场景。
- **主方案折回**：把交接 §2–§4 的评审修订折回 `docs/design/plugin-management-and-migration-plan.md`，并在其 §八 标注「批次路线已被优先级 0–13 取代」。
- **主题激活模型设计**：新增「当前主题」选择层 `activeThemeId`（内置/用户/AI/导入共存），`theme.toml` 保持最高优先覆盖层；本 change 只出设计不定稿实现。
- **事务级快照设计**：迁移级全环境事务快照覆盖 `user/`+`extensions/`+各面 `user/<id>.json`+`snapshots/`，独立命名空间、失败不产生部分写入；与既有单文件 `restore_config_snapshot` / 按面 `restore_surface_snapshot` 明确区分。
- **CSP/asset 收紧设计**：保留当前 image/video 所需源（asset 协议本地媒体）的最小白名单替换 `csp:null` 与 asset `**`；分阶段、可回退、`tauri dev` 验证不破媒体。
- **沙箱+动作配方 ADR**：在 `docs/architecture/decisions/` 新增 ADR，定独立信任域、最小权限七项、永不开放清单、JSON 声明式动作配方边界。
- **设置页条目盘点**：盘点 `SettingsView.tsx` 11 分类逐条标注「真实对应 config / 已废弃 / 从未生效」，删除陈旧条目；立「新设置项落点规则」（按 03 稿 §3.2 分类 + 数据面契约登记）。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `data-surfaces`：DS-4「面项形状校验」的形状集合由三种更正为九种闭集（toolbar / menu-item / icon / capsule / reader-preset / care-scale / pane-mode / keybinding / new-doc），并新增「形状闭集与枚举对账」Scenario。
- 其余各项（主题激活模型、事务级快照、CSP/asset、沙箱+动作配方、设置页盘点）只出设计 / ADR / 文档，不改规格行为，故不出 spec delta。

## Impact

- 规格：`openspec/specs/data-surfaces/spec.md`（DS-4 一条 requirement）。
- 文档：`docs/agents/data-surface.md`（形状说明勘误）、`docs/design/plugin-management-and-migration-plan.md`（折回）、`docs/design/approved/plugin-management/`（主题激活模型设计，或 design.md 附录）、`docs/architecture/decisions/`（沙箱+动作配方 ADR）。
- 代码：`src/components/SettingsView.tsx`（删陈旧条目，任务 1.7 实施）、`src-tauri/tauri.conf.json`（CSP/asset protocol，任务 1.5 实施）。
- 无破坏性 schema 变更；无新增外部依赖；无数据库迁移。除 1.7 删陈旧设置条目属用户可见清理外，全部 `no-ui-impact`。
