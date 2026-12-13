# 任务 — plugin-baseline

> 1 任务 = 1 票；票标题前缀 `[change=plugin-baseline/任务号]`。
> 本 change 为优先级 0 基线修正，除 1.1/1.5/1.7 触代码外，其余为设计/ADR/文档；全部 `no-ui-impact`（除 1.7 删陈旧条目属用户可见清理）。

## 1. 基线修正

- [x] 1.1 修 `docs/agents/data-surface.md`（五→九形状，列全 9 形状）+ `openspec/specs/data-surfaces/spec.md` DS-4（三→九形状闭集），并在 DS-4 增「形状闭集与枚举对账」Scenario
- [x] 1.2 主方案文档折回：把交接 §2–§4 修订折回 `plugin-management-and-migration-plan.md`，§八 标注被优先级表取代
- [x] 1.3 主题激活模型设计（D2）：产出设计（目标 `docs/design/approved/plugin-management/` 或 design.md 附录），含 activeThemeId 合并顺序、theme.toml 覆盖层级、内置/用户/AI/导入共存
- [x] 1.4 事务级快照设计（D3）：覆盖范围、原子性、独立命名空间、与既有快照区别、失败回退
- [x] 1.5 CSP/asset protocol 边界收紧（D4）：最小白名单替换 `csp:null`+asset `**`，`tauri dev` 验证 image/video 不破，可回退（延后：CSP 专项另做，#2524）
- [x] 1.6 沙箱+动作配方 ADR（D5）：在 `docs/architecture/decisions/` 新增 ADR，定独立信任域、最小权限七项、永不开放清单、动作配方边界
- [x] 1.7 设置页条目盘点 + 删陈旧（D6）：盘点 `SettingsView.tsx` 11 分类逐条标注真伪、删除陈旧条目、立新项落点规则
  **数据面**: 规格 D1 / 存储 user/settings.json / 校验 save_config / 桥接 config-changed / 消费 SettingsView / 回滚 写前快照
