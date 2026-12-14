# 任务 — lamp-pet

> 1 任务 = 1 票；票标题前缀 `[change=lamp-pet/N]`。
> 5 个顶层任务按垂直切片与依赖顺序：1 状态机 + 配置字段（地基）→ 2 素材 / 内容消费端（依赖 1）→ 3 渲染与交互（依赖 1、2）→ 4 设置页 + 成长值（依赖 1）→ 5 节日联动（依赖 1、2）。
> 票级「数据面」= 该票各子项声明的并集；全 change 五票并集覆盖 design.md「## 数据面」六栏（规格 / 存储 / 校验 / 桥接 / 消费 / 回滚）。
> 触及配置字段、设置页、asset / content 消费端，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。
>
> 票清单（标题 + 依赖 + 数据面）：
> 1. `[change=lamp-pet/1] 状态机 + 配置字段与成长值（地基）` — 依赖：无 — 数据面：规格,存储,校验
> 2. `[change=lamp-pet/2] 素材 / 内容消费端（asset / content 灯宠投影）` — 依赖：1 — 数据面：规格,桥接
> 3. `[change=lamp-pet/3] 灯宠渲染与交互（浮层 + 点击台词 + 长按 AI + 灯谜）` — 依赖：1、2 — 数据面：消费
> 4. `[change=lamp-pet/4] 设置页灯宠分区 + 成长值积累` — 依赖：1 — 数据面：存储,消费,回滚
> 5. `[change=lamp-pet/5] 节日联动（读 festival 命中切节日状态）` — 依赖：1、2 — 数据面：桥接,消费

## 1. 状态机 + 配置字段与成长值（地基）
- [x] 1 状态机 + 配置字段与成长值（地基）
  - **Blocked by**: 无（地基）

  - 1.1 状态机（7 状态 + 推导优先级 + 触发）：新增 `src-tauri/src/lamp.rs`，定义 `LampState` 枚举（`reading` / `ai` / `writing` / `media` / `web` / `festival` / `idle`）与 `resolve_lamp_state`——按优先级（交互 > 活动推导 > 节日命中 > 闲置）裁决当前状态；活动推导读当前活动类型（打开文档 / AI / 播放媒体 / 网页加载 / 新建笔记）；活动检测失败保持上一状态。纯函数内核可测。
  - 模块：`src-tauri/src/lamp.rs`（新增）、`src-tauri/src/lib.rs`（`mod lamp`）
  - AC：给定活动类型 `reading` 推导为 `reading`；给定 `ai` 推导为 `ai`；给定 `None`（检测失败）保持上一状态；给定节日命中推导为 `festival`；给定闲置超时推导为 `idle`；7 状态闭集无其他值。
  - **数据面**: 规格

  - 1.2 配置字段 + 成长值：`config.rs` 新增 `lampPetEnabled` / `lampPetMotionEnabled` / `lampPetSoundEnabled` / `lampPetSkinId`（`skip_serializing_if` + `nested_defaults` 登记 + `validate_config` 校验）；`state_value` 新增灯宠成长值字段（派生状态，不进 user 层、不归 patch 管）；新增 `lamp` 模块的成长值积累函数（写 state 层，失败降级）。
  - 模块：`src-tauri/src/config.rs`、`src-tauri/src/lamp.rs`
  - AC：`patch_config {"lampPetEnabled": false}` 与 `{"lampPetSkinId": "<id>"}` 写入成功且重启保持；`validate_config` 对未知 `lampPetSkinId` 通过（不报错）；`user/settings.json` 不含成长值；成长值写失败不阻塞启动。
  - **数据面**: 存储,校验

## 2. 素材 / 内容消费端（asset / content 灯宠投影）
- [x] 2 素材 / 内容消费端（asset / content 灯宠投影）
  - **Blocked by**: 1（状态机提供状态→素材 / 台词映射的宿主行为）

  - 2.1 灯宠素材投影：`extensions.rs` 的 `ExtensionsSnapshot` 增灯宠素材投影（asset 包中标记为灯宠用途的素材项）；`lamp.rs` 按状态选素材 id（状态→素材映射），缺失回落内置默认 + 告警。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/lamp.rs`
  - AC：安装含灯宠皮肤素材的 `kind=asset` 包后，灯宠在对应状态渲染该素材；素材 id 不存在时回落内置默认并聚合告警；asset 层门（本地 / 限尺寸 / 无外链 / 无脚本）逐条不变。
  - **数据面**: 规格,桥接

  - 2.2 灯宠台词 / 灯谜投影：`ExtensionsSnapshot` 增灯宠 content 投影（`line` / `allusion` / `poem` / `riddle`）；`lamp.rs` 按状态取台词池，点击随机一句；灯谜复用既有 `festival` 模块（`riddle_next_at` / `riddle_judge_at`）；台词池缺失回落内置默认 + 告警。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/lamp.rs`、`src-tauri/src/festival.rs`（复用）
  - AC：安装含 `line` content 的包后，点击灯宠从当前状态台词池随机展示一句；灯谜出题判分复用 `festival`；台词池缺失回落内置默认并聚合告警；content 净化展示逐条不变。
  - **数据面**: 桥接

## 3. 灯宠渲染与交互（浮层 + 点击台词 + 长按 AI + 灯谜）
- [x] 3 灯宠渲染与交互（浮层 + 点击台词 + 长按 AI + 灯谜）
  - **Blocked by**: 1, 2（状态机 + 素材 / 内容消费端）

  - 3.1 灯宠浮层渲染：新增 `src/components/LampPet.tsx`，读当前状态渲染对应素材 + 光晕；小浮层（非模态、不抢焦点）；动画沿用 effect 层纪律（低强度呼吸光、可关闭，频率上限为宿主常量）。
  - 模块：`src/components/LampPet.tsx`（新增）、`src/stores/`（灯宠状态）
  - AC：灯宠开关开启时界面出现灯宠浮层，渲染当前状态素材，不遮挡文档主体、不抢焦点；动画关闭时静态显示（素材仍可见）；动画频率不超宿主上限。
  - **数据面**: 消费

  - 3.2 交互（点击台词 + 长按 AI + 灯谜入口）：点击灯宠随机台词（气泡）；长按唤起既有 AI 入口（「点灯问智」）；灯谜入口复用 `festival` 面板出题；交互触发走既有事件通道。
  - 模块：`src/components/LampPet.tsx`、`src/lib/extensions/bundle.ts`（素材 / 内容接入）
  - AC：点击灯宠展示随机台词；长按唤起 AI 入口；灯谜入口出题并可判分；素材 / 内容接入后浮层渲染对应状态素材与台词。
  - **数据面**: 消费

## 4. 设置页灯宠分区 + 成长值积累
- [x] 4 设置页灯宠分区 + 成长值积累
  - **Blocked by**: 1（配置字段）

  - 4.1 设置页灯宠分区：`SettingsView.tsx` 新增「灯宠」分区（开关 / 动画 / 音效 / 皮肤选择），写 `lampPetEnabled` / `lampPetMotionEnabled` / `lampPetSoundEnabled` / `lampPetSkinId` 即生效；`useConfig.ts` 桥接四字段。
  - 模块：`src/components/SettingsView.tsx`、`src/hooks/useConfig.ts`、`src/types/index.ts`
  - AC：设置页出现灯宠分区；开关 / 选择写入后灯宠行为即变化（关闭不显示 / 动画关静态 / 皮肤切换）；写前快照可由 `restore_snapshot` 恢复四字段。
  - **数据面**: 存储,消费,回滚

  - 4.2 成长值积累：`lamp.rs` 在读 / 写 / AI / 浏览活动时积累成长值（写 state 层，上限与持久策略实现时定）；写失败降级为不积累。
  - 模块：`src-tauri/src/lamp.rs`、`src-tauri/src/config.rs`
  - AC：阅读 / 写作 / AI / 浏览活动后成长值增加；写失败不阻塞启动；成长值不进 user 层。
  - **数据面**: 存储

## 5. 节日联动（读 festival 命中切节日状态）
- [x] 5 节日联动（读 festival 命中切节日状态）
  - **Blocked by**: 1, 2（状态机 + 素材消费端）

  - 5.1 节日命中切节日状态：`lamp.rs` 读 `today_festival_hits`（既有 `festival` 模块）命中结果，命中时切 `festival` 状态并选对应节日素材；不写 `activeThemeId`、不调 `resolve_festival_theme_id`；节日失效回到活动推导状态。
  - 模块：`src-tauri/src/lamp.rs`、`src-tauri/src/festival.rs`（复用）
  - AC：节日命中时灯宠切节日状态并选节日素材；`activeThemeId` 不被灯宠改变；节日失效回到活动推导状态。
  - **数据面**: 桥接,消费
