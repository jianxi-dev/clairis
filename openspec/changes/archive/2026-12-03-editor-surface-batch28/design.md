# 设计 — editor-surface-batch28

来源：spec issue #2046（2026-12-03 用户确认：折叠态不持久，其余全按 ★ 默认）+ 现状一手观察（`OutlineMenu.tsx` / `outlineResize.ts` / `SearchReplacePanel.tsx` / `searchFloatResize.ts` / `src-tauri/src/config.rs` / `src/hooks/useConfig.ts`）。

## Context

三条需求都是「已批准规格的增量修订 + 新增配置字段」，落在编辑表面两块。程序化定位确认：

- **大纲尺寸（#2）**：`OutlineMenu` 的 `size` state（`{w, h}`）关闭即丢（`useEffect` cleanup `setSize({w:null,h:null})`，`OutlineMenu.tsx:218-224`）；宽度回落 `OUTLINE_DEFAULT_W=240`（`outlineResize.ts:26`），高度上限 `OUTLINE_MAX_H=420`（`OutlineMenu.tsx:40`）——两者都是模块常量，无配置落点。拖拽写入 inline `width` / `height` + `maxHeight`（`OutlineMenu.tsx:675-694`）。
- **大纲折叠（#1）**：`shownHeadings` 全量渲染（`OutlineMenu.tsx:718`），无折叠态；层级徽标 `.biaoyue-outline-level` 是纯文本 `H{n}`（`OutlineMenu.tsx:752-755`）。跟随当前标题的 `currentIndex` 由 `shownHeadings` 计算（`OutlineMenu.tsx:316-334`）。
- **搜索宽度（#3）**：浮窗宽度默认走 CSS `.search-float { width: min(300px, calc(100% - 48px)) }`（`search-float.css:23`）；拖拽写入 `placement.width`（session 级，`SearchReplacePanel.tsx:937/970`），重开 `placement` 为 null 回默认。
- **配置持久化机制**：`AppConfig`（`src-tauri/src/config.rs`，camelCase serde）→ `save_config_at` 拆 user / state 两层（`settings_value` / `state_value`），写前 `validate_config` + `snapshot_user`（快照 10 份，`SNAPSHOT_LIMIT=10`）；读取 `load_config_at` = 代码默认 ← `defaults/` ← `user/settings.json`（`merge_json` 深合并）← state 层。前端 `saveAppConfig()`（`useConfig.ts:393`）显式列字段写 `save_config`；`applyRustConfig`（`useConfig.ts:655`）显式映射回 store。`patch_config`（AI 通路）走 `apply_patch_at` → `validate_patch_keys`（键集从 `AppConfig::default()` 派生 + `nested_defaults()` 显式登记）→ 校验 → 快照 → 原子写。

设计第一原则：**复用既有配置链路，只补三个标量字段 + 一处列表层折叠态**；不新建数据面（三个字段是标量，走 `AppConfig` 既有 user 层，不进八面注册表）。

## Goals / Non-Goals

**Goals:** 大纲层级折叠（hover 徽标变 ▼、点击折叠子级、不持久）；大纲宽 / 高度上限持久化（`outlineW` / `outlineMaxH`）；搜索浮窗宽度持久化（`searchFloatW`）；三个字段走既有 `save_config` / `patch_config` 通路，缺省回落默认。

**Non-Goals:** 折叠态持久化；搜索浮窗高度持久化；改文档正文；改搜索扫描 / 替换 / 浮窗形态语义；新增数据面。

## Decisions

### D1 大纲层级折叠（#1）

- **交互**：hover 标题层级徽标（`.biaoyue-outline-level`，H1/H2/H3…）→ 徽标内容切换为折叠箭头 ▼（复用既有 `chevronDown` / `collapse` 图标概念，不新增图标键）；点击该徽标（或行）折叠 / 展开该标题的**子级**（层级更深且在其后的连续标题，按 `level` 判定，遇同级或更高级即止）。
- **仅列表层**：折叠态是组件内 `Set<headingKey>`（会话内），渲染时过滤 `shownHeadings`；**不改文档**、不改 `headings` 数据、不持久（重开全展开）。
- **有子级才显示箭头**：无更深层子级的标题不显示箭头（无可折叠内容）。
- **与拖拽重排 / 跟随当前标题的兼容（取舍）**：折叠隐藏的子级**不参与** `currentIndex` 计算与列表跟随滚动定位——即当前标题落在被折叠隐藏的子级时，列表跟随高亮定位到**最近的可见祖先**（该祖先即视口顶第一个可见标题）。理由：隐藏项无 DOM 可滚动，强行定位会跳到不可见位置；跟随语义以「可见项」为准，不改变文档。拖拽重排（`dragOrder`）在折叠态下只对可见项重排，隐藏项保持原位。
- **视觉锚点**：`design-system:§2`（图标系统，复用既有折叠箭头概念）；`design-system:§3`（间距）。

### D2 大纲尺寸持久化（#2）

- **字段**：`outlineW`（number，默认 240，范围 160–600）、`outlineMaxH`（number，默认 420，范围 120–1200）落 `AppConfig`（camelCase）。默认值取现状常量（`OUTLINE_DEFAULT_W=240` / `OUTLINE_MAX_H=420`），范围下沿取 `OUTLINE_MIN`（160×120），上沿给足拖拽空间。
- **语义**：保存的宽度直接生效（`size.w` 初值 = 配置值）；保存的高度是**上限**——面板高度 = `min(内容高, outlineMaxH, 窗格可用高)`，内容不足时自动收缩（`height: auto` + `max-height`）。窗格变矮仍取较小者，不溢出（沿用既有 `paneRect` + `OUTLINE_PANE_MARGIN` 钳制）。
- **写入时机**：拖拽结束（`resizeOutlineRect` 落定）后写配置，走既有 `saveAppConfig()` 防抖通路（`scheduleSave`）；不在拖拽中途逐帧写盘。
- **迁移 / 兼容**：缺省（老配置无此键）→ `AppConfig` 默认值 240 / 420，行为与现状一致；`patch_config` 越界值由 `validate_config` 拒绝（零写盘）。
- **视觉锚点**：`design-system:§3`（尺寸 token）。

### D3 搜索浮窗宽度持久化（#3）

- **字段**：`searchFloatW`（number，默认 300，范围 280–900）落 `AppConfig`。默认值取现状 CSS `min(300px, …)` 的 300，下沿取 `SEARCH_FLOAT_MIN.w=280`。
- **语义**：每次打开浮窗用保存宽度（`placement` 为 null 时宽度取 `searchFloatW`，仍受 `min(searchFloatW, 可用宽)` 钳制）；高度语义不变（#1992 内容驱动 + `sessionHeight` 会话内优先）；浮窗重开清关键词（#1994）不动。
- **写入时机**：拖拽结束落定后写配置（同 D2 通路）。
- **迁移 / 兼容**：缺省 → 300，行为与现状一致；越界拒绝。
- **视觉锚点**：`design-system:§3`（尺寸 token）。

### D4 数据面

见下节六栏表。三个新字段走既有 `AppConfig` user 层 + `save_config` / `patch_config` 通路，不新增数据面。

## 数据面

> 本批命中信号：可配置 / 配置项（新增 `outlineW` / `outlineMaxH` / `searchFloatW` 三个配置字段）。按 `docs/agents/data-surface.md` 六栏表登记。三字段均为标量，落 `AppConfig` user 层（`user/settings.json`），不经八面注册表。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | `design-system:§3`; `D-1` | 大纲侧栏 | 尺寸语义改「持久化保存（宽 + 高度上限）」；新增层级折叠条款（hover 徽标变 ▼、点击折叠子级、不持久、仅列表层） |
| 存储 | `src-tauri/src/config.rs` | `outlineW` / `outlineMaxH` / `searchFloatW` | `AppConfig` 新增三字段（camelCase），默认 240 / 420 / 300；写盘走 `save_config_at` 的 `settings_value`（user 层） |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | `outlineW` ∈ [160,600]、`outlineMaxH` ∈ [120,1200]、`searchFloatW` ∈ [280,900]；越界拒绝且零写盘 |
| 桥接 | `src/hooks/useConfig.ts` | `applyRustConfig` | `RustAppConfig` 加三字段；`applyRustConfig` 映射进 `editorStore.config`；`saveAppConfig` 回写三字段 |
| 消费 | `src/components/Content/OutlineMenu.tsx` | `size` | 宽度初值取 `outlineW`；高度上限取 `outlineMaxH`（`min(内容高, 上限, 窗格可用高)`）；折叠态过滤 `shownHeadings` |
| 消费 | `src/components/Content/SearchReplacePanel.tsx` | `placement` | `placement` 为 null 时宽度取 `searchFloatW`（仍受可用宽钳制）；高度语义不变 |
| 回滚 | `snapshots/` | `restore_config_snapshot` | 写前快照 10 份（`SNAPSHOT_LIMIT`），`restore_config_snapshot` 一步恢复 user 层；缺省回落默认 240 / 420 / 300 |

## Risks / Trade-offs

- [D1 折叠与跟随定位] → 当前标题落在隐藏子级时跟随定位到最近可见祖先；需在 e2e 明确该取舍（不强行滚到不可见项）。
- [D1 折叠态与拖拽重排] → 折叠态下 `dragOrder` 只对可见项重排；隐藏项保持原位，展开后顺序不变。
- [D2/D3 写入时机] → 拖拽落定才写盘，避免逐帧写；沿用既有 `scheduleSave` 防抖与 echo 守卫（#1494 / #1748）。
- [D2 高度上限语义] → 保存高度是上限而非固定高，内容不足自动收缩；窗格变矮仍取较小者，真机确认矮窗格不溢出。
- [D2/D3 范围下沿] → 与既有 `OUTLINE_MIN`（160×120）/ `SEARCH_FLOAT_MIN`（280×240）对齐，避免配置值绕过钳制。

## Open Questions

- D1 折叠箭头的图标来源：复用既有 `chevronDown` 还是 `collapse` 概念键？倾向 `chevronDown`（语义即「展开 / 折叠方向」），实现时按 `src/ui/icons.ts` 既有键确认，不新增图标。
- D2 拖拽落定写盘是走 `scheduleSave`（防抖 500ms）还是立即 `saveAppConfig()`？倾向 `scheduleSave`（与设置面板连续控件一致，避免拖拽末段多次写盘）。
