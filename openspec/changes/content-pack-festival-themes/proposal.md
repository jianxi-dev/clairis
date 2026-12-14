## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「灯畔四层模型」（40 行）与 §4 优先级 10（61 行）裁定：灯畔主题 = **四层模型**（token / effect / asset / content），**节日日程不是第五层**，是独立的「主题策略」模型；农历由宿主代码或版本化日历表解析；灯谜题库是 content、答题计分是宿主行为；`kind=content` 需正式扩 manifest schema。优先级 4 的 `theme-pack-batch` 已归档，token 层（`kind=theme` + `activeThemeId` + 省略即派生 + 对比度机检 + P1-8 冲突规则）已落地，本 change 在其上补 **effect / asset / content 三层 + 主题策略**。

现状标月的扩展包 `kind` 闭集是 `{config, registry, skill, theme}`（`src-tauri/src/extension_packages.rs` 的 `manifest_issues` 与 `manifest_json_schema`），`contributes` 只接受 `menus` / `toolbar` / `theme` / `snippets` 四类（`accept_parts`）；主题包只承载颜色 / 圆角 / 阴影 token（`DECLARED_TOKENS` 13 项，`src-tauri/src/extensions.rs`）。用户拿到一份灯谜题库、一套节日光晕效果或一组节日素材，标月没有「纯数据内容包」这个落点——`kind=content` 会被 manifest 校验直接拒收（未知 kind），节日自动切换也没有日期驱动的落点。

本 change 交付优先级 10：**把灯畔四层模型补齐为可安装的扩展包形态**——effect（宿主定义效果原语 + 参数，禁任意 CSS）、asset（本地、限尺寸、无外链、无脚本）、content（纯数据、净化展示），并把「节日日程」落为独立的**主题策略**模型（日期 / 农历驱动切换 `activeThemeId`）。**零执行**：四层都不引入用户代码执行面（§七.1 铁律）。

## What Changes

- **effect 层（氛围）**：`kind=effect` 包声明**宿主定义的效果原语 + 参数**（光晕 / 装饰 / 动效的频率、强度、色值等枚举参数），宿主按原语表解释执行；**禁任意 CSS**（不接受 `css` / `style` / 选择器字段，不接受 `url(` / `expression(` / `var(`）。机检加「动效频率上限 + 可关闭」。
- **asset 层（素材）**：`kind=asset` 包携带**本地素材**（图片 / 字体 / 音效等），限尺寸、限条目数、无外链、无脚本；安装时校验体积与类型，越界整体拒绝并聚合告警。
- **content 层（内容）**：`kind=content` 包携带**纯数据**（灯谜题库 / 典故卡 / 诗词 / 台词 / 对联），宿主**净化展示**（结构化字段 + 文本净化，不渲染任意 HTML / 不执行脚本 / 不加载外链）。**灯谜题库是 content**；**答题计分是宿主行为**（不进 content 包）。
- **主题策略（节日日程，独立模型）**：新增 `festival-calendar` 数据面（日期 → 主题 + 活动，含**版本化农历映射表**），按日期 / 农历驱动切换 `activeThemeId`；设置页开关 + 手动覆盖优先。**不是第五层**，与四层正交。
- **manifest schema 扩展**：`kind` 闭集扩为 `{config, registry, skill, theme, effect, asset, content}`；`contributes` 增 `effects` / `assets` / `content` 三类；新增权限 scope（`effect:apply` / `asset:read` / `content:read`）；JSON Schema 同步；未知 kind 仍拒收。
- **信任边界沿用既有插件纪律**：本地、可禁用、无网络执行面；安装 / 卸载 / 备份 / 快照沿用 `extensions/` 既有管线与 `import_extension_package_at` / `extensions-changed` watcher。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `extensions`：`kind` 闭集扩为七类；新增 `contributes.effects` / `contributes.assets` / `contributes.content` 三类贡献与对应 scope；effect 原语表与参数机检（禁任意 CSS、动效频率上限 + 可关闭）；asset 体积 / 类型 / 条目上限；content 净化展示与字段校验；灯谜题库 content 化、答题计分宿主化。
- `data-surfaces`：新增 `festival-calendar` 面（日期 → 主题 + 活动 + 农历映射），形状 `festival-rule`；默认文件、校验器、合并策略、AI schema、前端消费、测试六处同步。
- `configuration`：新增 `festivalThemeEnabled` 开关与 `festivalManualThemeId` 手动覆盖字段（校验、补丁写边界、持久化）。

## Impact

- 规格：`openspec/specs/extensions/spec.md`（新增 effect / asset / content 三类包与贡献 requirement）；`openspec/specs/data-surfaces/spec.md`（新增 `festival-calendar` 面 requirement）；`openspec/specs/configuration/spec.md`（新增 `festivalThemeEnabled` / `festivalManualThemeId` 字段 requirement）。
- 代码：`src-tauri/src/extension_packages.rs`（`kind` 闭集、`contributes` 三类、scope、JSON Schema、`accept_parts` / `manifest_issues`）、`src-tauri/src/extensions.rs`（effect 原语解释 + 参数机检、asset 校验、content 净化）、`src-tauri/src/surfaces.rs`（`SurfaceShape::FestivalRule` + `SURFACES` 登记 + `validate_festival_rule` + 默认文件 + `user_override_path`）、`src-tauri/src/config.rs`（两个新字段 + `nested_defaults` + `validate_config`）、`src/lib/dataSurfaces/loader.ts` 与 `store.ts`（`SUPPORTED_SURFACES` 对账 + 消费）、`src/components/SettingsView.tsx`（节日主题开关 + 手动覆盖）。
- 数据面：触及配置字段、主题、设置页、数据面登记表，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧包 / 旧配置 / `theme.toml` / 既有面行为保持不变）；无新增外部依赖（农历用宿主代码或版本化日历表，**不引第三方运行时**）；无数据库迁移。用户可见改动：设置页出现「节日主题自动切换」开关；到节日日期自动切到对应主题包；灯谜题库可作为内容包安装并在阅读态净化展示。
- 明确不做：第五层；把灯谜计分塞进 content；任意 CSS / 脚本 / 外链执行；第三方农历库；灯宠（优先级 11 独立立项）。

## Non-Goals

- 不做第五层（节日日程是独立的主题策略模型，不是第五层）。
- 不把灯谜答题计分塞进 content 包（计分是宿主行为）。
- 不引入任意 CSS / 脚本 / 外链执行面；不引第三方农历运行时。
- 不做灯宠（优先级 11 独立立项）、竞品主题导入器（优先级 5 已归档）、主题市场 / 常驻 UI。
- 不改 token 层语义（`kind=theme` / `activeThemeId` / 省略即派生 / 对比度机检 / P1-8 冲突规则保持现状）。

## Risks

- **任意 CSS 混入 effect**：只收 `primitive` + `params` 字段白名单，值过 `has_forbidden_prefix`，`css` / `style` / `selector` / `html` 字段出现即拒收该项并告警。
- **动效频率过高 / 不可关**：`motion` 原语强制 `disableable: true` 与宿主常量上限；越界拒收并告警（上限以 Rust 常量为单一真相源，文档不复制数值）。
- **asset 体积 / 外链 / 脚本滥用**：条目数 / 单文件 / 总尺寸三上限 + 扩展名白名单，越界整体拒绝；不接受外链字段与脚本扩展名。
- **content 注入**：净化走既有 DOMPurify 白名单，不渲染任意 HTML、不执行脚本、不加载外链；计分逻辑留宿主。
- **农历表缺失 / 过旧**：农历规则跳过并告警、公历规则仍生效，不阻塞启动。
- **新数据面漏同步**：枚举 / 验证器 / 合并 / AI schema / 前端消费 / 测试六处清单 + 前后端面 id 对账测试锁定。
- **回退**：新包可卸载；配置字段关闭即缺省回落；新面覆盖可 `restore_surface_snapshot` 回滚。
