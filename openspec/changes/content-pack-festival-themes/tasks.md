# 任务 — content-pack-festival-themes

> 1 任务 = 1 票；票标题前缀 `[change=content-pack-festival-themes/N]`。
> 5 个顶层任务按垂直切片与依赖顺序：1 manifest schema 扩展（地基）→ 2 effect 层 / 3 asset 层 / 4 content 层（2、3 可与 4 并行）→ 5 festival-calendar 面 + 主题策略与设置页（依赖 1 与 4）。
> 票级「数据面」= 该票各子项声明的并集；全 change 五票并集覆盖 design.md「## 数据面」六栏（规格 / 存储 / 校验 / 桥接 / 消费 / 回滚）。
> 触及配置字段、数据面登记表、主题、设置页，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。
>
> 票清单（标题 + 依赖 + 数据面）：
> 1. `[change=content-pack-festival-themes/1] manifest schema 扩展（kind 七类 + 三类 contributes + scope）` — 依赖：无 — 数据面：规格,校验
> 2. `[change=content-pack-festival-themes/2] effect 层（效果原语 + 参数机检，禁任意 CSS）` — 依赖：1 — 数据面：校验,桥接
> 3. `[change=content-pack-festival-themes/3] asset 层（本地素材 + 体积 / 类型门）` — 依赖：1 — 数据面：校验
> 4. `[change=content-pack-festival-themes/4] content 层（纯数据 + 净化展示，灯谜计分宿主化）` — 依赖：1 — 数据面：校验,桥接
> 5. `[change=content-pack-festival-themes/5] festival-calendar 面 + 主题策略 + 设置页` — 依赖：1、4 — 数据面：存储,校验,消费,回滚

## 1. manifest schema 扩展（kind 七类 + 三类 contributes + scope）
- [ ] 1 manifest schema 扩展（kind 七类 + 三类 contributes + scope）
  - **Blocked by**: 无（地基）

  - 1.1 `kind` 闭集扩七类 + 三类贡献校验：`extension_packages.rs` 的 `manifest_issues` 与 `manifest_json_schema` 的 `kind` enum 由 `{config, registry, skill, theme}` 扩为 `{config, registry, skill, theme, effect, asset, content}`；`contributes_issues` 与 `accept_parts` 增 `effects` / `assets` / `content` 三段（各需 scope `effect:apply` / `asset:read` / `content:read`），`AcceptedContributions` 增三字段；`derive_execution` 对三类新贡献仍推导 `"declarative"`；未知 kind 仍拒收。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：导入 `kind: "widget"` 的包被拒并给出「kind 不属于闭集」错误；导入 `kind: "effect"` 且含 `contributes.effects` 的包正常列出；缺 `effect:apply` scope 的 effects 贡献被拒并聚合告警；旧 `kind=theme` 包行为逐条不变；`manifest_json_schema` 的 kind enum 含七类。
  - **数据面**: 规格,校验

## 2. effect 层（效果原语 + 参数机检，禁任意 CSS）
- [ ] 2 effect 层（效果原语 + 参数机检，禁任意 CSS）
  - **Blocked by**: 1（manifest kind 闭集与 contributes 校验）

  - 2.1 效果原语表与参数校验：`extensions.rs` 新增效果原语闭集（初始 `glow` / `decoration` / `motion`）与 `validate_effect_entry`——`{id, primitive, params}` 形状、`primitive` 属闭集、`params` 键值按原语分派（颜色走 `is_valid_color`、`motion.frequency` 不超宿主常量上限、`motion.disableable` 必须 `true`）；`css` / `style` / `selector` / `html` 字段出现即拒收；所有值过 `has_forbidden_prefix`（拒 `url(` / `expression(` / `var(`）。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/extension_packages.rs`
  - AC：含 `css` 字段或 `url(` 值的效果项被拒并聚合告警；`motion` 的 `frequency` 越界或未声明 `disableable` 被拒并告警；合法效果项进 `accepted.effects` 且不含任意 CSS 透传。
  - **数据面**: 校验

  - 2.2 效果包安装与解释生效：`import_extension_package_at` / `read_package_dir` 对 `kind=effect` 包走既有 zip 纪律（三条 `MAX_ZIP_*` 配额）；宿主按原语表解释 `accepted.effects`（初始落 `extensions.rs` 的效果合成），`extensions-changed` 热应用；效果项可卸载（既有 `extensions/<id>/` 卸载管线）。
  - 模块：`src-tauri/src/extension_packages.rs`、`src-tauri/src/extensions.rs`
  - AC：导入 `kind=effect` 包后其效果原语在宿主生效（如 `glow` 参数进入效果合成）；卸载后效果消失；`extensions-changed` 事件 1 秒内前端重建。
  - **数据面**: 桥接

## 3. asset 层（本地素材 + 体积 / 类型门）
- [ ] 3 asset 层（本地素材 + 体积 / 类型门）
  - **Blocked by**: 1（manifest kind 闭集与 contributes 校验）

  - 3.1 素材清单校验与体积门：`extensions.rs` 新增 `validate_asset_entry`——`{id, path, kind}` 形状、`kind` 属闭集 `image` / `font` / `audio` / `texture`、扩展名白名单；不接受 `url` / `http` / `//` 字段；`.js` / `.mjs` / `.wasm` / `.html` 拒收。`import_extension_package_at` 对 `kind=asset` 包校验条目数 / 单文件 / 总尺寸三上限，越界**整体拒绝**并聚合告警。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/extension_packages.rs`
  - AC：越界 asset 包被整体拒绝、不产生半装包或残留目录；含 `.js` / `url` 字段的项被拒并告警；合法素材包正常列出且素材可由宿主按 `kind` 读取。
  - **数据面**: 校验

## 4. content 层（纯数据 + 净化展示，灯谜计分宿主化）
- [ ] 4 content 层（纯数据 + 净化展示，灯谜计分宿主化）
  - **Blocked by**: 1（manifest kind 闭集与 contributes 校验）

  - 4.1 content 项校验与净化展示：`extensions.rs` 新增 `validate_content_entry`——`{id, type, payload}` 形状、`type` 属闭集 `riddle` / `allusion` / `poem` / `line` / `couplet`、`payload` 为结构化字段（`riddle` = `{question, answer, hint?}`）；展示走既有阅读管线（marked → DOMPurify），不渲染任意 HTML / 不执行脚本 / 不加载外链（`img` / `a` 的 src / href 缺失即忽略并告警）。
  - 模块：`src-tauri/src/extensions.rs`、`src/renderers/`（既有管线复用）
  - AC：含 `<script>` 或外链 `<img>` 的 content 项展示被净化、脚本不执行、外链不加载并告警；合法 `riddle` 项展示为题目文本。
  - **数据面**: 校验

  - 4.2 灯谜答题计分宿主化：宿主新增 `festival` 模块读 `riddle` 类型 content 出题、判分、计分；**计分逻辑不进 content 包**（content 只承载 `question` / `answer` / `hint`）。
  - 模块：`src-tauri/src/festival.rs`（新增）、`src-tauri/src/lib.rs`（命令注册）
  - AC：宿主可对 `riddle` content 出题并判分计分；content 包内不含计分逻辑；答题结果可在阅读态展示。
  - **数据面**: 桥接

## 5. festival-calendar 面 + 主题策略 + 设置页
- [ ] 5 festival-calendar 面 + 主题策略 + 设置页
  - **Blocked by**: 1, 4（5.3 依赖 4.2 的 `festival` 模块；与 2、3 可并行）

  - 5.1 `festival-calendar` 面六处同步：`surfaces.rs` 新增 `SurfaceShape::FestivalRule`（`as_str` 映射 `"festival-rule"`）+ `SURFACES` 登记 `festival-calendar`（`SurfaceSpec` 全字段：`default_file: "festival-calendar.json"` / `merge: MergeStrategy::ById` / `default_source: DefaultSource::Embedded` / `snapshot: SnapshotPolicy::Enabled`）+ `validate_festival_rule`（`calendar` ∈ `solar` / `lunar`、`themeId` 指向已安装主题包、`activity` ∈ `lantern` / `couplet` / `riddle`）+ 补齐 `embedded_json` / `parse_default_json` / `user_override_path` 三处 match 分支 + `resources/festival-calendar.default.json` 默认文件；`loader.ts` 的 `SUPPORTED_SURFACES` 与 `store.ts` 的 `getFestivalRules` 接线；`ai_agent.rs` 工具描述补新面与对象数组型 patch 形状说明；`dataSurfacesParity` 对账测试覆盖。
  - 模块：`src-tauri/src/surfaces.rs`、`src-tauri/src/resources/festival-calendar.default.json`、`src/lib/dataSurfaces/loader.ts`、`src/lib/dataSurfaces/store.ts`、`src-tauri/src/ai_agent.rs`、`src/__tests__/lib/dataSurfacesParity.test.ts`
  - AC：新面进 `SURFACES` 与前端 `SUPPORTED_SURFACES` 且对账测试通过；非法规则（未知 calendar / 未知 themeId / 未知 activity）被过滤并聚合告警；`patch_data_surface {"id":"festival-calendar","patch":{"items":[{...}]}}` 按 id 并入生效；`restore_surface_snapshot` 可回滚该面。
  - **数据面**: 消费

  - 5.2 农历版本化日历表 + 命中计算：`resources/lunar-calendar.json`（含 `version`）+ 宿主农历解析（公历 ↔ 农历映射）；启动与跨日时计算今日命中规则（公历 + 农历）；表缺失 / 版本过旧时农历规则跳过并告警，公历规则仍生效。
  - 模块：`src-tauri/src/resources/lunar-calendar.json`、`src-tauri/src/festival.rs`
  - AC：农历节日（如元宵）在对应公历日期命中；表缺失时农历规则跳过并告警、公历规则仍命中；不引第三方农历依赖（`Cargo.toml` 无新增农历库）。
  - **数据面**: 校验

  - 5.3 配置字段 + 切换裁决 + 设置页入口：`config.rs` 新增 `festivalThemeEnabled` / `festivalManualThemeId`（`skip_serializing_if` + `nested_defaults` 登记 + `validate_config` 校验）；宿主按「手动覆盖 > 节日自动 > 用户当前 `activeThemeId`」裁决切换；`SettingsView.tsx` 新增节日主题开关 + 手动覆盖选择。
  - 模块：`src-tauri/src/config.rs`、`src-tauri/src/festival.rs`、`src/components/SettingsView.tsx`
  - AC：`patch_config {"festivalThemeEnabled": false}` 与 `{"festivalManualThemeId": "<id>"}` 写入成功且重启保持；开关关闭时节日自动停用以 `activeThemeId` 为准；手动覆盖存在时节日自动不覆盖；设置页开关与选择器生效且 1 秒内重建 token 表；写前快照可由 `restore_config_snapshot` 回滚并恢复这两字段。
  - **数据面**: 存储,回滚
