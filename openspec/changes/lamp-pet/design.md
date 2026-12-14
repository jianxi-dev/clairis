# 设计 — lamp-pet

> 归属：优先级 11（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「灯畔四层模型」（40 行）/ §4 优先级 11（62 行）、`docs/design/plugin-customization-lamp-feedback-round2.md` §三.3、`docs/research/interaction/灯的文化元素及功能.md`（素材已齐：7 状态形态表 / 台词库 / 灯谜库 / 典故卡 / 动画规范）。
> 复用前置：优先级 4 `theme-pack-batch`（token 层）、优先级 10 `content-pack-festival-themes`（effect / asset / content 三层 + `festival-calendar` 主题策略 + 灯谜 content + 节日切换）已归档。本 change 在其上补**灯宠功能域**，不改 token 层语义、不改节日策略模型。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## Context

现状（实测，行号可能漂移，开工前复核）：

| 事实 | 位置 | 说明 |
|---|---|---|
| 扩展包 `kind` 闭集 | `src-tauri/src/extension_packages.rs` `manifest_issues` / `manifest_json_schema` | `{config, registry, skill, theme, effect, asset, content}` 七类 |
| asset 层 | `src-tauri/src/extensions.rs` `validate_asset_entry` / `accept_asset_entries` | `kind=asset` 包；本地素材，限尺寸 / 类型 / 条目，无外链 / 脚本 |
| content 层 | `src-tauri/src/extensions.rs` `validate_content_entry` / `accept_content_entries` | `kind=content` 包；`CONTENT_TYPES = {riddle, allusion, poem, line, couplet}`；净化展示 |
| 内容贡献投影 | `src-tauri/src/extension_packages.rs` `AcceptedContributions.content` / `enabled_contributions` | 合法 content 项聚合进 `contributions.content` |
| 节日策略 | `src-tauri/src/festival.rs` `today_festival_hits` / `resolve_festival_theme_id` | 读 `festival-calendar` 面；`FestivalHit { id, label, calendar, month, day, themeId, activity }` |
| 灯谜计分 | `src-tauri/src/festival.rs` `riddle_next_at` / `riddle_judge_at` | 读 `riddle` content 出题判分；计分是宿主行为 |
| 配置字段 | `src-tauri/src/config.rs` `AppConfig` / `nested_defaults` / `validate_config` | 字段 + `skip_serializing_if` + `nested_defaults` 登记 |
| 设置页 | `src/components/SettingsView.tsx` `SECTIONS` | 11 分类；扩展 / 外观 / 阅读空间等 |
| 能力开关 | `src/lib/capabilities.ts` `CapabilityId` / `CAPABILITY_META` | 4 项内置能力；走 `config.capabilities` |
| 扩展快照 | `src-tauri/src/extensions.rs` `ExtensionsSnapshot { snippets, templates, theme, effects, warnings }` | `list_extensions` 返回；前端 `loadExtensionBundle` 消费 |
| 前端素材桥 | `src/lib/railCards.ts` / `src/renderers/html.ts` `convertFileSrc` | `asset://` 协议加载本地素材 |

**结论**：灯宠本体无落点——7 状态无状态机、素材 / 台词 / 灯谜无消费端、状态切换无宿主行为、开关 / 皮肤无配置字段。本 change 补这五处，全部复用既有 asset / content / festival / config 机制。

## Goals / Non-Goals

**Goals:**

- 灯宠 = 独立功能域：7 状态状态机 + 素材（asset 层）+ 台词 / 提示 / 灯谜（content 层）+ 渲染交互 + 持久与设置 + 节日联动。
- 素材驱动、零执行：不引第三方、无网络执行面、素材本地限尺寸（沿用 asset 门）、内容净化展示（沿用 content 净化）。
- 复用既有机制：asset / content / festival / config / 能力开关，不新增第五层、不改 token 层语义、不改节日策略模型。
- 状态持久：灯宠开关 / 动画 / 音效 / 皮肤落 user 层；成长值落 state 层（派生状态）。
- 节日联动：读 `today_festival_hits` 命中切节日状态；与 `resolve_festival_theme_id` 解耦（灯宠不写 `activeThemeId`）。

**Non-Goals:**

- 第五层——不做。
- 把状态机 / 状态→素材映射塞进 content 或 asset——不做（素材与内容只承载数据）。
- 任意 CSS / 脚本 / 外链执行；第三方依赖；网络执行面——不做。
- 改 token 层语义、改节日策略模型——不做。
- 灯宠市场 / 常驻复杂 UI——不做。
- 音效素材库——不做（先落音效开关配置字段；素材后续随 asset 包扩展）。

## Decisions

- **D1 灯宠 = 独立功能域，不是主题包的一层**：灯宠有独立的状态机、渲染、交互、持久与设置，与主题包四层（token / effect / asset / content）正交。灯宠**消费** asset / content 两层（素材 / 台词 / 灯谜），但不**定义**新层。备选：把灯宠并入主题批作为第五层——**否决**：交接 §3 明确「灯宠独立立项」，且四层模型是「主题包分类」，灯宠是「常驻陪伴功能」，混在一起会让主题包变成万能包。

- **D2 7 状态状态机（宿主行为）**：灯宠有 7 个状态，每次只有一个生效：

  | 状态 | 触发（宿主推导） | 素材（asset） | 台词（content `line`） |
  |---|---|---|---|
  | 专注阅读 | 打开文档 / PDF / Markdown 阅读 | 素盏青灯 | 「青灯伴卷，静阅时光」 |
  | AI 思考 | AI 提问 / 生成 / 思路梳理 | 灵灯光晕扩散 | 「一灯启思，为你寻光」 |
  | 写作模式 | 新建笔记 / 写方案 / 创作 | 跳动烛火 | 「灯前落笔，静待灵感」 |
  | 影音休闲 | 音视频播放 | 暖光松弛 | 「灯火相伴，且听且看」 |
  | 网页浏览 | 网页加载 / 查阅资料 | 微光平稳 | 「循光而往，遍览知闻」 |
  | 节日 | `today_festival_hits` 命中 | 花灯 / 兔灯 / 宫灯 | 「灯火良宵，共赴佳期」 |
  | 休眠 | 闲置超时 / 后台 | 微光若隐若现 | 「灯息暂歇，静待唤我」 |

  - **状态推导优先级**：用户显式交互（点击 / 长按）> 活动推导（当前活动类型）> 节日命中 > 闲置超时。节日命中是活动推导的一个输入（节日时优先切节日状态）。
  - **状态转换触发**：① 活动变化（打开文档 / 进入 AI / 播放媒体 / 网页加载 / 新建笔记）；② 时间（闲置超时 → 休眠；跨日重算节日）；③ 交互（点击 / 长按 / 灯谜答对）；④ 节日（`today_festival_hits` 命中 / 失效）。
  - **状态持久**：当前状态**不落 user 层**（状态是派生态，每次启动按活动重算）；仅「灯宠显示开关 / 动画开关 / 音效开关 / 当前皮肤 id」落 user 层。成长值落 state 层。
  - 备选：把状态落 user 层持久——**否决**：状态是活动推导的派生态，持久化会让「打开文档时仍停在节日状态」这类不一致；每次启动重算更简单。

- **D3 素材走 asset 层（灯宠消费端）**：灯宠皮肤 / 光晕素材由 `kind=asset` 包提供（本地、限尺寸、无外链、无脚本，沿用 `validate_asset_entry` 门）。宿主按当前状态选素材：状态→素材 id 的映射是**宿主行为**（初始内置映射：专注阅读→素盏、AI→灵灯光晕、写作→烛火、影音→暖光、网页→微光、节日→花灯、休眠→余光）。素材缺失时回落内置默认（素盏灵灯 + 内置光晕参数）。
  - 备选：灯宠素材写死宿主代码——**否决**：违反 D6（一切可变状态皆文本），用户无法换皮肤。
  - 备选：灯宠素材走 effect 层——**否决**：effect 是「效果原语 + 参数」（光晕 / 装饰 / 动效），素材是「图片 / 字体 / 音频文件」，两类信任边界不同。

- **D4 台词 / 典故 / 灯谜走 content 层（灯宠消费端）**：台词（`type=line`）、典故卡（`type=allusion`）、诗词（`type=poem`）、灯谜（`type=riddle`）由 `kind=content` 包提供（纯数据、净化展示，沿用 `validate_content_entry`）。宿主按状态取台词（状态→`line` 的映射是宿主行为）；点击灯宠随机一句（从当前状态的 `line` 池随机）；长按唤起 AI（走既有 AI 入口）；灯谜复用既有 `festival` 模块（`riddle_next_at` / `riddle_judge_at`，计分仍是宿主行为）。
  - 台词池缺失时回落内置默认台词（素材文档的 7 状态台词表直接入库为内置 content）。
  - 备选：台词写死宿主代码——**否决**：同 D3，用户无法扩充。

- **D5 渲染与交互（小浮层）**：灯宠是常驻小浮层（非模态、不抢焦点、可拖动或固定角落），渲染当前状态的素材 + 光晕动效。交互：① 点击 → 随机台词（气泡）；② 长按 → 唤起 AI（「点灯问智」）；③ 灯谜入口 → 复用 `festival` 面板出题；④ 动画可关闭（低配走静态灯宠）。
  - 动画沿用 effect 层纪律：低强度呼吸光（周期 2.5–4s，无频闪）、可关闭；动效频率上限为宿主常量（Rust 常量为单一真相源，文档不复制数值；`docs/design/system/spec.md` 明确不做动效规范，不引用其条款）。
  - 备选：灯宠做复杂面板 / 市场——**否决**：Non-Goals。

- **D6 配置字段（user 层）+ 成长值（state 层）**：`AppConfig` 新增：
  - `lampPetEnabled: Option<bool>`（缺省 `None` = 开，向后兼容）；
  - `lampPetMotionEnabled: Option<bool>`（缺省 `None` = 开）；
  - `lampPetSoundEnabled: Option<bool>`（缺省 `None` = 关，音效素材未交付）；
  - `lampPetSkinId: Option<String>`（缺省 `None` = 内置素盏）。
  - 四者 `skip_serializing_if = "Option::is_none"`，**必须同步登记 `nested_defaults()`**（否则 `patch_config` 误判未知键，#1611 同类）。`validate_config` 校验：三个开关为 bool；`lampPetSkinId` 非空白（未知 id 由灯宠素材选择回落内置 + 告警，不在此报错，与 `activeThemeId` 同构）。
  - **成长值**（阅读 / 写作 / AI / 浏览积累）是派生状态，落 `state/state.json`（`state_value` 新增字段），**不进 user 层**、**不归 patch 管**（与 `recentFiles` / `scrollPositions` 同构）。成长值上限与持久策略实现时定；写失败降级为不积累，不阻塞启动。
  - 备选：成长值进 user 层——**否决**：派生状态进 user 层违反 CF-1（派生状态只来自 state 层）。

- **D7 节日联动（只读命中，不写主题）**：灯宠读 `today_festival_hits`（既有 `festival` 模块）的命中结果，命中时切「节日」状态并选对应节日素材（状态→素材映射见 D3）。灯宠**不写** `activeThemeId`、**不调** `resolve_festival_theme_id`——主题切换是主题策略模型的事，灯宠状态是独立维度。节日失效（跨日 / 手动覆盖）时灯宠回到活动推导状态。
  - 备选：灯宠状态与主题切换绑定（节日时同时切主题）——**否决**：两者正交，用户可能想要节日主题但不要节日灯宠状态（或反之）。

- **D8 能力开关（复用既有机制）**：灯宠显示开关复用既有能力开关机制（`config.capabilities` + `src/lib/capabilities.ts`），新增 `CapabilityId = "lamp-pet"`；设置页「扩展」或「外观」分区展示。与 D6 的 `lampPetEnabled` 字段**二选一**——本 change 采用 **D6 字段**（灯宠有独立配置组，不只是开关），能力开关机制留给「灯宠动画 / 音效」之外的将来能力。
  - 备选：灯宠只走能力开关不加字段——**否决**：灯宠有皮肤 / 动画 / 音效多个配置项，能力开关只承载 bool。

- **D9 明确不做**：第五层；状态机塞 content / asset；任意 CSS / 脚本 / 外链执行；第三方依赖；网络执行面；改 token 层语义；改节日策略模型；灯宠市场 / 复杂 UI；音效素材库。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D2,D3,D4,D6,D7 | — | 7 状态机 / 素材 asset 消费 / 台词 content 消费 / 配置字段 / 节日联动写入 `openspec/specs/lamp-pet/spec.md`；配置字段写入 `openspec/specs/configuration/spec.md`；asset / content 灯宠消费端写入 `openspec/specs/extensions/spec.md`；动画频率上限为宿主常量（以 Rust 常量为单一真相源，不复制数值） |
| 存储 | `src-tauri/src/config.rs` | `lampPetEnabled` | 写 `user/settings.json` 顶层（并加 `lampPetMotionEnabled` / `lampPetSoundEnabled` / `lampPetSkinId`）；开关缺省 `None` = 开（向后兼容）；皮肤缺省 `None` = 内置素盏；成长值写 `state/state.json` 不进 user 层 |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | 三个开关为 bool；`lampPetSkinId` 非空白；四者登记 `nested_defaults()` 使补丁边界认键；未知皮肤 id 不在此报错（与 `activeThemeId` 同构） |
| 桥接 | `src-tauri/src/extensions.rs` | `lamp_pet_assets` | `ExtensionsSnapshot` 增灯宠素材 / 内容投影（asset 灯宠皮肤 + content 台词 / 典故 / 灯谜）；前端 `loadExtensionBundle` 接入；`lampPetSkinId` 未知时回落内置 + 告警 |
| 消费 | `src/components/LampPet.tsx` | `LampPet` | 设置页「灯宠」分区写 `lampPetEnabled` / `lampPetMotionEnabled` / `lampPetSoundEnabled` / `lampPetSkinId` 即生效；灯宠浮层读当前状态渲染；成长值由 `lamp` 模块积累写 state 层 |
| 回滚 | `src-tauri/src/config.rs` | `restore_snapshot` | 配置字段写前 `snapshot_user` 快照可一步恢复（`restore_snapshot`）；灯宠开关关闭即缺省回落（不显示）；asset / content 包可卸载；成长值写失败降级为不积累 |

> 六栏说明：本 change 触及配置字段（`lampPetEnabled` / `lampPetMotionEnabled` / `lampPetSoundEnabled` / `lampPetSkinId`）、设置页（`SettingsView.tsx`）、asset / content 消费端（`extensions.rs`），命中数据面信号（`src-tauri/src/config.rs`、`src-tauri/src/extensions.rs`、`src/components/SettingsView.tsx` 在 `DATA_SURFACE_PATHS` 内；`开关` / `可配置` / `主题色` 关键词命中）。**不新增数据面形状**（灯宠配置走 config 字段，成长值走 state 层）；消费落设置页灯宠分区与 `LampPet` 浮层；回滚沿用既有配置快照 + 包卸载。

## Risks / Trade-offs

- **D2 状态推导误判** → 状态机有明确优先级（交互 > 活动 > 节日 > 闲置）与回落（未知活动 → 专注阅读或休眠）；活动检测失败时不切状态，保持上一状态。
- **D3 / D4 素材 / 内容缺失** → 回落内置默认（素盏灵灯 + 内置台词 / 灯谜）；素材缺失不崩溃、不空白。
- **D6 新字段被补丁边界误判** → 同步登记 `nested_defaults()`；单测覆盖 `patch_config {"lampPetEnabled": false}` 等。
- **D6 成长值膨胀** → state 层 + 上限 + 写失败降级；不阻塞启动。
- **D5 动画性能 / 频闪** → 沿用 effect 层「频率上限 + 可关闭」；默认低强度呼吸光；低配走静态。
- **D7 节日联动与主题解耦** → 灯宠只读 `today_festival_hits`，不写 `activeThemeId`；两者独立演进。
- **回退**：灯宠开关关闭即缺省回落；配置字段写前快照可恢复；asset / content 包可卸载；成长值写失败降级。

## Open Questions

- 灯宠浮层的默认位置与可拖动性（固定角落 vs 可拖拽）实现时定；本设计只约束「小浮层、非模态、不抢焦点」。
- 成长值的上限与解锁皮肤的映射（阅读时长 → 皮肤解锁）实现时定；本设计只约束「成长值是派生状态、落 state 层」。
- 音效素材是否随本 change 交付（先落音效开关字段，素材后续随 asset 包扩展）；若交付，素材走 asset 层 `kind=audio`。
