## Context

键位现状是「显示一套、派发多套」：`src/lib/shortcuts.ts` 的 `SHORTCUTS`（62 条）只被总览浮层、设置页、菜单 tooltip 消费；真正按键在 `App.tsx` 约 30 条 if 分支、`GridView.tsx` 的 keydown switch、`VideoPlayer.tsx` 的 Artplayer `hotkey.add`、以及属性面板/搜索浮窗/标签建议的局部 `⌘1–9`。数据面底座（`SURFACES` + `load_surfaces` + 面级热应用 + 快照）已就绪，`menus` 已覆盖导出子菜单；缺口是把键位纳入同一底座，并给数据面消费端加反向棘轮。

约束：默认键位组合不变（navigation 规格已定）；`propertyBar.newDocVisible` 留在 `propertyBar` 配置键（P-2）；C-4 的「空字符串」与现状最小 frontmatter 冲突需在本 change 裁决。

## Goals / Non-Goals

**Goals:**

- `keybindings` 成为键位唯一真相源：显示与派发同源，62 条全部可重映射。
- 四类消费端（App / 网格 / 媒体 / 局部）统一走解析器；半生效整体回滚。
- 加载即校验：命令 id 存在、同作用域同上下文键冲突拒绝、三修饰键拒绝。
- 数据面消费端不得回潮常量：反棘轮门禁 + 基线只减不增。
- 导出子菜单「改文件立即生效」有 e2e 证明；新建默认进 `new-doc` 面，C-4 同步。

**Non-Goals:**

- 不新增键位条目、不改默认键位组合、不做设置页改键录制 UI。
- 不迁 `propertyBar.newDocVisible`；不做 M6/M7/Q5；不动 #897。
- 不改网格几何、播放器交互语义、局部菜单结构。

## Decisions

### D1 键位面是唯一真相源（显示 + 派发）

`keybindings.default.json` 同时承载显示元数据（family/label/core/decision）与绑定（keys/command/when）。`src/lib/shortcuts.ts` 从面派生 `SHORTCUTS`（expand 期间保留代码默认作回落，contract 期删除），总览/设置/tooltip 不改消费方式。
替代：只迁 keys+command，显示留代码——否决，双真相会再次漂移。

### D2 面项形状与键位串语法

项：`{id, keys:{global, local?}, command, when?, context?, kind?, family, label, core?, decision?, implemented?, remappable}`；`local` 键必带 `context`，`kind` 取 `chord`（默认）或 `hold`（如「按住 ⌘」）。
键位串：修饰键固定顺序 `⌘ ⌥ ⇧`（`⌃` 兼容非 mac），后接键 token：字母 / 数字 / 命名键（Enter、Esc、Tab、Space、方向、PageUp/PageDown、Home/End、`/`、`\`、`,`、`.`、`[`、`]`）/ 区间（`1–9`）/ 备选（`Home/End`、`N / P`）。解析为 chord 集合；显示串与匹配器由同一解析结果生成。

### D3 校验分层

Rust（`surfaces.rs`）校验项形状、`command` ∈ 命令目录、同 `(scope, context)` 的 chord 重复、三修饰键；非法项过滤并聚合告警（沿用 DS-1/DS-4）。前端加载后再做一次同规则校验用于提示，避免只靠后端文本。
替代：只在前端校验——否决，AI 写盘与纯前端路径会绕过。

### D4 原子替换与回读回滚

解析器构建完整 `byChord` 与 `byId`，全量校验通过才 swap；swap 后回读映射并与预期逐项比对，失败恢复旧映射并抛错。任何一条坏键位不得留下「一半新一半旧」。
替代：逐条注册——否决，半生效正是本 change 要消灭的失败模式。

### D5 四类消费端接线

- App 层：把 if 分支收敛为「守卫（scene/输入法/浮层）→ 按 id 派发的处理器表」，键位从面取。
- 网格：`j/k/h/l`、Home/End、PageUp/PageDown、Enter、⌘1–9 系列从面取键，几何算法不动。
- 媒体：Artplayer `hotkey:false`，由面解析出的 `event.code` 逐条 `hotkey.add`；内置默认热键不再生效。
- 局部上下文：`activateLocalContext` 保留，`⌘1–9` 从面按 local id 取键。

### D6 反棘轮规则

`check-surface-constants.mjs` 按显式文件名单扫「数组/对象字面量含 id+label（+icon）」；命中即失败，存量进 `surface-constants-baseline.json`（file+symbol+原因），基线只减不增；`verify.sh` 增 3f 段。扫描名单按真实存量制定（`block-convert.ts`、`block-menu.ts`、`shortcuts.ts`、`aiViewSpec.ts`），不照抄计划里已清空的文件。
替代：全仓 AST 扫描——否决，误报会逼出豁免通道，门禁失效。

### D7 导出菜单沿用 `menus`

不新建 `export-menu` 面：DS-5 已把导出子菜单归 `menus`，`menu_action_allowed` 已按命令目录校验，面级热应用已通。本 change 只补「改用户覆盖 → 顺序/文案立即变」与「未知 action 被过滤告警」的 e2e。
替代：新建独立面——否决，双真相且需改 DS-5。

### D8 新建默认面与 C-4 修订

`new-doc` 面项：`{filenamePattern, templateId, initialContent}`。默认 `initialContent` 为最小 frontmatter（`title/created/updated`），`templateId` 为空；模板内容仅在显式配置时写入。C-4 由「空字符串」MODIFIED 为「最小 frontmatter，不写正文问候语；可由面配置模板」。
`propertyBar.newDocVisible` 不迁面（P-2 全局配置键），另开票。

### D9 命令目录补全

键位 `command` 必须可执行。App/网格/媒体/局部所需 id 分到各自切片登记（如 `open-file`、`save-file`、`new-tab`、`grid-move-down`、`media-toggle-mute`、`doc-menu-pick`），避免一条「只加 id 不接线」的横向票。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D2/D3/D8 | — | DS-12/DS-13/DS-14、navigation 快捷键家族、C-4 三处 delta 先于实现；键位默认值与现行 62 条一致 |
| 存储 | src-tauri/src/resources/keybindings.default.json | global-quick-open | 62 条默认键位；id 与 `SHORTCUTS` 一致；`new-doc.default.json` 同批登记 |
| 校验 | src-tauri/src/surfaces.rs | Keybinding | 未登记 command / 同上下文重复 chord / 三修饰键被过滤并聚合告警 |
| 桥接 | src/lib/dataSurfaces/loader.ts | KeybindingSpec | 前端面清单与 `SURFACES` 对账；`surfaces-changed` 触发重载 |
| 消费 | src/lib/keybindings/resolver.ts | resolveShortcut | 四类派发统一读面；无第二套键位常量 |
| 回滚 | snapshots/ | restore_surface_snapshot | 写前快照；半生效整表恢复上一份可用绑定 |

## Risks / Trade-offs

- [宽改：键位派发横跨四端] → expand–contract：先加面与解析器（行为不变），再逐端迁移，每端独立 PR + e2e；contract 期才删代码常量。
- [优先级回归：App / 局部 / 编辑器 keymap 谁先吃键] → 保留现有守卫顺序（quickOpen/scene/editable target/local context），解析器只替换「键位从哪来」，不改裁决顺序。
- [媒体内置热键被关掉后漏键] → `hotkey:false` 后按面注册全部 12 条媒体键，e2e 逐条按一次；缺失即红。
- [反棘轮误报] → 显式名单 + 精确「id+label」规则；基线逐条可读；只减不增。
- [C-4 修订被视为行为放宽] → 默认仍不写正文；只把已存在的 frontmatter 行为写进规格，模板必须显式配置。
- [冲突语义跨上下文] → 冲突判定键为 `(scope, context)`；局部 ⌘1–9 与卡片 ⌘1–9 允许并存。

## Migration Plan

1. **Expand**：登记 `keybindings` 面 + 解析器 + `SHORTCUTS` 读面（保留代码回落）；显示与默认键位零变化。
2. **Migrate**：App → 网格 → 媒体 → 局部，四票分别切；每票 e2e 绿、旧键位默认仍可用。
3. **Contract**：删除 `SHORTCUTS` 代码常量与各消费端硬编码键；启用反棘轮门禁；补导出与新建默认两票。
4. **Rollback**：面写前快照 + `restore_surface_snapshot`；单票 PR 可独立 revert；默认键位不变，回滚无用户迁移。

## Open Questions

- 无。`propertyBar.newDocVisible` 已明确暂缓另开票；键位默认组合不变。
