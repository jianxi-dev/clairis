# 设计 — doc-property-feedback-1208

## Context

- 规格真相源：spec issue #2286（含首评七列对账表 + 用户确认行）；对账镜像见 `docs/requirements/doc-property-feedback-1208/input-alignment.md`。
- 代码基线：`origin/main`（含 PR #2281 的平铺选择区与「拖入此处添加字段」落点行）。本地 checkout 落后且有无关未提交改动，实现分支从 `origin/main` 建。
- 现状要点（已核对代码）：
  - `DocPropertyBar.tsx` 4656 行；B 行网格 `16px auto max(--dpb-label-width, --dpb-label-col) minmax(0,1fr) 18px`。
  - 日期面板：`.dpb-dt-cal-col` 固定 `width: var(--dpb-cal-width, 300px)`；`.dpb-dt-wheel` 高 `cell*7`，上下各垫 `cell*3`；footer 按钮顺序为「今天 | 清除」；`.dpb-dt-hint` 默认 `opacity: 0`，由 `.dpb-dt-hint-trigger` 的 hover/focus 置 `data-active=true`。
  - `frontmatterHide.ts`：`frontmatterTouchesSelection` 命中即返回 `null`（不隐藏），`ContentArea` 在编辑态传 `{ hide: true, embedPanel: !propPanelHidden }`。
  - `propFieldTypes.ts`：`PROP_FIELD_TYPES` 14 项（含 `checkbox`）；Rust `config.rs` 两处 `check_enum` 白名单含 `checkbox`，由 `src/__tests__/lib/propFieldTypes.test.ts` 读文件对账。
  - `docFieldTypes.ts`：`readDocFieldTypes` 以 `FIELD_TYPES`（注册表 + `unknown`）过滤 localStorage 覆盖。
  - 托管日期：`get_file_info` 的 `created` 在 Rust 侧 `unwrap_or(modified)`；`fileInfo.ts` 再 `?? modified`；`managedDatesOnSave` 用 `createdSec` 写 created。
  - 标题：`newDocFrontmatter` 总是写 `title: ""`；`setTabTitle` 空值 → `"未命名"`；`renameTab` 已做「有标题字段则写回」；`handleCommitField` 仅在提交 title 值时同步页签名。
  - 单选：`SelectEditor` 值胶囊 `onClick={editable ? openMenu : undefined}`，无输入通道；`OptionMenu` 底部有新增行。
  - 文件：`FilesEditor` 渲染 `.dpb-file-add`「添加文件」按钮，`pick()` 调 Tauri `open`。
  - 类型提示：`.dpb-b-type` 外层 `span` 带 `title={TYPE_LABEL[field.type]}`，内层 `button.dpb-type` 带 `title={...（点击选择类型）}`，全局 `TooltipLayer` 事件委托接管所有 `[title]`。
  - 胶囊：`.dpb-chip-x, .dpb-tag-x` 固定 `width: 14px` + `opacity: 0`（占位不变）；`.dpb-opt-chip / .dpb-select-value` `font-size: 11px; padding: 2px 4px 2px 9px`；`.dpb-picker-item` `border-radius: var(--radius-full)`。
  - 输入宽度：`.dpb-input` `flex: 1 1 140px; max-width: 340px`；仅 `text` / `unknown` 覆盖为 `width: 100%`；`.dpb-link-input, .dpb-ms-input { flex: 0 1 130px }`。
  - 预览态多选走 `ValueView` 纯文本；标签/单选有彩色胶囊。
  - `dropSlot` 在 `paletteOpen && editable` 时渲染，`data-testid="dpb-drop-slot"`。

## Goals / Non-Goals

**Goals:**

- B 成为唯一形态，A 入口消失但存储与渲染代码保留。
- 面板更紧凑、提示更一致、字段录入「点一下就能写」。
- 所有回退/同步值都能解释来源（文件元信息 or 用户值）。
- 每条改动有可复跑的用户可见验收（计算样式 / 真实指针事件 / frontmatter 文本）。

**Non-Goals:**

- 不恢复 A 模式、不引入 git 日期、不回归复选框类型、不做附件复制/缩略图。
- 不重设计面板、不改主题色、不新增字段类型。

## Decisions

### D1 单态 B：入口移除而非代码删除

- `SettingsView.tsx` 移除 `settings-doc-property` 下的「显示样式」子块（保留「预览态默认 / 编辑态默认 / 新建默认」）；`DocPropertyBar.tsx` 移除 `variantToggle` 的定义与渲染。
- `docPropertyPanel.ts` 的 `preference` / `fallback` / `narrow` / `variant` 字段与 `applyLoadedPreference` / `setNarrow` 全部保留；生效形态固定为 B：`applyLoadedPreference` 与 `setNarrow` 的 `variant` 计算式改为常量 `"B"`（不再读 `preference` / `fallback` / `narrow`）。
- `useConfig.ts` 的 `applyPropertyBarConfig`（设置改 displayStyle 立即换形态）随设置块一起停用：不再调用 `setVariant`；`displayStyle` 仍随配置持久化（旧值不迁移）。
- A 渲染分支（`variant === "A"` 的整段 JSX）保留，仅不可达；`dpb-a*` CSS 保留。
- 理由：用户要求「暂不启用，后续根据需要再定」——删代码会让恢复变成重写；隐藏入口 + 固定 B 是零迁移成本的做法。

### D2 类型注册表移除 checkbox + 旧覆盖归一（legacy 保留）

- UI 注册表 `PROP_FIELD_TYPES` 删除 `checkbox` 行，剩 12 类 + `array` = 13 项；`PROP_FIELD_TYPE_IDS` 随之。
- `FrontmatterType` 保留 `"checkbox"`；Rust `config.rs` 两处 `check_enum` 白名单**保留 `"checkbox"` 为 legacy 兼容值**：旧 `propTemplates.fields.type` / `propAliasMap` 配置仍须能加载，移除会让既有配置在加载时校验失败。
- `propFieldTypes.ts` 增加归一函数：`normalizePropFieldType(value): FrontmatterType`，把 `"checkbox"` 映射为 `"boolean"`；`docFieldTypes.readDocFieldTypes` 与 `propTemplates.normalizeField` 均改用该函数，使旧 `checkbox` 模板 / 别名配置显示为开关，无校验错误，且不写回 YAML。
- `formatFrontmatterValue` / `validateFieldValue` 的 `checkbox` 分支保留（旧值仍可能是布尔），但 UI 注册表不再暴露 `checkbox` 类型。
- `propFieldTypes.test.ts`：注册表断言仍为 13 项；Rust 白名单精确集断言改为「注册表 + `unknown` + legacy `"checkbox"`」（模板）与「注册表 + legacy `"checkbox"`」（别名）。
- 理由：用户「与多选重复」；UI 移除与存储兼容分离——保留 legacy 值避免旧配置崩溃，且未来恢复成本为零。

### D3 单选双通道 + 菜单修复

- `SelectEditor` 值区改为：空值或任意点击 → 聚焦一个文本输入（复用 `.dpb-input`，`data-testid="dpb-select-input"`），Enter / 失焦提交字符串；右侧保留 ▾ 按钮打开 `OptionMenu`。
- 菜单打不开的根因（G1 先复现）：值胶囊 `onClick={openMenu}` 与 `ChipValueArea` / 行内点击捕获（`onPanelClickCapture`）或 `ValueView` 的 `onStartEdit` 链路的优先级冲突；改为 ▾ 按钮独立 `onClick` 且 `stopPropagation`，值区点击只聚焦输入。
- 键入值不做选项聚合限制，直接写回字符串；选项菜单底部新增行保持。
- 规格 P-3「SHALL NOT 回落自由文本框」改为「选项菜单 + 可直接键入」双通道。

### D4 日期面板 v3

- 删除 `.dpb-dt-hint` 元素、`hintActive` 状态与 `data-active` 逻辑；CSS 删除 `.dpb-dt-hint*` 三条规则。
- `.dpb-dt-cal-col` 去掉固定 `width: var(--dpb-cal-width, 300px)`，改 `width: max-content`（内容宽 = 7 列 cell + 6×2px 间隙）。
- footer 按钮顺序改为「清除 | 今天」；`.dpb-dt-foot` 改为两列对齐：左按钮组与月历首列左缘对齐、右按钮与末列右缘对齐（用 `width: calc(cell*7 + gap*1.5)` 的容器 + `justify-content: space-between`，按钮组宽度 = 月历宽）。
- `.dpb-dt-main` 的 `gap` 由 `var(--dpb-cal-gap)`（8px）改为 `calc(var(--dpb-cal-gap) / 2)`（4px）。
- `.dpb-dt-wheel` 高度由 `cell*7` 增至与 footer 按钮底齐：高度 = 月历头 + 网格 + footer 按钮高的总和（用 `height: calc(cell*7 + <head> + <foot>)` 或在 `dpb-dt-main` 上 `align-items: stretch` 让滚轮列与日历列同高）。
- 滚轮循环：`TimeWheel` 的 `::before/::after` 垫高保留；在 0 与 max 处做端点回绕——列表首尾各补 3 个克隆项（`max-2..max` 补到顶部、`0..2` 补到底部），`commitNearest` 把回绕后的索引映射回真实值；滚动过程中不出现空白带。
- 键盘 Tab / Enter / Esc 不变。

### D5 双击稳定

- 在 `.dpb-panel` 宿主（`onClickCapture` 同级）加 `onDoubleClickCapture`：若目标不在 `input / textarea / select / [contenteditable]` 内，`preventDefault()` + `stopPropagation()`，阻止 CM6 收到 dblclick 与随后的选区扩展。
- 多选 chip 的 `onPointerDown={reorder(i)}` 已把指针交给 window 监听；`dblclick` 捕获守卫同时覆盖 `.dpb-opt-chip` / `.dpb-tag` / `.dpb-select-value`。
- `frontmatterHide` 的「选区命中块 → 显示源码」保留，但面板内双击不再产生落入块内的选区，故装饰不撤。
- 规格 P-1 增补场景：面板内双击值区 / 多选 chip 后仍停留面板、源码不可见。

### D6 胶囊滑出 + 高度档

- `.dpb-chip-x, .dpb-tag-x`：`width: 0; overflow: hidden; opacity: 0; padding: 0;`，父级 `:hover / :focus-within` 时 `width: 14px; opacity: 1;`（过渡 `width 0.12s, opacity 0.12s`）。默认胶囊宽度 = 文字宽 + 既有 padding，不再预留关闭按钮宽度。
- `.dpb-opt-chip, .dpb-select-value`：`font-size: 11px` 保留，`padding` 收为 `1px 6px 1px 8px`，`border-radius` 由 `--radius-full` 改为 `--radius-8`（与 picker 统一）。
- `.dpb-tag`：`padding` 收为 `1px 8px`，圆角 `--radius-8`。
- `.dpb-picker-item`：`border-radius: var(--radius-8)`，`padding` 收一档，高度对齐 `--dpb-chip-height`。
- 台账追加：picker/胶囊圆角 `--radius-8`、胶囊高度档（`--dpb-chip-height`）。

### D7 预览态多选只读胶囊

- 新增 `ReadonlyMultiselectValue`：把 `toListValue(field.value)` 渲染为 `.dpb-opt-chip.dpb-hash-color`（无 ×、无 `onPointerDown`、无 `role=button`），空值仍空白。
- `ValueView` 的 `multiselect` 分支改用它；编辑态 `MultiselectEditor` 不变。

### D8 dropSlot 移除 + 末尾落点

- 删除 `dropSlot` JSX 与 `dpb-drop-slot*` CSS；保留 `useChipReorder` 的落点计算与 `insertField(type, over)`。
- 末尾落点：字段区末尾（最后一行下方）保留一个不可见的落点热区（复用行排序的 `over === fields.length` 分支），e2e 断言「拖到末尾仍新增字段」。

### D9 footer 垂直居中

- `.dpb-dates` 保持 `margin-left: auto`（右对齐）；`.dpb-b-foot / .dpb-a-foot` 已 `align-items: center`，但 `.dpb-date` 的 `line-height: 1` 与锁图标 12px 基线造成视觉偏心。
- 修正：`.dpb-dates` 加 `align-self: center`，`.dpb-date` 改 `display: inline-flex; align-items: center; line-height: var(--dpb-footer-height)`，锁图标 `align-self: center`。
- 验收：footer 内容盒中心与日期盒中心差 ≤1px（计算样式）。

### D10 托管日期只用文件元信息

- Rust `get_file_info`：`created` 改为 `Option<u64>`（`metadata.created().ok()`，不再 `unwrap_or(modified)`）；`FileInfo.created: Option<u64>`。
- `fileInfo.ts`：`FileInfoTimes.created: number | null`，不再 `?? modified`。
- `DocPropertyBar`：`fileTimes.created` 为 null 时不渲染 created（`managedDates` 只 push 有值的键）。
- `managedDatesOnSave(content, createdSec: number | null, updatedSec: number)`：`createdSec === null` 时不写 created；`App.tsx` 传 `info?.created ?? null`。
- 规格「托管日期只读展示」的「created 不可用回落修改时间」改为「不可用则不显示 / 不写」。

### D11 标题同步

- `newDocFrontmatter` 不再写 `title` 键（只写 `created` / `updated`）；新建文档无 title 字段。
- `setTabTitle(tabId, title)`：`next = title.trim()`，空值保留原文件名（不写「未命名」）；若存在标题字段则写回（复用 `renameTab` 的同一协议）。
- 抽 `syncTitleField(tabId, nextStem)`：`renameTab` 与 `setTabTitle` 共用；`handleCommitField` 提交 title 值时调同一函数（空值 → 保留文件名）。
- 面板 `titleView.display` 空值显示文件名（`fileNameOf(tab.path, tab.title)`），不显示「未命名」。
- 回写循环防护：`syncTitleField` 写回前比较 `titleField.value !== stem`，相等则不写。

### D12 标签自动键

- `insertField` 增加 `preferredKey?: string`：选择区点击 `tags` 类型时传 `"tags"`，键名用 `uniqueKey("tags", existingKeys)`（占用则 `tags-2`…），并跳过 `setPendingRenameKey`（直接进入标签行）。
- 拖入 `tags` 类型同理。

### D13 数字图标 + attachment

- `src/ui/icons.ts` 的 `fieldNumber` path 换成「123」字形（24×24、描边 1.7、≤6 笔画）；台账追加一行。
- 新增 `attachment` 概念（回形针），`PROP_FIELD_TYPES` 的 `file` 行 `icon` 改为 `"attachment"`；台账追加一行。

### D14 提示统一

- 删除 `.dpb-b-type` 外层 `span` 的 `title`；只保留内层可交互元素的 `title`（编辑态「开关（点击选择类型）」，只读态「开关」）。
- `TooltipLayer` 对同一控件只接管一次（已有 `currentRef` 去重），不叠加第二层。

### D15 输入满格

- `.dpb-input` 的 `max-width: 340px` 对 `array / phone / email / url` 失效：新增选择器 `.dpb-input[data-field-type="array"], .dpb-input[data-field-type="phone"], .dpb-input[data-field-type="email"], .dpb-input[data-field-type="url"] { flex: 1 1 auto; width: 100%; max-width: none; }`。
- `.dpb-link-input, .dpb-ms-input` 的 `flex: 0 1 130px` 改为 `flex: 1 1 auto; min-width: 0`。

## 数据面

> 触发信号：`src/ui/icons.ts`（图标注册表）、`src/components/SettingsView.tsx`（设置面板）、字段类型注册表（`propFieldTypes.ts`）、配置字段 `docPropertyVariant` / `displayStyle`。
> `./scripts/cw-data-surface.sh new doc-property-feedback-1208` 的原始输出见本节末（G0 阶段二跑）。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2.3;§7.2;§7.6 | — | 新增/删除图标概念与面板数值必须先有 spec 条款或台账单点裁决 |
| 存储 | src-tauri/src/config.rs | docPropertyVariant | 枚举白名单仍为 A/B，旧值不迁移；停用后不再驱动形态 |
| 校验 | src-tauri/src/config.rs | check_enum | propTemplates/propAliasMap 保留 checkbox 为 legacy 兼容值；UI 注册表移除；未知值拒绝 |
| 桥接 | src/hooks/useConfig.ts | applyLoadedPreference | 形态固定 B；displayStyle 变更不再调用 setVariant |
| 消费 | src/lib/propFieldTypes.ts | PROP_FIELD_TYPES | 注册表 13 项；选择区/类型菜单/模板下拉全部派生，无第二份清单 |
| 回滚 | snapshots/ | restore_config_snapshot | 配置写前快照，一步恢复；docPropertyVariant/displayStyle 旧值保留可回落 |

`cw-data-surface.sh new` 原始输出（G0 阶段二，2026-12-08）：

```
==> 数据面六栏（new）: doc-property-feedback-1208
  ✅ 六栏齐全
```

## 规格冲突与 delta 处置

| 主规格条款 | 冲突 | delta 处置 |
|---|---|---|
| P-2 显示样式两态与显隐配置 | 用户要求 A 停用、撤设置与切换入口 | MODIFIED 为「单态 B（A 暂不启用）」：设置块与 L/T 图标移除，存储字段保留 |
| AB 形态切换入口与窄窗自适应 | 同上 | MODIFIED 为「无切换入口；固定 B」，窄窗自适应条款废止 |
| P-3 字段类型系统 | 复选框取消、单选双通道、文件单击、无提示、胶囊占位 | MODIFIED：13 项；单选「选项菜单 + 可键入」；删除「日期面板底部提示悬停显现」场景；文件单击打开选择框 |
| P-10 A/B 视觉锚点 | footer 垂直未居中、A/B 双态 | MODIFIED：footer 盒中心差 ≤1px；A 场景标注「暂不启用」 |
| 添加字段控件区 | dropSlot 行移除 | MODIFIED：删除 dropSlot 场景，保留末尾拖入 |
| 托管日期只读展示 | created 回落 modified | MODIFIED：birthtime 不可用则不显示/不写 |
| 值区整列可点（B 模式） | 输入不满格 | MODIFIED：array/phone/email/url 输入宽 = 值列宽 |
| 日期时间面板 v2 | 面板 v3 | MODIFIED：无提示、内容宽、gap 减半、滚轮高对齐 footer、端点循环 |
| 选项值稳定哈希配色 | 预览态多选纯文本 | ADDED：预览态只读彩色胶囊 |
| P-1 面板落位与三模式 | 双击逃逸 | ADDED：面板内双击不改变模式 |

## Risks / Trade-offs

- [单选双通道与「下拉选项菜单」既有场景冲突] → 以用户裁定 B 为准，spec MODIFIED 明确双通道；e2e 同时锁「可键入」与「菜单可打开」。
- [滚轮克隆项增加 DOM] → 只克隆首尾各 3 项，DOM 增量 ≤6 节点/滚轮；`commitNearest` 映射回真实值，值域不变。
- [旧 `checkbox` 模板 / 别名配置需仍可加载] → Rust 两处 `check_enum` 白名单保留 `checkbox` 为 legacy 兼容值（不移除），读取时经 `normalizePropFieldType` / `propTemplates.normalizeField` 归一为 `boolean`（开关），与用户「旧布尔值按开关展示」一致；不写回 YAML，UI 注册表不暴露。
- [footer 居中改动可能影响既有 e2e 断言] → 既有断言按新几何更新，其余断言不动。
- [A 代码保留但不可达] → 单测覆盖「固定 B」；未来恢复时只需恢复入口与 `variant` 计算式。

## Migration Plan

- 无数据迁移：`docPropertyVariant` / `displayStyle` 旧值保留不改写；旧 `checkbox` 覆盖读时归一。
- 回滚：配置快照（`snapshots/`）一步恢复；代码回滚即恢复 A 入口与两态。

## Open Questions

- 无。所有歧义已在 #2286 对账表确认。
