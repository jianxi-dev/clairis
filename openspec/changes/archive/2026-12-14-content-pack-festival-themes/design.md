# 设计 — content-pack-festival-themes

> 归属：优先级 10（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「灯畔四层模型」（40 行）/ §4 优先级 10（61 行）、`docs/design/plugin-management-and-migration-plan.md` §11.2 同条裁定、`docs/design/plugin-customization-lamp-feedback-round2.md` §三.3。
> 复用前置：优先级 4 `theme-pack-batch` 已归档——`kind=theme` + `activeThemeId` 选择层 + 省略即派生 + 对比度机检 + P1-8 冲突规则（`openspec/specs/extensions/spec.md` TP-1…TP-6、`openspec/specs/configuration/spec.md` CF-9）。本 change 在其上补 effect / asset / content 三层与主题策略，**不改 token 层语义**。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## Context

现状（实测，行号可能漂移，开工前复核）：

| 事实 | 位置 | 说明 |
|---|---|---|
| `kind` 闭集 | `src-tauri/src/extension_packages.rs` `manifest_issues` / `manifest_json_schema` | `{config, registry, skill, theme}`；未知 kind 拒收 |
| `contributes` 四类 | 同文件 `accept_parts` / `contributes_issues` | `menus` / `toolbar` / `theme` / `snippets`，各需 scope（`menus:add` / `toolbar:add` / `theme:write` / `snippets:add`） |
| token 白名单 | `src-tauri/src/extensions.rs` `DECLARED_TOKENS` | 13 项 `--app-*`（颜色 / radius / shadow） |
| 主题激活层 | `config.rs` `active_theme_id` + `extension_packages.rs` `active_theme_tokens_at` + `extensions.rs` `scan_extensions_with_theme` | 三层合并：内置基底 ← 激活包 ← `theme.toml` |
| 数据面登记表 | `src-tauri/src/surfaces.rs` `SURFACES` / `SurfaceShape` | 10 面 10 形状（`underline-styles` 为最新一面） |
| 面加载管线 | `surfaces.rs` `load_surface` / `load_embedded_surface` / `merge_override` / `parse_default_json` / `user_override` / `user_override_path` | 默认 ← 用户覆盖 ← profile 层；逐形状校验；面级快照 |
| 配置字段 | `config.rs` `AppConfig` / `nested_defaults` / `validate_config` / `apply_patch_at` | `skip_serializing_if` 字段须登记 `nested_defaults` |
| 包安装管线 | `extension_packages.rs` `import_extension_package_at` / `read_package_dir` / `extract_zip`（三条 `MAX_ZIP_*` 配额）/ `spawn_extensions_watcher` | 本地、可禁用、`extensions-changed` 热应用 |

**结论**：`kind=content` 会被 manifest 校验直接拒收；effect / asset 两层无落点；节日自动切换无日期驱动落点。本 change 补这四处。

## Goals / Non-Goals

**Goals:**

- 四层模型可安装：effect / asset / content 三类包与 token 层（theme）同构——本地、可禁用、零执行、可卸载、有快照。
- 节日日程落为**独立的主题策略模型**（`festival-calendar` 数据面），日期 / 农历驱动切换 `activeThemeId`；**不是第五层**。
- 农历由宿主代码或**版本化日历表**解析，**不引第三方运行时**。
- 灯谜题库 = content；**答题计分 = 宿主行为**（不塞进 content）。
- 数据面六处同步：枚举 / 验证器 / 合并 / AI schema / 前端消费 / 测试。

**Non-Goals:**

- 第五层——不做。
- 任意 CSS / 脚本 / 外链执行——不做（零执行铁律 §七.1）。
- 第三方农历库——不做。
- 灯宠（优先级 11 独立立项）——不做。
- 竞品主题导入器（优先级 5 已归档 `theme-import`）——不做。
- 主题市场 / 常驻 UI——不做。
- token 层语义（TP-1…TP-6）——不动。

## Decisions

- **D1 灯畔四层模型 = 扩展包的四个层类别，不是新执行面**：token / effect / asset / content 四层各对应一类 `kind` 与一组 `contributes` 字段（不是同一包内的子字段），宿主按层解释；节日日程不是第五层（见 D3）。
  - **token 层**（已落地，`kind=theme`）：纯色 token，复用 `contributes.theme` + `DECLARED_TOKENS` + `is_valid_token_value` + `enforce_contrast`。
  - **effect 层**（本 change，`kind=effect`）：`contributes.effects` = **宿主定义的效果原语 + 参数**数组。原语表是宿主闭集（初始：`glow`（光晕）/ `decoration`（装饰）/ `motion`（动效）），每项 `{id, primitive, params}`；`params` 的键与值域由**原语决定**（如 `motion` 的 `frequency` 上限、`intensity` 枚举、`color` 走 `is_valid_color`）。**禁任意 CSS**：不接受 `css` / `style` / `selector` / `html` 字段；值一律过 `has_forbidden_prefix`（拒 `url(` / `expression(` / `var(`）。机检加「动效频率上限 + 可关闭」（`motion` 原语必须有 `disableable: true` 且 `frequency` 不超过宿主常量上限；上限以 Rust 常量为单一真相源，文档不复制数值；`docs/design/system/spec.md` 明确不做动效规范，故不引用其条款）。
  - **asset 层**（本 change，`kind=asset`）：`contributes.assets` = 本地素材清单数组，每项 `{id, path, kind}`（`kind` ∈ `image` / `font` / `audio` / `texture` 闭集）。素材文件随包落 `extensions/<id>/assets/`；安装时校验**条目数上限 / 单文件尺寸上限 / 总尺寸上限 / 扩展名白名单**，越界**整体拒绝**并聚合告警（不产生半装包）。**无外链**（不接受 `url` / `http` / `//` 字段）、**无脚本**（不接受 `.js` / `.mjs` / `.wasm` / `.html`）。
  - **content 层**（本 change，`kind=content`）：`contributes.content` = 纯数据数组，每项 `{id, type, payload}`；`type` ∈ `riddle`（灯谜）/ `allusion`（典故卡）/ `poem`（诗词）/ `line`（台词）/ `couplet`（对联）闭集。`payload` 是**结构化字段**（如 `riddle` = `{question, answer, hint?}`），宿主**净化展示**：文本经既有阅读管线（marked → DOMPurify）渲染，**不渲染任意 HTML**（DOMPurify 白名单）、**不执行脚本**、**不加载外链**（图片 / 链接字段缺失即忽略并告警）。**灯谜题库是 content**；**答题计分是宿主行为**（计分逻辑在宿主 `festival` 模块，不进 content 包）。
  - 备选：把 effect / asset / content 全塞进 `kind=theme` 的 `contributes` 子字段——**否决**：层与层的校验 / 信任边界 / 生命周期不同（asset 要体积门、content 要净化），混进 theme 会让「主题包」变成万能包，与四层模型的表达力相悖。

- **D2 manifest schema 扩展（正式）**：`kind` 闭集由 `{config, registry, skill, theme}` 扩为 `{config, registry, skill, theme, effect, asset, content}`（`manifest_issues` + `manifest_json_schema` + `contributes_issues` 同步）。`contributes` 增 `effects` / `assets` / `content` 三类；`accept_parts` 增三段（各需 scope：`effect:apply` / `asset:read` / `content:read`）。未知 kind 仍拒收；旧包（无新字段）行为不变。`derive_execution` 对三类新贡献仍推导 `"declarative"`（无执行面）。
  - 备选：`schemaVersion` 升到 4 才解析新字段——**不必要**：`kind` 是闭集校验，新 kind 必须拒收直到宿主支持；`schemaVersion` 只在「预留空槽」语义下需要（E2），本 change 直接扩闭集即可。

- **D3 主题策略 = 独立模型（`festival-calendar` 数据面）**：节日日程**不是第五层**，是**日期驱动的主题切换策略**——输入日期（公历 / 农历），输出「今日应激活的主题包 id + 活动标记」。落点是新数据面 `festival-calendar`（形状 `festival-rule`），项形状 `{id, label, calendar: "solar"|"lunar", month, day, themeId, activity?}`；`themeId` 必须指向已安装主题包（未知 id 过滤并告警）；`activity` 是宿主闭集（初始 `lantern` / `couplet` / `riddle`）。
  - **农历**由宿主代码或**版本化日历表**解析：宿主内置一份版本化的农历映射表（`resources/lunar-calendar.json`，含 `version` 字段），把农历 `(month, day)` 映射到公历区间；**不引第三方农历运行时**（不新增依赖）。表缺失 / 版本过旧时，农历规则**跳过并告警**（公历规则仍生效），不阻塞启动。
  - **切换驱动**：宿主在启动与跨日时按本机本地日期计算「今日节日 → themeId」，与 `festivalThemeEnabled` 开关、`festivalManualThemeId` 手动覆盖三者裁决：手动覆盖 > 节日自动 > 用户当前 `activeThemeId`。手动覆盖存在时节日自动不覆盖它（用户显式选择优先）。
  - 备选：把节日日程塞进 `festival-calendar` 作为第 11 个数据面形状——**采纳**（这就是本决策）；备选「写死宿主代码」——**否决**：不可配置、不可由用户 / AI 改，违反 D6（一切可变状态皆文本）。

- **D4 配置字段（两个）**：`AppConfig` 新增 `festivalThemeEnabled: Option<bool>`（缺省 `None` = 开，向后兼容）与 `festivalManualThemeId: Option<String>`（缺省 `None` = 无手动覆盖）。两者 `skip_serializing_if = "Option::is_none"`，**必须同步登记 `nested_defaults()`**（否则 `patch_config` 误判未知键，#1611 同类）。`validate_config` 校验：`festivalThemeEnabled` 为 bool；`festivalManualThemeId` 非空白（未知 id 由主题合成层回落 + 告警，不在此报错，与 `activeThemeId` 同构）。
  - 备选：只加开关不加手动覆盖——**否决**：自动切换误判时用户无法钉住主题。

- **D5 数据面六处同步（`festival-calendar`）**：按 `docs/agents/data-surface.md` §四点六「新增面步骤」六步走：① `SURFACES` 登记 `SurfaceSpec { id: "festival-calendar", default_file: "festival-calendar.json", shape: SurfaceShape::FestivalRule, merge: MergeStrategy::ById, unknown_policy: UnknownPolicy::Filter, reload: ReloadPolicy::Watcher, default_source: DefaultSource::Embedded, snapshot: SnapshotPolicy::Enabled }`；② 新增 `resources/festival-calendar.default.json`（默认节日规则，唯一默认源）；③ `SurfaceShape::FestivalRule` + `as_str` 映射 `"festival-rule"` + `validate_festival_rule`（缺字段 / 类型错 / 未知 calendar / 未知 themeId / 未知 activity 过滤并聚合告警），并补齐 `embedded_json` / `parse_default_json` / `user_override_path` 三处 match 分支；④ 消费端接线（`src/lib/dataSurfaces/loader.ts` 的 `SUPPORTED_SURFACES` + `store.ts` 的 `getFestivalRules`）；⑤ 六栏表（见「## 数据面」）；⑥ 面级快照沿用 `snapshots/surfaces/<id>/` + `restore_surface_snapshot`。
  - **AI schema 同步**：`ai_agent.rs` 的 `registered_surface_ids()` 由 `SURFACES` 派生（自动含新面），`patch_data_surface` / `read_data_surface` / `list_data_surfaces` 的工具描述需补新面形状说明（list 型 / 对象数组型 / map 型三选一：本面为**对象数组型**，`patch` 为 `{"items":[{...}]}`，按 id 并入）。
  - **测试同步**：`src/__tests__/lib/dataSurfacesParity.test.ts` 的 Rust 表 ↔ 前端 `SUPPORTED_SURFACES` 对账自动覆盖新面；新增 `validate_festival_rule` 单测（合法 / 缺字段 / 未知 calendar / 未知 themeId / 未知 activity）。

- **D6 净化展示（content 层铁律）**：content 的 `payload` 一律经既有阅读管线渲染（marked → DOMPurify，与 `reading` 域 A-2 / A-3 同构）；**不渲染任意 HTML**、**不执行脚本**、**不加载外链**（`img` / `a` 的 src / href 缺失即忽略并告警）。灯谜答题计分是**宿主行为**：宿主 `festival` 模块读 content 的 `riddle` 项出题、判分、计分，**计分逻辑不进 content 包**（content 只承载题目数据）。

- **D7 信任边界沿用既有插件纪律**：三类新包走既有 `import_extension_package_at` / `read_package_dir` / `extract_zip`（三条 `MAX_ZIP_*` 配额）/ `spawn_extensions_watcher`（`extensions-changed` 热应用）/ `extensions/<id>/` 目录 + `enabled` 开关 + 卸载确认备份。**无网络执行面**：安装源是本地目录 / 本地 zip；不做市场、不做远程拉取。

- **D8 明确不做**：第五层；把灯谜计分塞 content；任意 CSS / 脚本 / 外链执行；第三方农历库；灯宠；竞品导入器；主题市场 / 常驻 UI；token 层语义变更。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D6 | — | 四层模型 / manifest 扩展 / 主题策略 / 净化展示写入 `openspec/specs/extensions/spec.md`；`festival-calendar` 面写入 `openspec/specs/data-surfaces/spec.md`；两个配置字段写入 `openspec/specs/configuration/spec.md`；动效频率上限为宿主常量（以 Rust 常量为单一真相源，不复制数值） |
| 存储 | `src-tauri/src/config.rs` | `festivalThemeEnabled` | 写 `user/settings.json` 顶层（并加 `festivalManualThemeId`）；开关缺省 `None` = 开（向后兼容）；手动覆盖缺省 `None` = 无覆盖；未知 id 由主题合成层回落 + 告警，不阻塞启动 |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | 开关为 bool；手动覆盖非空白；两者登记 `nested_defaults()` 使补丁边界认键；未知 id 不在此报错（与既有 `activeThemeId` 实现同构） |
| 桥接 | `src-tauri/src/surfaces.rs` | `validate_festival_rule` | 新面进 `SURFACES` 登记并补齐 `embedded_json` / `parse_default_json` / `user_override_path` 分支；`validate_festival_rule` 过滤未知 calendar / 未知 themeId / 未知 activity 并聚合告警；`patch_data_surface` 对象数组型按 id 并入 |
| 消费 | `src/lib/dataSurfaces/store.ts` | `getFestivalRules` | 前端 `SUPPORTED_SURFACES`（`src/lib/dataSurfaces/loader.ts`）与 Rust `SURFACES` 对账测试通过；`src/components/SettingsView.tsx` 开关写 `festivalThemeEnabled` 即生效；手动覆盖优先于节日自动 |
| 回滚 | `src-tauri/src/config.rs` | `restore_surface_snapshot` | 配置字段写前 `snapshot_user` 快照可一步恢复（`restore_snapshot`）；`festival-calendar` 覆盖面级快照 `snapshots/surfaces/festival-calendar/` 可 `restore_surface_snapshot` 回滚；开关关闭即缺省回落 |

> 六栏说明：本 change 触及配置字段（`festivalThemeEnabled` / `festivalManualThemeId`）、主题（节日自动切换）、数据面登记表（`SURFACES` / `SurfaceShape`）、设置页（`SettingsView.tsx`），命中数据面信号（`src-tauri/src/config.rs`、`src-tauri/src/extensions.rs`、`src/components/SettingsView.tsx` 在 `DATA_SURFACE_PATHS` 内；`主题色` / `白名单` / `可配置` / `开关` 关键词命中）。新增 `festival-calendar` 面（形状 `festival-rule`）与两个配置字段；消费落设置页节日主题开关与 `store.ts`；回滚沿用既有配置快照 + 面级快照。

## Risks / Trade-offs

- **D1 任意 CSS 混入 effect** → 字段白名单（只收 `primitive` + `params`）+ `has_forbidden_prefix` 值校验；`css` / `style` / `selector` / `html` 字段出现即拒收该项并告警。
- **D1 动效频率过高** → `motion` 原语 `frequency` 上限为宿主常量（Rust 常量为单一真相源，文档不复制数值；`docs/design/system/spec.md` 明确不做动效规范）+ `disableable: true` 强制；越界该项拒收并告警。
- **D1 asset 体积 / 类型滥用** → 条目数 / 单文件 / 总尺寸三上限 + 扩展名白名单；越界**整体拒绝**并聚合告警，不产生半装包。
- **D1 asset 外链 / 脚本** → 不接受 `url` / `http` / `//` 字段；`.js` / `.mjs` / `.wasm` / `.html` 扩展名拒收。
- **D3 农历表过旧 / 缺失** → 农历规则跳过并告警，公历规则仍生效；不阻塞启动。
- **D3 未知 themeId** → 该规则过滤并告警，不激活；手动覆盖 > 节日自动 > 用户当前 `activeThemeId` 的裁决保证不误切。
- **D4 新字段被补丁边界误判** → 同步登记 `nested_defaults()`；单测覆盖 `patch_config {"festivalThemeEnabled": false}` 与 `{"festivalManualThemeId": "<id>"}`。
- **D5 新面漏同步** → 六处清单（枚举 / 验证器 / 合并 / AI schema / 前端消费 / 测试）逐项自检；`dataSurfacesParity` 对账测试锁定前后端面 id 一致。
- **D6 content 注入** → 净化走既有 DOMPurify 白名单；外链字段缺失即忽略并告警；计分逻辑留宿主，content 只承载数据。
- **回退**：三类新包可卸载（既有 `extensions/<id>/` 卸载管线）；两个配置字段关闭即缺省回落；新面覆盖可 `restore_surface_snapshot` 回滚。

## Open Questions

- 效果原语表的初始闭集（`glow` / `decoration` / `motion`）与各自 `params` 值域由宿主常量表定义（Rust 常量为单一真相源，文档不复制数值；`docs/design/system/spec.md` 明确不做动效规范，不引用其条款）；若实现中发现涉及视觉色值 / 圆角等数值，引 `docs/design/system/spec.md` 现有条款，缺条款先补条款再写码（AGENTS.md 设计段硬约定）。
- 农历映射表的版本策略（`resources/lunar-calendar.json` 的 `version` 与更新节奏），实现时定；本设计只约束「版本化 + 缺失回落」。
