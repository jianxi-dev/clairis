---
title: "标月设计系统规格"
type: design
status: accepted
last_updated: 2026-11-30
source_of_truth: canonical
---

# 标月设计系统规格

> 本文件是**视觉数值的唯一来源**。任何界面、票面、e2e 断言需要具体像素值时引用本文件条款号，不复制数值。
> 具体部件的单点裁决记在 [decisions.md](./decisions.md)（append-only 台账），与本文件分工见 §9。

## 1. 定位与权威

- **位置**：`docs/design/system/`，属 approved design 范畴，在权威优先级矩阵中位于**第 4 层**（见 `docs/README.md` §二、`GOVERNANCE.md` §5）。
- **冲突裁定**：本文件与 canonical spec（`openspec/specs/`）或 ADR 冲突时，**后者胜**，本文件修订。
- **对外关系**：单 feature 设计（`docs/design/approved/<feature>/`）**只引用条款号，不复制数值**；票面同理。
- **本文的性质**：**誊写 + 收敛**，不是发明。下表每个数值都能追溯到"已在用"或"已被用户裁决"；无来源的新档位一律不写进来。
- **不在本文范围**：交互行为阈值（如拖拽判定 3–5px）、动画时长与缓动、键盘映射。这些属于交互规范，不因本文的"数值唯一来源"规则被收编。
- **状态**：`accepted`（2026-11-08 定案）。刻度级修订走 supersede；单点裁决追加台账。
- **token 名称是目标**：`--radius-*` 与 `--space-4` / `--space-8` 已在 `tokens.css` 定义；`--space-2/6/10/12/16/24` 与 `--fs-*` 仍是目标，落地前以本表字面值为准，不假装 token 已存在。
- **存量不追溯**：`docs/design/approved/` 现有约 86 处 px 字面量（9 个文件）与 `src/styles/` 的存量值不强制改写；本规则只约束新增与本次触及的代码。

## 2. 图标系统

吸收 `explorations/icon-system-v2/ICON-GUIDELINES.md` 的规则框架 + `icon-system-v3/PROTOTYPE-QA.md` 七轮评审的最终形状决案（v3 晚于 v2，冲突时 v3 胜）。两代原文已标 superseded，仅作历史。

### 2.1 网格与笔画

| 项 | 规范 |
|---|---|
| viewBox | `0 0 24 24` |
| 安全区 | 四周 2px，所有笔画落在 2..22 |
| 等效笔画 | **1.7px**（1.6–1.8 区间）；`stroke-linecap="round"` `stroke-linejoin="round"` |
| 圆角 | 容器 2px；小元素 1–1.5px |
| 光学对齐 | 按视觉重心居中，不按包围盒硬居中；圆形元素比方形大 0.5px |
| 密度 | 单个图标内部 ≤6 条独立笔画，超出则简化语义 |
| 尺寸 | **14 / 18 / 24 三档**（`IconSize`，`src/ui/icons.ts`）：14 仅用于密集工具条与卡片内联小图标，18 为常规档，24 用于主操作与空态；不新增第四档 |
| 颜色 | path 内不写死颜色，一律 `currentColor`；类型色由容器 `--type-*` 提供 |

### 2.2 实现契约

保留现有 `Icon` 组件 `fill="currentColor"` 契约：描边图标在 path 上写
`fill="none" stroke="currentColor" stroke-width="1.7"`。新增概念必须同时更新 `src/ui/icons.ts` 的 `ICONS` 表，禁止组件内联一次性 SVG。

### 2.3 语义分组（44 概念）

| 组 | 概念 |
|---|---|
| 文件类型（11） | markdown / html / text / pdf / video / image / code / audio / docx / xlsx / pptx |
| 导航与外观（10） | folder / file / search / grid / pin / chevronLeft / chevronRight / sun / moon / monitor |
| 动作（17） | close / settings / expand / more / eye / pencil / export / share / locate / copyPath / copy / copyFile / trash / cut / paste / arrowUp / arrowDown |
| 状态（2） | check / warning |
| 分屏（2） | splitRight / splitDown |
| AI（1） | sparkle |
| 文档属性（2） | docPropertyVariant（L 一行条 / T 精排双列形态切换） / selectAll（全选） |
| 字段类型（11） | calendar / fieldNumber / fieldSelect / fieldMultiselect / fieldSwitch / fieldTags / fieldUrl / fieldPhone / fieldEmail / fieldList |

**docPropertyVariant 图形规范**：字形语义——L = 左侧竖笔 + 底横向右伸出的 L 形（List 一行条），T = 顶横左右伸出 + 居中竖笔的 T 形（Table 精排双列）；按当前形态只绘制对应单形态，由 `parts` 两段 + `part` 选择器取用。网格 / 笔画引用 §2.1，标题栏尺寸档引用 §7.2；具体几何见台账最新「文档属性 L/T 切换图标（L/T 字形）」行。

**selectAll 图形规范**：方形复选框外框 + 勾（与纯勾 check 区分），24×24 viewBox、描边 1.7、密集档 14px；几何见台账「文档属性全选按钮」。

**字段类型图形规范（doc-property-field-types）**：字段类型选择区 / 类型菜单使用 `calendar`（日期）/ `fieldNumber`（数字）/ `fieldSelect`（单选）/ `fieldMultiselect`（多选）/ `fieldSwitch`（开关）/ `fieldTags`（标签）/ `fieldUrl`（网址）/ `fieldPhone`（电话）/ `fieldEmail`（电子邮件）/ `fieldList`（列表）/ `attachment`（文件和媒体），共 11 个；24×24 viewBox、描边 1.7、密集档 14px，全部经 `src/ui/icons.ts` 注册表渲染，SHALL NOT 组件内联一次性 SVG。文本 / 文件和媒体 / 日期时间三类 SHALL 复用既有 `text` / `file` / `clock` 概念，不新增同义图标。几何见台账「字段类型图标集」。

**Office 文件类型图形规范（viewer-document-foundations）**：`docx` / `xlsx` / `pptx` 三个文件类型图标与既有 `markdown` / `html` / `text` / `pdf` 同族——统一文档外框（左上角折角矩形）+ 类型专属字形：docx = 两道「W」形波浪笔（Word），xlsx = 两道竖线 + 两道横线交叉成表（Excel），pptx = 居中播放三角（PPT）。24×24 viewBox、等效笔画 1.7、密集档 14px、`currentColor`，经 `src/ui/icons.ts` 注册表渲染，SHALL NOT 组件内联一次性 SVG。类型色由容器 `--type-docx` / `--type-xlsx` / `--type-pptx` 提供（见 §6）；三图标 SHALL 两两可区分、SHALL NOT 复用同一构图。

**copyPath / copyFile 图形规范**：copyPath = 文件夹 + 斜杠（路径语义），copyFile = 文档 + 向右上箭头（文件语义）；两图形 SHALL 可区分、SHALL NOT 复用同一构图。网格 / 笔画引用 §2.1，密集工具条档 14px；具体几何见台账「信息窗复制图标」。

**覆盖范围（缺口）**：本表沿用 icon-system-v2 的 33 概念分组，doc-property-refine 追加 copy / trash / cut / paste / arrowUp / arrowDown，document-properties-inline 追加 docPropertyVariant，shell-tabs-surface 追加 copyFile，共 41 概念；`src/ui/icons.ts` 实现现有 **116 个键**，另有 **76 个未归组**（以下为示例）——媒体控件（play / pause / prev / next / volume / volumeMute / playlist / loopNone / loopSingle / loopPlaylist / subtitle / timestampNote / keyboardHints / pip / speed / home / heart / heartFilled）、导出族（exportWord / exportZip / exportMdpkg）、其余（pinOff / collapse / sunBright / sunWarm / closeOthers / chevronDown / immersive）。本表不声称穷举；未归组的概念不是"规范缺省"，是**待归组的缺口**。

### 2.4 状态对规则

可逆动作**必须成对**：pin / pinOff、expand / collapse、volume / volumeMute、play / pause、heart / heartFilled、沉浸进入 / 退出（v3 QA 第 20 格核到 6 对）。禁止出现单向孤儿（只能进不能出的图标）。

### 2.5 形状定案的归属

具体形状与几何参数（settings 齿数与半径、pin / pinOff 钉身、immersive 轮廓、speed 表盘、split 虚实格间距、markdown 字重等）**只在 [decisions.md](./decisions.md) 记录一次**，本节不复制。

本节只保留跨概念的规则：

- **html / code 必须靠斜杠区分**：html 带斜杠 `</>`，code 无斜杠 `<>`。
- **export 与 share 不得共用构图**：export 是向上箭头 + 开口托盘，share 是三节点连线。
- **copyPath 与 copyFile 不得共用构图**：copyPath 是文件夹 + 斜杠，copyFile 是文档 + 向右上箭头。
- **可逆动作成对**（见 §2.4）。

### 2.6 注意事项

- `collapse` 在 18px 下四角括号内收后形态略接近「+」：必须保留 tooltip 与 `aria-pressed` 兜底；QA 原文对加大内收位移措辞是"可考虑"，当前实现未调整，下次触及该图标时再改，不单独开票。
- **实现偏差（已知）**：`src/ui/icons.ts` 的 pinOff 斜杠仍是贯穿整格的版本，尚未对齐台账定案；按缺口处理，不阻断本文档落地。
- 新增概念先问「能否用已有概念表达」，不能才增，避免概念表膨胀。

## 3. 间距刻度

来源：`src/styles/*.css` 实际取值频次统计（2026-11-08）。下表只登记**已在实际使用**的值，按频次收敛为刻度。

| 规范值 | 值 | 出现次数 | 用途 |
|---|---|---|---|
| `--space-2` | 2px | 56 次 | 图标与文字的紧贴间距、微调 |
| `--space-4` | 4px | 52 次 | 紧凑内距、行内元素间隔（主力档） |
| `--space-6` | 6px | 38 次 | 控件内距、按钮水平 padding |
| `--space-8` | 8px | 29 次 | 常规内距、列表项间隔 |
| `--space-10` | 10px | 19 次 | 行高补偿、中等内距 |
| `--space-12` | 12px | 27 次 | 区块内距 |
| `--space-16` | 16px | 17 次 | 区块间间隔 |
| `--space-24` | 24px | 8 次 | 区域分隔、大留白 |

落地状态（2026-11-29，`px-literals-governance-v1`）：`--space-4` / `--space-8` 已定义于 `tokens.css` 并在样式层替换；其余档未落地。

**不进入刻度的值**：`1px`（93 次）为发丝线与边框，语义固定，不入刻度也不 token 化；`3px`（14 次）/ `5px`（7 次）/ `14px`（7 次）为微调值，允许出现但不作为新代码的首选档；`20px` / `22px` 多为容器宽高，不是间距。

`24px` 入档凭**语义**（区域分隔与图标大档），不凭频次；`3px` 保留为存量微调档，不新增使用。

**新代码规则**：新增布局间距从刻度取值；确需刻度外值时，在 PR 说明理由，不得默默写数。

## 4. 字号阶梯

来源同上（`font-size` 频次统计）。

| 规范值 | 值 | 出现次数 | 用途 |
|---|---|---|---|
| `--fs-11` | 11px | 5 次 | 极小标注、状态栏副信息 |
| `--fs-12` | 12px | 13 次 | 次级 UI 文本（主力） |
| `--fs-13` | 13px | 6 次 | 常规 UI 文本（主力） |
| `--fs-14` | 14px | 3 次 | 强调 UI 文本、按钮 |

**正文字号不在此表**：阅读区字号由用户阅读设置控制（见 `approved/reader-typography/`），不受 UI 档位约束。

### 4.1 UI 缩放档（关爱界面）

UI 缩放档只约束**界面 chrome 容器**，不约束正文。默认三档与倍率：

| 规范值 | 倍率 | 用途 |
|---|---|---|
| `--pane-scale-small` | 0.9 | 关爱界面小档（屏幕空间紧张） |
| `--pane-scale-medium` | 1.0 | 默认档，等同不缩放 |
| `--pane-scale-large` | 1.2 | 关爱界面大档（长辈 / 低视力） |

默认三档之上，倍率是**可调参数**：`scale` ∈ [0.8, 1.5]，步长 0.05（非步长值归整到最近步长后校验），默认值逐字保留，重置（`items:null`）后回到上表三档。缩放档作为数据面 `care-scale` 暴露（DS-10），档内参数可由用户 / AI 在边界内调整。

应用方式：容器级 `zoom`，只施加于**显式列举**的 chrome 容器——顶栏 `.app-chrome`、底部状态栏 `.app-status-bar`、设置场景容器。缩放档 SHALL NOT 作用于正文 / 预览 / 编辑器内容。派生像素值（缩放后的实际尺寸）SHALL NOT 被写成新的字面量数值，只写倍率；消费端读 CSS 变量 `--pane-scale-factor`（缺省/非法 → 1），仅在因子 ≠ 1 时施加。`zoom` 同比缩放文字、图标与命中区，不需要逐项改内距。

浮动菜单 / popover 暂不在本档范围内（后续票处理）。

## 5. 圆角与阴影

**现存矛盾（必须知道）**：`tokens.css` 定义 `--app-radius: 6px`，但实际 CSS 中 `border-radius: 4px` 出现 21 次、`6px` 仅 5 次。规范按**实际使用**裁定，`6px` 保留为存量值，不新增使用。

| 名称 | 值 | 用途 |
|---|---|---|
| `--radius-4` | 4px | 控件、按钮 |
| `--radius-6` | 6px | 菜单行 |
| `--radius-8` | 8px | 卡片 |
| `--radius-12` | 12px | 菜单 / 浮窗面板 |
| `--radius-full` | 999px | 胶囊、圆形 |
| `--app-radius` | 6px | **存量**，不新增使用 |

阴影：**5 档具名 token**（editor-batch3-lowcost D3/D4，亮值取 Quiet `theme.rs:245-300` 阶梯）。三主题（`:root` / `.dark` / `.warm`）键集合一致；`.dark` 取同一几何、alpha ×3 上限 0.6；`.warm` 沿用亮值。

| 名称 | 值（亮 / 暖） | 用途 |
|---|---|---|
| `--shadow-menu` | `0 1px 3px rgba(0,0,0,.05), 0 8px 24px rgba(0,0,0,.10)` | 菜单、右键菜单 |
| `--shadow-panel` | `0 1px 4px rgba(0,0,0,.05), 0 12px 32px rgba(0,0,0,.12)` | 浮动预览、浮动工具条、popovers |
| `--shadow-dialog` | `0 2px 8px rgba(0,0,0,.06), 0 24px 64px rgba(0,0,0,.16)` | 对话框 |
| `--shadow-card` | `0 8px 22px -2px rgba(0,0,0,.035)` | 卡片 |
| `--shadow-button` | `0 1px 1.5px rgba(0,0,0,.05)` | 按钮 |

规则：**新代码一律用 5 档 `--shadow-*`**；存量字面量登记为待收敛，不追溯，下次触及该组件时改引 token。暗色草稿由 `scripts/theme-mirror.mjs` 从 `tokens.css` 生成（OKLab 亮度镜像 `1.137 − 0.907·L`），人只做校对。

## 6. 语义色

来源：`src/styles/tokens.css` 三主题现状**誊写**（不重新设计）。

| 变量 | 亮（:root） | 暗（.dark） | 暖（.warm） |
|---|---|---|---|
| `--app-accent` | `#6366f1` | `#818cf8` | `#0071e3` |
| `--app-accent-fill` | `#5c5fee` | `#818cf8` | `#0071e3` |
| `--app-on-accent` | `#ffffff` | `#16181c` | `#ffffff` |
| `--app-danger` | `#a8402f` | `#e08b7a` | `#a8402f` |
| `--app-on-danger` | `#ffffff` | `#1a1b1e` | `#ffffff` |
| `--app-bg` | `#f7f7f6` | `#131316` | `#f2e9da` |
| `--app-surface` | `#fbfaf8` | `#1a1b1e` | `#fbf4e8` |
| `--app-sunken` | `#f4f2ec` | `#22242a` | `#efe3d0` |
| `--app-text` | `#24262b` | `#d8dade` | `#3b3024` |
| `--app-text-strong` | `#16181c` | `#eceef1` | `#241c12` |
| `--app-text-2` | `#55595f` | `#a7abb3` | `#6b5a45` |
| `--app-text-3` | `#8b8f96` | `#75797f` | `#96826a` |
| `--app-text-4` | `#b3b7bd` | `#5c6066` | `#b3a48c` |
| `--app-border` | `#e7e3db` | `#2e3138` | `#e0d2bc` |
| `--app-border-strong` | `#d8d3c8` | `#3d4149` | `#cdbca1` |

**文本弱化档（`--app-text-4`）**：`--app-text-3` 之后的更淡一档，**仅用于低干扰辅助图标**（如信息窗复制图标的默认态），SHALL NOT 用于正文、说明文字或任何承载信息的文本——该档对比度低于 §7.8 的次要 / 大字下限，只作纯装饰性图标的静息色。消费约定：默认取 `--app-text-4`，hover 提亮到 `--app-text`（恢复为可读正文色）。

**类型色**（三主题不换色，类型色是识别标志）：markdown `#6366f1`、html `#f59e0b`、text `#64748b`、pdf `#ef4444`、video `#a855f7`、image `#10b981`、code `#06b6d4`、audio `#ec4899`、xmind `#0f766e`、excalidraw `#0369a1`、drawio `#6d28d9`、vsdx `#6d28d9`、vsd `#6d28d9`、docx `#2b579a`、xlsx `#217346`、pptx `#b7472a`。**vsdx / vsd 复用 drawio 的类型色**：三者同为「流程图」类型，Visio（`.vsdx` 可编辑、`.vsd` 只读提示）是 drawio 的导入源 / 同义格式，不另立识别色（drawio-editing 2.1 / D7）。

**错误 / 危险语义色**：亮色 `#a8402f`、暗色 `#e08b7a`（callout danger/error 与错误文本在用）。该二值现由 `--app-danger` 承载，实底文字色为 `--app-on-danger`（三主题见 `tokens.css`），数值不变。**红色只用于错误**，绝不用于脏状态、未保存、警告提示。注意 `--type-pdf` 的 `#ef4444` 是**文件类型色**，不是错误色，两者不可混用。

**标签色板（tag palette，10 色，doc-property-panel）**：来源 = 定稿原型 v13（`docs/design/explorations/frontmatter-search/prototype.html` 的 `PALETTE`），本表为唯一数值来源。分配规则：`FNV-1a(tag 名) % 10`；**同名同色、按名不按序、不可手工改色**；暖主题沿用亮色三值。

| # | 名称 | 亮：底 | 亮：字 | 亮：描边 | 暗：底 | 暗：字 | 暗：描边 |
|---|---|---|---|---|---|---|---|
| 0 | 靛蓝 | `#eef0ff` | `#4338ca` | `#c7cbff` | `#262a52` | `#aeb4ff` | `#3c4278` |
| 1 | 青碧 | `#e6f7f4` | `#0f766e` | `#b8e6de` | `#173b37` | `#7ee0d0` | `#256055` |
| 2 | 琥珀 | `#fdf2e2` | `#b45309` | `#f2d9a8` | `#3d2e18` | `#f0c074` | `#5c4526` |
| 3 | 玫红 | `#fdeaf2` | `#be185d` | `#f5c6dc` | `#3d1d2c` | `#f2a4c8` | `#5c2c44` |
| 4 | 竹绿 | `#e9f7ed` | `#15803d` | `#bfe6c9` | `#183625` | `#86d99c` | `#26543a` |
| 5 | 天青 | `#e6f4fc` | `#0369a1` | `#b9dff2` | `#142f40` | `#7fcbed` | `#204c66` |
| 6 | 紫罗兰 | `#f2ecfd` | `#6d28d9` | `#dcccf7` | `#2e2050` | `#c3a6fa` | `#463473` |
| 7 | 赭石 | `#fceee6` | `#9a3412` | `#f3cdb6` | `#3a2118` | `#f0a884` | `#5a3324` |
| 8 | 石板 | `#eef1f5` | `#334155` | `#ccd4de` | `#232a35` | `#b3bfcf` | `#38434f` |
| 9 | 藤黄 | `#fbf5df` | `#854d0e` | `#ecdfa8` | `#383114` | `#e0c96a` | `#564b20` |

**已知缺口**：错误色已由 `--app-danger` / `--app-on-danger` 承载（本 change 2.1 补齐）；`--app-accent-soft` 各主题 alpha 不同（亮 .10 / 暗 .14 / 暖 .08），留待后续 token 扩容处理。

**搜索命中高亮（正文持久高亮，editor-surface-batch27）**：正文搜索命中标记 SHALL 为**实底高对比**，SHALL NOT 使用 `--app-accent-soft` 半透明底（叠在代码块 / 引用标注 / 高亮块等自带底色上近乎不可见）。命中标记的底 / 字 SHALL 取 `--app-accent-fill` 实底 + `--app-on-accent` 反色文字这一对（与 §7.8「accent 实底文字」同一对，三主题均已定义），命中词文字 SHALL 为 `--app-on-accent`；该对在三主题下对比度均 ≥ §7.8 的 4.5 下限，SHALL NOT 新增色 token。圆角复用既有 `--radius-4`。表格单元格内命中标记与正文同一视觉语义（同一对 token），SHALL NOT 另立一套。

## 7. 控件密度与审美判据

### 7.1 控件密度（`--sf-ctrl-height`）

搜索浮窗的输入框、替换按钮与顶栏共用同一高度档；取值取自文件卡片悬浮窗（FloatingPreview）顶栏的计算高度，控件与顶栏同源，不再另立第二套高度。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--sf-ctrl-height` | 27px | 搜索 / 替换输入框、逐个 / 全部替换按钮、浮窗顶栏的统一高度 |

token 缺失时组件按 `var(--sf-ctrl-height, 27px)` 回落，不静默失效。

### 7.2 属性面板 footer 与图标密度（document-properties-inline 2.1）

| 规范值 | 值 | 用途 |
|---|---|---|
| `--dpb-footer-font-size` | 11px | A / B 两形态底部 footer（托管日期 + 字段计数）字号，取既有标注档（§4 `--fs-11`） |
| `--dpb-icon-size` | 14px | 标题栏 L/T 切换图标与操作按钮图标，取 §2.1 尺寸档的密集工具条档 |
| `--dpb-date-gap` | 6px | footer 内日期项之间的水平间隔，取间距刻度 §3 `--space-6` |
| `--dpb-lock-size` | 12px | footer 托管日期锁图标；比密集档小一号，弱化存在感 |
| `--dpb-meta-opacity` | 0.72 | footer 日期与计数的默认不透明度；footer 悬停/聚焦恢复 1 |
| `--dpb-collapsed-opacity` | 0 | 折叠条默认完全透明；滑入/聚焦恢复 1，只改透明度不改布局 |
| `--dpb-field-font-size` | 1em | 字段名与值的字号；相对面板根（`--type-font-size` / `--editor-font-size`），随正文字号同步 |
| `--dpb-row-min-height` | 2em | 字段行最小高度；按 em 计，字号变化时同比缩放 |
| `--dpb-label-max-width` | 16em | B 标签列宽度上限（相对字段字号）；标签列随内容增长到该上限，值列让位，超出才省略号 |
| `--dpb-chip-height` | 24px | A 一行条字段胶囊高度（文字行高 + 4px 留白），不继承正文行高 |
| `--dpb-label-width` | 8em | B 标签列基准宽度（8 个汉字），名称左对齐；超长按面板内最长名统一加宽 |
| `--dpb-footer-height` | 14px | 属性面板 footer 行高（计数 + 托管日期），为上一版约一半 |
| `--dpb-bool-height` | 19px | 布尔开关高度（较上一版 26px 减 1/4） |
| `--dpb-head-height` | 18px | B 精排文档属性标题栏高度（改前约 36px 的一半）；折叠三角与更多按钮热区保持可点，标题单行不裁剪 |

实现只引 token / 条款号，不写死像素；token 缺失时按上表数值回落。

### 7.3 审美判据（L3，人工裁决，不机检）

来源：`explorations/ui-philosophy/ui-design-philosophy.md` §六检验清单（该文其余数值已作废，仅此清单回收）。每个视觉决策过一遍：

- 能删吗？删掉会影响核心功能吗？
- 能合并吗？能不能和其他入口合并？
- 默认出现吗？用户需要时它在那里吗？
- 能直觉发现吗？不看书能不能找到？
- 能一键完成吗？操作路径 = 1？
- 提醒打扰吗？不打扰，除非出错。
- 心智模型一致吗？和浏览器 / 系统习惯一致吗？

### 7.4 页签名信息窗宽度（`--tab-info-width`）

页签名悬停信息窗的固定宽度，取 token `--tab-info-width`；组件只引变量名，不写死像素。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--tab-info-width` | 256px | 页签名信息窗固定宽度（窄窗按 `100vw - 16px` 钳制） |

旧值 320px 自本条款起作废，不得再使用。

### 7.5 页签最大宽度上限与同比例收缩（`--tab-max-width`）

多页签在页签条内弹性伸缩；页签**不伸展**（`flex: 0 1 auto`），宽度按内容自适应，上限 `--tab-max-width`；短名按实际内容宽度、长名在最大宽度内以省略号收尾。**窗格变窄时全部页签按可用宽度同比例收缩（`flex-shrink` + `min-width: 0`），不设内容保底、不先截断到保底再滚动**（跨引擎一致）。页签条 `overflow-x: auto` 仅作极端兜底。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--tab-min-width` | 96px | **已退役**：不再作为收缩下限（保留 token 定义仅作历史注释，组件不引用） |
| `--tab-max-width` | `var(--tab-info-width)`（256px） | 页签最大宽度上限；页签不伸展，超出以省略号收尾 |
| `--tab-strip-tail` | 24px | 页签条尾部保留的空白区；承载空白处拖窗与双击切全屏，不随页签伸缩吃掉 |

取值依据：页签内容最小可读宽度 = 左右内距 20px（`px-2.5`）+ 类型图标 20px（18px 图标 + 2px 右间距）+ 标题两侧间隙 12px（`gap-1.5` × 2）+ 关闭钮约 16px + 标题最短可读约 28px（12px 字号下 2–3 个中文字）≈ 96px。`--tab-min-width` 的 96px 保底自本条款起退役：收缩改由 `flex-shrink` 同比例分配（每项收缩量 ∝ 内容宽），不设保底，避免长名缩到保底即停、短名完全不缩。

本条款取代旧「页签标题最大显示宽度 120px」口径；120px 固定上限仍退役，现以 `--tab-max-width`（引用 `--tab-info-width`，256px）作为**弹性上限**重新存在——页签不伸展，宽度按内容自适应并被该上限钳制（见 [decisions.md](./decisions.md) 最新行）。

### 7.6 属性面板日期选择器密度（`--dpb-cal-*`）

日期与日期时间共用同一自绘面板；数值只在此定义一次，组件与样式引用 token。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--dpb-cal-width` | 300px | **legacy**：不再驱动面板宽度；面板宽由内容决定（#2293） |
| `--dpb-cal-cell` | 32px | 月历格与月/年视图单元格边长；保证可稳定点击 |
| `--dpb-cal-nav` | 28px | 上一月/下一月按钮边长（时分步进按钮改竖排 14×13，见 decisions 2026-11-21） |
| `--dpb-cal-gap` | 8px | 年月标题、翻页按钮、月/年网格与底部行之间的间距（取 §3 `--space-8`） |
| `--dpb-cal-wheels` | 76px | 日期时间面板右侧时/分滚轮列宽；面板总宽 = 日历列 + 滚轮列 + 间距；日期面板不含本列 |
| `--dpb-cal-wheel-h` | `calc(--dpb-cal-cell * 7 + 66px)` | 时分滚轮高度；底缘与 footer 按钮底缘对齐（doc-property-feedback-1208 / #2293） |

交互约定：标题的「年」「月」为可点按钮，分别进入年列表与月网格；月/年网格各 12 格；底部提供「今天」。面板宽度取代旧 `min-width: 248px`，格子取代旧 24px。日期时间值区的时分选择 SHALL 使用滚轮列（滚动吸附、选中行高亮），SHALL NOT 使用文本框 + 上下箭头。

### 7.7 Chrome 显隐三档与热区（熟练模式）

`paneMode` 三档与可见性规则。范围内常驻 chrome = 顶栏 `.app-chrome`、底部 `.app-status-bar`、阅读轨 `.rail-root`、栏目头动作按钮 `.pane-actions`、悬停预览（`FloatingPreviewList` / `previewSettings`）：

| 规范值 | 可见性 |
|---|---|
| `simple` | 范围内 chrome 恒显：顶栏、状态栏、阅读轨恒显，栏目头按钮恒显；悬停预览仍受用户预览开关约束 |
| `standard` | 顶栏常显；状态栏默认隐藏，底部热区唤出；阅读轨按自身状态（折叠 + 左缘悬停唤出）；栏目头按钮仅 hover 显现；悬停预览按用户开关 |
| `hardcore` | 顶栏、状态栏、阅读轨全部隐藏，无热区（左缘不唤出阅读轨、hover 不唤出栏目头按钮）；仅 `Cmd+Shift+U` 临时一并显现，栏目头按钮仅在临时显现期显现；悬停预览不受档位门控 |

热区基准高度默认 `--space-16`（16px），顶部与底部同档；可调范围为 [12, 24]。hardcore SHALL NOT 提供热区；SHALL 提供 `Cmd+Shift+U` 临时一并显现全部范围内 chrome，显现后无操作超时（默认 3000ms，可调范围 [1000, 10000]，0 仅非 hardcore 行允许）或按 Esc SHALL 一并收起；并 SHALL 保留一条顶部提示线（默认 **1px**，可调范围 [0, 2]），颜色取既有边框 token（--app-border）。热区高度 / 临时显现时长 / 提示线厚度作为数据面 `pane-modes` 暴露（DS-11），机制不变，仅参数值可由用户 / AI 在边界内调整；默认值逐字保留，重置（`items:null`）后回到上述默认。

交互触发的浮层（选区胶囊、AI 气泡、撤销条、捕获浮层、命令面板、快捷键帮助、右键菜单）SHALL NOT 被 `paneMode` 隐藏，仍按既有动作 / 快捷键出现。悬停预览 SHALL NOT 因档位被门控，三档均受用户预览开关约束。

阅读模式（`readingMode`）SHALL 优先于 `paneMode`：沉浸态下 chrome 显隐遵循沉浸规则，`paneMode` 不覆盖。切换 `paneMode` SHALL NOT 重建编辑器（EditorView 实例与编辑态保留）。

### 7.8 语义色对比度阈值（机检）

语义色对的 WCAG 对比度下限，按主题（`:root` / `.dark` / `.warm`）逐一断言，由 `scripts/check-tokens.mjs` 的 C 项机检：

| 语义对 | 下限 |
|---|---|
| ink-1（`--app-text-strong`）on `--app-bg` | 7 |
| 正文（`--app-text-2`）on `--app-bg` | 4.5 |
| 次要 / 大字（`--app-text-3`）on `--app-bg` | 3 |
| accent 实底文字（`--app-on-accent`）on `--app-accent-fill` | 4.5 |
| 危险色（danger）on `--app-bg` | 4.5 |

阈值取 WCAG AA 正文 4.5 / 大字 3 / 增强 7 三档。危险色由 `--app-danger` 承载，C 项读该 token、缺失时回落 §6 现值（亮 `#a8402f` / 暗 `#e08b7a`）。status 四组（success / warning / error / info）首期不启用，后续按同一 token 化路径补齐后再开。本表是这些数值的唯一来源，组件与票面引用条款号，不复制数值。

### 7.9 右侧 Agent 边栏尺寸

右侧 Agent 边栏（全局栏，非窗格 leaf）的宽度三值只在此定义一次；组件与样式只引 token 名，不写死像素。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--agent-sidebar-width` | 360px | 右侧 Agent 边栏默认宽度 |
| `--agent-sidebar-min-width` | 280px | 拖拽收缩下限 |
| `--agent-sidebar-max-width` | 560px | 拖拽扩张上限 |

交互约定：分隔线拖拽宽度 SHALL 钳制在 [`--agent-sidebar-min-width`, `--agent-sidebar-max-width`] 区间内；松手后宽度记忆（会话内保留，跨启动恢复）。边栏内边距 / 区块间隔取 §3 间距刻度（`--space-8` / `--space-16`），不另立数值。

### 7.10 数据源文档浏览栏

数据源文档浏览栏（左栏升级为源切换条 + 资料目录树 + 源内搜索）的专属视觉数值只在此定义一次；组件与样式只引 token 名，不写死像素。

| 规范值 | 值 | 用途 |
|---|---|---|
| `--rail-source-bar-height` | 32px | 左栏顶部数据源切换条高度 |
| `--rail-tree-indent` | 16px | 资料目录树每层缩进 |
| `--rail-status-dot` | 6px | 数据源状态点直径 |
| `--rail-auto-show-min-width` | 960px | 窗口内宽 ≥ 该值且有当前 source 或首次进入工作区时默认显示左栏；窄于此自动折叠 |

栏宽沿用既有钉住宽度（默认 280px，范围 240–360，见 `openspec/specs/navigation/spec.md` 阅读空间竖排栏），本条款不重定义数值。

**状态点五态**：`unindexed` 未索引 / `indexing` 索引中 / `ready` 就绪 / `partial_failed` 部分失败 / `archived` 已归档。状态点颜色 SHALL 复用既有语义 token，映射如下，SHALL NOT 新增色 token（与 §6 已知缺口 / §7.8 一致）：

| 状态 | token |
|---|---|
| `unindexed` 未索引 | `--app-text-3` |
| `indexing` 索引中 | `--app-accent` |
| `ready` 就绪 | `--app-text-2` |
| `partial_failed` 部分失败 | `--app-danger` |
| `archived` 已归档 | `--app-text-4` |

### 7.11 查看器加载态（HtmlPreview）

HTML 预览 iframe 加载期间（外链脚本 / 字体阻塞首屏，实测 1~3s）的加载态视觉数值只在此定义一次；组件与样式只引 token 名，不写死像素。

| 规范值 | 值 | 用途 |
|---|---|---|
| spinner 尺寸 | 16px（`--space-8 × 2`） | 加载指示环外径 |
| spinner 边框 | 2px（`--space-2`） | 环宽 |
| spinner 顶色 | `--app-accent` | 环的旋转高亮段 |
| spinner 其余边 | `--app-border` | 环的底色段 |
| 文案字号 | `--fs-12` | 「正在加载 HTML 预览…」 |
| 文案色 | `--app-text-2` | 同上 |
| 间距 | `--space-8` | spinner 与文案之间 |
| 底 | `--app-sunken` | 加载态容器背景 |

**加载态必须可见，不得以纯色块代替**：容器居中呈现 spinner + 文案，并对辅助技术宣告（`role="status"` + `aria-live="polite"`）；iframe `load` 后整体移除。`prefers-reduced-motion: reduce` 时旋转减速，不停旋。

## 8. 明确不做

不为每个像素立法；不做组件模式库；不做动效规范；不做品牌指南；不机检 §7.3 审美判据；§7.8 语义色对比度由 `scripts/check-tokens.mjs` C 项机检；不因本文件重画已定案图标。交互条款（零横线 / 反馈三档 / 禁用而非隐藏 / Esc 只退场）见 [interaction.md](./interaction.md)。

## 9. 变更方式

| 变更性质 | 方式 |
|---|---|
| 某个具体部件的单点裁决（尺寸/形状/边框） | 追加 [decisions.md](./decisions.md) 一行，不改本文件 |
| 刻度级修订（间距/字号/圆角/语义色档位） | supersede：新建本文件新版，旧版标 `status: superseded` + `superseded_by`（`GOVERNANCE.md` §2.3） |
| 发现本文件缺条款（spec gap） | 先补条款再实现；票面报 gap 是健康信号，不是失败 |

<!-- 数值溯源与复现：间距/字号/圆角频次统计于 2026-11-08。
     复现命令（注意必须只传单一 glob；同时传 src/**/*.css 会递归包含 src/styles/*.css 导致数值翻倍）：
     python3 -c "import re,glob,collections;pat=re.compile(r'(?<![\d.])(\d+)px');c=collections.Counter();[c.update(int(m) for m in pat.findall(open(f,encoding='utf-8').read())) for f in glob.glob('src/styles/*.css')];print(sorted(c.items(),key=lambda x:-x[1]))"
     图标规格溯源自 icon-system-v2 §1–§2 与 v3 QA 第一至七轮；语义色逐值誊自 tokens.css。 -->

