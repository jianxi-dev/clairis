# 设计 — doc-property-field-types

来源：维护者 2026-12-06 反馈（13 类字段 + 字段选择区 + 8 项交互优化/缺陷）与 `docs/research/frontmatter-value-analysis.md`。既有规格：`openspec/specs/doc-property-panel/spec.md`。规格 delta 见 `specs/doc-property-panel/spec.md`，本文件只描述实现决策。

## Context

- **类型层现状**：`FrontmatterType` 有 9 个值（text / number / date / datetime / boolean / array / select / multiselect / unknown）。类型清单散落在 `frontmatter.ts` 的 `PROP_ALIAS_TYPES`、`docFieldTypes.ts` 的 `FIELD_TYPES`、`DocPropertyBar.tsx` 的 `PICKABLE_TYPES` / `TYPE_LABEL` / `TypeIcon`，以及 Rust `config.rs` 的 `propAliasMap` 与 `propTemplates` 两处 `check_enum`。
- **持久化三层**：应用配置 `propAliasMap`（键→类型）、属性模板 `propTemplates`（字段类型）、路径级 `localStorage` `doc-field-types:<docId>`。无 vault 级字段定义；重命名/移动/跨机会丢路径级覆盖。
- **添加入口**：`paletteOpen` + `paletteAnchor` + `useAnchoredPosition` + portal，渲染为 `dpb-palette` 浮层；页签右键经 `paletteRequest` 握手打开。
- **日期时间面板**：`DatetimeEditor` 使用 portal 面板；`onKeyDown` 只挂在 `.dpb-dt-editor`（输入框 wrapper），面板在 `document.body`，点过面板后 Esc 丢失。滚轮 `.dpb-dt-wheel` 高 5 个 cell、上下各垫 2 个 cell，无循环；头部 300px 宽、月历网格约 236px 居中，‹ › 与日历左右列不对齐；输入框宽度 `max(len,16)ch` 叠加 padding/border 后偏窄。
- **预览/宿主**：`foldTriangle` 仅在 `editable` 时渲染；`showPreviewPropertyBlock` 要求 `frontmatterPresent`，无 frontmatter 时预览退回滚动容器外的固定宿主。
- **B 模式值区**：`.dpb-chip-edit` 为 `inline-flex`、`min-width:60px`，不填满 `1fr` 值列，胶囊之外空白不可点。
- **footer**：`[data-testid="dpb-count"]` 默认 `opacity:0`、hover 显现；`.dpb-a-foot` / `.dpb-b-foot` 固定行高、日期 `margin-left:auto`。
- **文件元信息**：Rust `get_file_info` 只返回 `modified`；`FileInfo` 无 `created`。

## Goals / Non-Goals

**Goals:**

- 类型覆盖对齐 Notion 的 13 类，同时保留既有「列表（`[[文档链接`）」。
- 类型清单单一来源，前端与 Rust 白名单可机检一致。
- 添加字段变为卡片内、字段之上的内联选择区，支持连续添加与拖拽定位。
- 修复 8 项实测交互问题，并保持 P-9 无损写回与三模式不 remount 的既有约束。

**Non-Goals:**

- 不做查询层 / builder / 受控词表 / vault 级字段定义（研究文档 P1a+）。
- 不改变 YAML 存储模型；不新增值→类型的自动推断（避免静默重分类）。
- 不做文件和媒体的附件复制、缩略图、媒体预览。
- 不做列表与文件媒体的合并。

## Decisions

### D1 类型模型：13 类 + 列表 + unknown（存储不变）

`FrontmatterType` 扩展为：`text | number | date | datetime | tags | select | multiselect | checkbox | boolean | url | file | phone | email | array | unknown`。

- `boolean` 继续表示「开关」，避免历史数据迁移；`checkbox` 为新增的同一 boolean 存储的另一视觉皮肤。
- `tags` 为新增，存储 `string[]`；`array` 保留为「列表（`[[文档链接`）」。
- `url` / `phone` / `email` / `file` 均为新增，分别存 `string` / `string` / `string` / `string[]`。
- 不新增自动类型推断：新字段类型由选择区、别称映射、模板或路径级覆盖声明；`inferFrontmatterType` 保持现状（字符串默认 text，数组默认 array）。

| 用户类型 | id | YAML 存储 | 编辑器 | 校验/归一化 | 显示 |
|---|---|---|---|---|---|
| 文本 | text | string | 单行框（>40 字多行） | 原文 | 原文 |
| 数字 | number | number | 数字框 | 有限数 | 千分位 |
| 日期 | date | string `YYYY-MM-DD` | 自绘日历 | 真实日期 | 日期 |
| 日期时间 | datetime | string `YYYY-MM-DDTHH:mm` | 日历 + 时分滚轮 | 归一化 `T` | 空格分隔 |
| 标签 | tags | string[] | 彩色 chip + 建议 | trim + 去重 | 彩色胶囊 |
| 单选 | select | string | 选项菜单 | 单值 | 彩色胶囊 |
| 多选 | multiselect | string[] | 选项菜单 | 数组去重 | 彩色胶囊组 |
| 复选框 | checkbox | boolean | 方形勾选框 | true/false | ☑ / ☐ |
| 开关 | boolean | boolean | ◉/○ 开关 | true/false | ◉ / ○ |
| 网址 | url | string | 文本框 | `http(s)://` | 链接/复制 |
| 文件和媒体 | file | string[] | 单击弹文件框 | 路径或 URL | 图标 + 文件名 |
| 电话 | phone | string | 文本框 | 宽松电话字符 | tel/复制 |
| 电子邮件 | email | string | 文本框 | email 正则 | mailto/复制 |
| 列表（兼容） | array | string[] | `[[` 链接编辑器 | 数组 | `[[文档名]]` |

### D2 单一类型注册表 + Rust 白名单同步

新增 `src/lib/propFieldTypes.ts`，导出 `PROP_FIELD_TYPES: readonly { id, label, group, storage, empty }[]`。选择区、类型菜单、设置页别名映射与模板编辑器统一从该表派生，删除 `TYPE_LABEL` / `PICKABLE_TYPES` 的第二份常量。

Rust 无法共享 TS 代码，`config.rs` 的 `propAliasMap` 与 `propTemplates` 两处 `check_enum` 同步扩展；新增一条测试：读取 `config.rs` 对应白名单，断言与 `PROP_FIELD_TYPES` 的 id 集合相等（防漂移，符合数据面「消费不许指向会退化为常量数组的组件」）。

备选：把类型定义放进 JSON 供两端读取——引入新的文件型数据面与加载失败路径，成本高于两处白名单 + 一致性测试，不采用。

### D3 持久化沿用三层，vault 级定义后置

类型仍存 `docFieldTypes`（localStorage，路径级）、`propAliasMap`、`propTemplates`。本 change 不新增持久化键。已知限制写入 proposal：重命名/移动文档后路径级类型覆盖会丢；vault 级字段定义按研究文档 P1a 单独立项。

### D4 新类型的编辑器、校验与显示

- `tags` 复用 `TagsCell` / `TagEditor`（P-5）：彩色胶囊、建议菜单、拖动排序、按需输入。
- `checkbox` 新增方形勾选控件；`boolean` 保持现有 `role="switch"` ◉/○。
- `url` / `email` / `phone` 走文本输入 + `validateFieldValue` 新分支；显示态给出可点击（URL / mailto / tel）或复制动作。
- `file` 值区单击打开 Tauri dialog（`dialog:allow-open` 已存在），返回路径写入字符串数组；支持粘贴路径/URL。点击 chip 走既有打开流程，URL 走外部打开。不做附件复制/缩略图。
- `select` / `multiselect` 继续使用选项菜单；值胶囊改为按名称哈希着色（见 D5）。

### D5 单选 / 多选稳定哈希配色

复用 `tagColor(name)` 与 `TAG_PALETTE`：同名同色，增删其他选项不漂移。单选值为单个胶囊，多选为胶囊组；选项菜单行使用同一色索引，保证菜单与值显示一致。

### D6 内联字段选择区

- 删除锚点浮层（`paletteAnchor` / `useAnchoredPosition` / portal），改为卡片内区块。
- **位置**：属性卡片内、字段行之上，与选中操作条同一横向带；展开时该带增高、字段行下移；关闭后恢复。A/B 两态同位置。
- **内容**：`PROP_FIELD_TYPES` 的 13 类 + 列表 = 14 项，按「基础 / 选择 / 链接与联系 / 媒体」分组；窄窗换行不横向溢出。
- **添加**：单击追加到末尾并进入字段名编辑；**区块保持打开**供连续添加。拖拽复用 `computeDropIndex` / `insertField`，落点插入；拖拽开始即收起区块；插入为一次可撤销事务。
- **关闭**：区块头部 ×、Esc、再次点击「添加字段」；点击外部不关闭（内联区块比浮层持久，避免误关）。关闭/展开 SHALL NOT 修改文档。
- **预览态**不渲染；**页签右键**经 `paletteRequest` 打开并滚入视野；隐藏/折叠态先恢复再打开。
- 状态为组件会话态，不新增持久化键。

### D7 日期时间面板 v2

- **ESC**：在 portal 面板元素上挂 `onKeyDown`，并在 `editing` 期间挂 document 捕获监听兜底（组件卸载时清理）；确保点过日历/滚轮/Today/Clear 后 Esc 仍取消。
- **滚轮**：高度提升到约 7 个 cell；容器改为竖胶囊（`border-radius: full` + 上下渐隐遮罩）；去掉多余的 2-cell 垫高。
- **循环**：`TimeWheel` 的滚动提交与方向键做回绕（23→00、00→23；59→00、00→59）；必要时用首尾克隆行实现无缝滚。
- **头部对齐**：`.dpb-dt-head` 宽度收敛到月历网格宽度（7×cell + 6×gap），或把 ‹ › 绝对定位到网格左右缘；两箭头与首/末日期列对齐。导航箭头改用 `iconSvg` 注册图标，不再用文本字形。
- **提示**：保留全文「Esc 取消 · Enter 保存 · 点击外部保存」；拆出「点击外部保存」为独立触发元素，仅该元素 hover / focus 时整条提示显现，其余区域不触发；移出即隐藏。
- **输入框宽度**：日期 ≥12ch、日期时间 ≥18ch，宽度按「字符数 + padding/border」计算，保证数字不被裁切；保留可键入与粘贴。

### D8 预览折叠与无 frontmatter 嵌入

- `foldTriangle` 不再要求 `editable`：预览态也渲染；预览态下折叠控件常显（不依赖 hover），可点击切换 `collapsed`；折叠只改展示，不改内容。
- `showPreviewPropertyBlock` 去掉 `frontmatterPresent` 条件：预览态无论有无 frontmatter，都把属性块作为 `PreviewView` 的 `leading` 渲染，位于预览内容流首块；固定宿主只保留给「编辑态 + 无 frontmatter」。
- 编辑态无 frontmatter 仍走固定宿主（避免插入型 block widget 的坐标风险，见 #1221）；固定宿主与纸面的视觉衔接作为样式收口项，不改变 CM6 坐标模型。

### D9 B 模式值区整列可点

`.dpb-chip-edit` 在 B 行内改为填满值列（`width:100%` / `flex:1 1 auto` / `min-height` 取行高），整列空白均可进入编辑；A 模式胶囊内值区同样吃掉剩余宽度。适用于标签、列表、多选（以及后续 chip 类编辑器）。

### D10 footer：移除计数、日期下移居中

本 change 起 footer 不渲染「N 个字段」计数（先不显示），托管日期保留右对齐；通过 `align-items` 与 `padding-top` 让日期在 footer 内容盒内垂直居中，并用实测矩形断言中心差 ≤1px。页签信息窗 P-11 的「N 个字段」是独立展示，不受 footer 移除影响。

### D11 created / updated 元信息回退与首次保存写回

- Rust `FileInfo` 增加 `created`（`metadata.created()`；平台不支持或失败时回落 `modified`）。
- 打开文档时若缺 `created` / `updated`：footer 以文件元信息回退展示（`created` = birthtime，`updated` = modified），只读、不立即写文件。
- 首次保存（内容写回）时，把两个缺失键与正文一起写入同一事务（`created` 取 birthtime，`updated` 取当前时间），可一次撤销；已存在的键不覆盖。
- 不改 `newDocFrontmatter` 的新建默认逻辑。

### D12 研究文档冲突的显式裁定

研究文档 §5.1 的「不做类型扩展」是查询价值结论。本 change 记录：类型仅作编辑器注解、不改 YAML 存储与查询语义；类型扩展带来的是录入效率，不是查询能力。该裁定写入 proposal 与本文件，避免后续把两者混为一谈。

## 数据面

<!-- 类型枚举同时存在于应用配置（propAliasMap / propTemplates）与图标注册表；六栏按下表落地。 -->

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2.3 | — | 新增 tag / checkbox / switch / url / file / phone / email 图标概念先补条款 |
| 存储 | src-tauri/src/config.rs | `prop_alias_map` / `prop_templates.field_type` | 新类型 id 入枚举白名单，未知值拒绝 |
| 校验 | src-tauri/src/config.rs | `validate_config` | `propAliasMap` 与 `propTemplates` 两处 `check_enum` 同步 |
| 桥接 | src/lib/frontmatter.ts | `PROP_ALIAS_TYPES` / `normalizePropAliasMap` | 未知类型告警并忽略，不崩溃 |
| 消费 | src/lib/propFieldTypes.ts | `PROP_FIELD_TYPES` | 选择区 / 类型菜单 / 设置 / 模板同一注册表，无第二份常量 |
| 回滚 | src-tauri/src/config.rs | `restore_config_snapshot` | 写前快照，一步恢复 |

## Risks / Trade-offs

- **13 个类型图标需要先补设计系统条款** → 先落 §2.3 条款与图标注册，再实现类型选择区；否则违反「新图标概念先有条款」的硬约束。
- **文件和媒体的路径可移植性** → 存相对库路径；跨机/移动库后可能失效，显示态给出明确缺失提示，不做静默修复。
- **`metadata.created()` 在部分平台不可用** → 回落 `modified`，并在 footer 的 title 说明来源。
- **首次保存写回会修改外部文档** → 只在用户保存时发生、同一事务、可撤销；打开时不写。
- **预览折叠与「预览态只读」的语义** → 折叠只改展示、不改内容；在 P-1 中显式区分「编辑交互」与「展示交互」。
- **ESC 文档级监听与编辑器冲突** → 仅在 `editing` 期间注册、捕获阶段 `preventDefault`/`stopPropagation`，卸载即清理。
- **footer 计数移除与 P-10 / 托管日期旧条款冲突** → 在 delta 中整条重述并 supersede 计数可见条款。
- **无 frontmatter 编辑态仍用固定宿主** → 本 change 只修预览态嵌入；编辑态视觉衔接单独收口，不引入插入型 block widget（#1221 已证坐标风险）。

## Migration Plan

- 无数据迁移：`boolean` / `array` / `select` / `multiselect` 的 id 与 YAML 存储不变；新类型为增量枚举。
- 旧配置（只含 8 类）继续合法；新配置写入前由 `validate_config` 校验。
- 回滚：代码回退即可；配置面可用 `restore_config_snapshot` 恢复写前快照；文档内容由 CM6 undo 恢复。

## Open Questions

- 第 5 项已由 2026-12-06 截图确认：`2026-12-26T18:30` 在 16ch 输入框内末尾被裁切；实现按日期 ≥12ch、日期时间 ≥18ch（计入 padding/border），并加宽度断言。截图同时确认滚轮仅 5 行可见、顶部 ‹ › 与日历首末列不对齐。
- footer 日期「下移」的精确偏移需以实测矩形为准，规范只约束「垂直居中、中心差 ≤1px」。
