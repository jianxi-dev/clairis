## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「灯畔四层模型」（40 行）与 §4 优先级 11（62 行）裁定：**灯宠独立立项**——状态机 + 素材 + 交互的功能域，素材驱动，排主题批之后。素材已齐（`docs/research/interaction/灯的文化元素及功能.md`：三套基调青卷/星阑/元夕、灯宠「灵灯」7 状态形态表、台词库、灯谜库、典故卡、动画规范）。

前置已落地：优先级 4 `theme-pack-batch`（token 层 `kind=theme` + `activeThemeId`）、优先级 10 `content-pack-festival-themes`（effect / asset / content 三层 + `festival-calendar` 主题策略 + 灯谜 content + 节日切换）。但**灯宠本体在标月没有任何落点**：7 状态形态没有状态机、灯宠素材（皮肤 / 光晕）没有 asset 消费端、台词 / 典故 / 灯谜没有 content 消费端、状态随阅读 / AI / 写作 / 影音 / 节日切换没有宿主行为、灯宠显示 / 动画 / 音效开关没有配置字段。

本 change 交付优先级 11：**灯宠（灵灯）独立功能域**——7 状态状态机 + 素材（走 asset 层）+ 台词 / 提示 / 灯谜（走 content 层）+ 渲染与交互 + 状态持久与设置页 + 节日联动。**零执行**：不引第三方依赖、无网络执行面、素材本地限尺寸（沿用 asset 门）、不新增第五层。

## What Changes

- **状态机（7 状态）**：灯宠有 7 个状态——专注阅读 / AI 思考 / 写作模式 / 影音休闲 / 网页浏览 / 节日 / 休眠。状态由宿主按当前活动（打开文档 / AI 对话 / 新建笔记 / 音视频播放 / 网页加载 / 节日命中 / 闲置）推导；每次只有一个状态生效。状态机是宿主行为，不进 content / asset。
- **素材（asset 层）**：灯宠皮肤 / 光晕素材走既有 `kind=asset` 包（本地、限尺寸、无外链、无脚本）；宿主按当前状态选素材（如节日状态选花灯素材）。素材不承载状态逻辑，状态→素材的映射是宿主行为。
- **台词 / 提示 / 灯谜（content 层）**：台词（`type=line`）、典故卡（`type=allusion`）、诗词（`type=poem`）、灯谜（`type=riddle`）走既有 `kind=content` 包；宿主按状态取台词、点击灯宠随机一句、长按唤起 AI；灯谜复用既有 `festival` 模块出题判分（计分仍是宿主行为，不进 content）。
- **渲染与交互**：灯宠是常驻小浮层（非模态、不抢焦点），渲染当前状态的素材 + 光晕动效；点击随机台词、长按唤起 AI、灯谜面板出题；动画可关闭（低配设备走静态灯宠）。
- **状态持久 + 设置页**：灯宠显示开关、动画开关、音效开关、当前皮肤、成长值（阅读 / 写作 / AI / 浏览积累）落 `user/settings.json`；设置页新增「灯宠」分区。成长值是派生状态（state 层），不进 user 层。
- **节日联动**：节日命中时（复用既有 `festival-calendar` 面 + `today_festival_hits`）灯宠切「节日」状态并选对应节日素材；与主题切换（`resolve_festival_theme_id`）解耦——灯宠状态是独立维度，不写 `activeThemeId`。
- **零执行 / 零新依赖**：不引第三方；素材本地；无网络执行面；不新增第五层；不改 token 层语义。

## Capabilities

### New Capabilities

- `lamp-pet`：灯宠（灵灯）功能域——7 状态状态机、素材 / 台词 / 灯谜消费、渲染与交互、状态持久与设置、节日联动、零执行。

### Modified Capabilities

- `configuration`：新增灯宠配置字段（显示 / 动画 / 音效开关、当前皮肤 id）与成长值派生状态；`validate_config` 校验、`nested_defaults` 登记、设置页消费。
- `extensions`：asset / content 两层新增**灯宠消费端**（灯宠素材选择、台词 / 典故 / 灯谜取用）；不新增 kind、不改 manifest schema。

## Impact

- 规格：新建 `openspec/specs/lamp-pet/spec.md`（状态机 / 素材 / 内容消费 / 渲染交互 / 持久与设置 / 节日联动 / 零执行）；`openspec/specs/configuration/spec.md` 新增灯宠配置字段 requirement；`openspec/specs/extensions/spec.md` 新增灯宠消费端 requirement（asset / content 的灯宠用途）。
- 代码：新增 `src-tauri/src/lamp.rs`（状态机 + 素材 / 内容选择 + 成长值）、`src-tauri/src/commands/lamp_cmd.rs`（命令注册）；`src-tauri/src/config.rs`（新字段 + `nested_defaults` + `validate_config`）、`src-tauri/src/extensions.rs`（asset / content 消费端投影）、`src/lib/extensions/bundle.ts`（灯宠素材 / 内容接入）、`src/components/LampPet.tsx`（渲染与交互）、`src/components/SettingsView.tsx`（灯宠分区）、`src/hooks/useConfig.ts`（新字段桥接）、`src/stores/`（灯宠状态）。
- 数据面：触及配置字段（灯宠开关 / 皮肤）、设置页、asset / content 消费，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧配置 / 旧包行为不变）；无新增外部依赖；无数据库迁移。用户可见改动：界面出现灯宠浮层；随阅读 / AI / 写作 / 影音 / 网页 / 节日切换状态；点击出随机台词；长按唤起 AI；设置页可关灯宠 / 动画 / 音效、选皮肤；节日命中切节日状态。
- 明确不做：第五层；把状态机塞进 content / asset；任意 CSS / 脚本 / 外链执行；第三方依赖；网络执行面；把灯宠并入主题批（独立立项）；改 token 层语义。

## Non-Goals

- 不做第五层（灯宠是独立功能域，不是主题包的一层）。
- 不把状态机 / 状态→素材映射塞进 content 或 asset（素材与内容只承载数据，状态推导是宿主行为）。
- 不引入任意 CSS / 脚本 / 外链执行面；不引第三方依赖；不做网络执行面。
- 不改 token 层语义（`kind=theme` / `activeThemeId` / 对比度机检 / P1-8 冲突规则保持现状）。
- 不改节日策略模型（`festival-calendar` 面 + `resolve_festival_theme_id` 保持现状，灯宠只读命中）。
- 不做灯宠市场 / 常驻复杂 UI（灯宠是小浮层，设置页一个分区）。
- 不做音效素材库（音效开关先落配置字段；素材后续随 asset 包扩展，本 change 不交付音效素材）。

## Risks

- **状态推导误判**：活动检测（当前文档类型 / AI 对话 / 音视频播放 / 网页加载 / 闲置）可能误判；状态机须有明确优先级（用户显式交互 > 活动推导 > 闲置）与回落（未知活动 → 专注阅读或休眠），并在 design 明确。
- **素材 / 内容缺失**：asset / content 包未安装或素材缺失时灯宠须回落内置默认（素盏灵灯 + 内置台词），不崩溃、不空白。
- **成长值膨胀**：成长值是派生状态，须有上限与持久策略；不阻塞启动，写失败降级为不积累。
- **动画性能 / 频闪**：动画沿用 effect 层「动效频率上限 + 可关闭」纪律；灯宠动画默认低强度呼吸光，可关闭，低配走静态。
- **新配置字段被补丁边界误判**：同步登记 `nested_defaults()`；单测覆盖。
- **新数据面漏同步**：本 change 不新增数据面形状（灯宠配置走 config 字段，成长值走 state 层）；若实现中发现需要新面，按 `docs/agents/data-surface.md` §四点六补六处同步。
- **回退**：灯宠开关关闭即缺省回落（不显示）；配置字段写前 `snapshot_user` 快照可一步恢复；asset / content 包可卸载。
