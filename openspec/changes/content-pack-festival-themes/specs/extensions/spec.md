## ADDED Requirements

### Requirement: CP-1 effect 包（kind=effect）与效果原语

扩展包 `kind` 闭集 SHALL 由 `{config, registry, skill, theme}` 扩为 `{config, registry, skill, theme, effect, asset, content}`。`kind=effect` 的包 SHALL 通过 `contributes.effects` 声明**宿主定义的效果原语 + 参数**数组，每项形状为 `{id, primitive, params}`。`primitive` SHALL 属于宿主原语闭集（初始 `glow` / `decoration` / `motion`）；`params` 的键与值域 SHALL 由该原语决定（如 `motion` 的 `frequency` 上限、`intensity` 枚举、颜色值走 `is_valid_color`）。

效果包 SHALL NOT 接受任意 CSS：`css` / `style` / `selector` / `html` 字段出现即拒收该项并聚合告警；所有值 SHALL 过 `has_forbidden_prefix`（拒 `url(` / `expression(` / `var(`）。`motion` 原语 SHALL 强制 `disableable: true` 且 `frequency` 不超过宿主常量上限（上限以 Rust 常量为单一真相源，不在此复制数值；`docs/design/system/spec.md` 明确不做动效规范，不引用其条款）；越界该项 SHALL 被拒并告警。效果包 SHALL 声明 `effect:apply` scope，缺 scope 的贡献 SHALL 被拒并告警。

#### Scenario: kind=effect 包可导入并列出

- **WHEN** 用户导入一个 `kind: "effect"`、含合法 `contributes.effects` 的包
- **THEN** 该包 SHALL 正常列出，其效果原语可由宿主按原语表解释生效

#### Scenario: 任意 CSS 被拒

- **WHEN** 某效果项含 `css: "body{color:red}"` 或值以 `url(` 开头
- **THEN** 该项 SHALL 被拒并聚合一条告警，其余合法项与该包 SHALL 正常列出

#### Scenario: 动效频率越界被拒

- **WHEN** 某 `motion` 效果项的 `frequency` 超过宿主上限或未声明 `disableable: true`
- **THEN** 该项 SHALL 被拒并聚合一条告警，其余合法项 SHALL 正常生效

### Requirement: CP-2 asset 包（kind=asset）与素材边界

`kind=asset` 的包 SHALL 通过 `contributes.assets` 声明本地素材清单数组，每项形状为 `{id, path, kind}`；`kind` SHALL 属于闭集 `image` / `font` / `audio` / `texture`。素材文件 SHALL 随包落 `extensions/<id>/assets/`。安装时 SHALL 校验条目数上限、单文件尺寸上限、总尺寸上限与扩展名白名单；任一越界 SHALL **整体拒绝**该包并聚合告警，SHALL NOT 产生半装包。

素材 SHALL NOT 含外链（不接受 `url` / `http` / `//` 字段）与脚本（`.js` / `.mjs` / `.wasm` / `.html` 扩展名拒收）。素材包 SHALL 声明 `asset:read` scope，缺 scope 的贡献 SHALL 被拒并告警。

#### Scenario: kind=asset 包可导入并列出

- **WHEN** 用户导入一个 `kind: "asset"`、素材清单与文件齐全的包
- **THEN** 该包 SHALL 正常列出，素材可由宿主按 `kind` 读取

#### Scenario: 越界整体拒绝

- **WHEN** 某素材包超过条目数 / 单文件 / 总尺寸任一上限，或含 `.js` / `.html` 素材
- **THEN** 该包 SHALL 被整体拒绝并聚合一条告警，SHALL NOT 产生半装包或残留目录

#### Scenario: 外链字段被拒

- **WHEN** 某素材项含 `url: "https://..."` 或 `path` 以 `//` 开头
- **THEN** 该项 SHALL 被拒并聚合告警，其余合法素材与该包 SHALL 正常列出

### Requirement: CP-3 content 包（kind=content）与净化展示

`kind=content` 的包 SHALL 通过 `contributes.content` 声明纯数据数组，每项形状为 `{id, type, payload}`；`type` SHALL 属于闭集 `riddle`（灯谜）/ `allusion`（典故卡）/ `poem`（诗词）/ `line`（台词）/ `couplet`（对联）。`payload` SHALL 为结构化字段（如 `riddle` = `{question, answer, hint?}`）。

宿主展示 content SHALL 走既有阅读管线（marked → DOMPurify）：SHALL NOT 渲染任意 HTML、SHALL NOT 执行脚本、SHALL NOT 加载外链（`img` / `a` 的 src / href 缺失即忽略并聚合告警）。内容包 SHALL 声明 `content:read` scope，缺 scope 的贡献 SHALL 被拒并告警。

**灯谜题库 SHALL 是 content**；**答题计分 SHALL 是宿主行为**——计分逻辑 SHALL 留在宿主 `festival` 模块，SHALL NOT 进入 content 包。

#### Scenario: kind=content 包可导入并列出

- **WHEN** 用户导入一个 `kind: "content"`、含合法 `contributes.content` 的包
- **THEN** 该包 SHALL 正常列出，其 content 项可由宿主净化展示

#### Scenario: 净化展示拒绝 HTML 与外链

- **WHEN** 某 content 项的 `payload` 含 `<script>` 或 `<img src="https://...">`
- **THEN** 展示 SHALL 经 DOMPurify 白名单过滤，脚本 SHALL NOT 执行，外链 SHALL NOT 加载，并聚合一条告警

#### Scenario: 灯谜计分是宿主行为

- **WHEN** 宿主读 `riddle` 类型 content 出题并判分
- **THEN** 计分逻辑 SHALL 在宿主内，content 包 SHALL 只承载题目数据（`question` / `answer` / `hint`）

### Requirement: CP-4 manifest schema 扩展与旧包兼容

`manifest_json_schema` 的 `kind` enum SHALL 同步扩为七类；`contributes_issues` 与 `accept_parts` SHALL 增 `effects` / `assets` / `content` 三段校验。未知 `kind` SHALL 仍被拒收。`derive_execution` 对三类新贡献 SHALL 仍推导 `"declarative"`（无执行面）。旧包（无新字段、`kind` 属既有四类）SHALL 行为不变。三类新包 SHALL 沿用既有插件纪律：本地目录 / 本地 zip 安装、可禁用、卸载前确认 + 备份、零执行、无网络执行面。

#### Scenario: 未知 kind 仍拒收

- **WHEN** 导入一个 `kind: "widget"` 的包
- **THEN** manifest 校验 SHALL 拒收并给出「kind 不属于闭集」的错误

#### Scenario: 旧包行为不变

- **WHEN** 导入一个 `kind: "theme"`、无新字段的旧包
- **THEN** 该包 SHALL 与现状逐条一致地列出并激活

### Requirement: CP-5 主题策略（节日日程）与农历解析

节日日程 SHALL 是独立的**主题策略**模型（日期驱动主题切换），SHALL NOT 作为四层模型之外的第五层。策略规则由数据面 `festival-calendar` 承载（面形状与校验见 data-surfaces 域 DS-20）；宿主 SHALL 按本机本地日期计算「今日命中规则 → 目标 `themeId` + 可选 `activity`」，日期变化（跨日）时 SHALL 重算。

农历 `(month, day)` SHALL 由宿主代码或宿主内置的**版本化日历表**（`resources/lunar-calendar.json`，含 `version` 字段）解析；宿主 SHALL NOT 引入第三方农历运行时。表缺失或版本过旧时，农历规则 SHALL 跳过并聚合告警，公历规则 SHALL 仍生效，SHALL NOT 阻塞启动。

#### Scenario: 公历节日规则命中

- **WHEN** 今日为某公历节日规则的 `(month, day)`
- **THEN** 宿主 SHALL 计算该规则为命中，其 `themeId` 参与主题切换裁决

#### Scenario: 农历规则命中与表缺失回落

- **WHEN** 今日对应某农历节日规则的农历 `(month, day)`
- **THEN** 宿主 SHALL 按版本化日历表解析并命中该规则；当日历表缺失或版本过旧时，农历规则 SHALL 被跳过并聚合一条告警，公历规则 SHALL 仍生效，应用 SHALL NOT 崩溃或阻塞启动

### Requirement: CP-6 节日主题切换裁决

宿主 SHALL 在启动与跨日时计算「今日节日 → themeId」，并与 `festivalThemeEnabled`、`festivalManualThemeId` 按**手动覆盖 > 节日自动 > 用户当前 `activeThemeId`** 裁决。`festivalThemeEnabled` 为 `false` 时节日自动切换 SHALL 停用以用户当前 `activeThemeId` 为准。手动覆盖存在时节日自动 SHALL NOT 覆盖它。

#### Scenario: 自动切换到节日主题

- **WHEN** `festivalThemeEnabled` 非 `false`、无手动覆盖，且今日命中某节日规则
- **THEN** 生效主题 SHALL 切到该规则的 `themeId`，前端 1 秒内重建 token 表

#### Scenario: 手动覆盖优先

- **WHEN** `festivalManualThemeId` 指向某主题包且今日命中节日规则
- **THEN** 生效主题 SHALL 保持手动覆盖的包，节日自动 SHALL NOT 覆盖

#### Scenario: 开关关闭

- **WHEN** `festivalThemeEnabled` 为 `false`
- **THEN** 节日自动切换 SHALL 停用，生效主题 SHALL 为用户当前 `activeThemeId`
