# doc-property-feedback-1208 需求四要素

> 规格真相源：GitHub spec issue #2286（`[spec][change=doc-property-feedback-1208] 文档属性反馈 2026-12-08：面板/字段/日期/胶囊 v3`）。
> 输入对账：见同目录 `input-alignment.md`（七列对账表 + 用户确认行）。

## What

按 6 个切片收口文档属性面板（B 精排双列）的一批体验与正确性问题，并停用 A 一行条模式：

1. **模式收口**：移除设置页「显示样式」区块与标题栏 L/T 切换，面板固定 B；`docPropertyVariant` / `displayStyle` 存储保留，A 渲染代码暂留但无入口。
2. **字段类型与录入**：取消「复选框」类型（旧 `checkbox` 覆盖归一 `boolean`，旧布尔值仍按开关展示）；单选改为「可直接键入 + 选项菜单」双通道并修菜单打不开；文件/媒体改为单击值区打开系统选择框、移除「添加文件」；列表/电话/邮件/网址输入框占满值列；数字图标换为直白的「123」字形；字段类型提示只保留一层。
3. **日期面板 v3**：删除底部提示；面板按内容收窄；footer「清除 / 今天」分别对齐月历首/末列；日历与时分滚轮间距减半；滚轮高度下延到与 footer 按钮底齐；0↔最大值连续循环，端点无空白。
4. **交互稳定性**：面板内双击不再逃逸到 CM6、不再把 frontmatter 块纳入选区而撤掉隐藏装饰；源码只在源码模式或显式源码入口出现；三种字段类型提示统一为一层。
5. **胶囊与预览**：类型 pill、标签/多选/单选胶囊统一收高；标签/多选关闭按钮改为悬停滑出、默认不预留宽度；预览态多选渲染只读彩色胶囊；移除「拖入此处添加字段」空行但保留末尾拖入能力。
6. **footer / 元信息 / 标题**：footer 创建/修改日期保持右对齐并修正垂直居中；缺失日期只用文件元信息（created=birthtime，updated=mtime），birthtime 不可用则不显示/不写；不自动添加 `title`，空标题保留文件名，补齐标题与页签名的同步触发面；添加标签类型时字段键自动为 `tags`。

## Why

- 2026-12-08 实测（#2286）暴露：日期面板底部提示与几何不齐、时分滚轮端点空白；双击值区/多选 chip 会把面板切成 YAML 源码；单选菜单打不开且无法录入；数字图标不可辨；四类输入框不占满值列；文件字段保留「添加文件」且入口是双击；类型 pill 过高过圆；标签/多选关闭按钮长期占位；三种类型提示并存；预览态多选退化为纯文本；缺日期文档回退值像「打开时间」且两值相同；加 `title` 后页签名显示「未命名」。
- A 一行条模式暂不启用（用户裁定），需撤掉设置项与切换入口，但保留存储字段与渲染代码以便未来恢复。
- 目标：B 成为唯一形态，面板更紧凑、提示更一致，字段录入「点一下就能写」，所有回退/同步值都能解释来源。

## Scope

- `src/components/Content/DocPropertyBar.tsx`：模式入口、日期面板、单选/文件/胶囊/预览多选/dropSlot/footer/标题同步/标签自动键。
- `src/stores/docPropertyPanel.ts`：固定生效形态 B（保留 `preference` / `fallback` / `variant` / `narrow` 字段）。
- `src/stores/index.ts`：`setTabTitle` 空值保留文件名；`renameTab` 与标题字段双向同步；`newDocFrontmatter` 不再自动写 `title`。
- `src/lib/propFieldTypes.ts` / `src/lib/docFieldTypes.ts` / `src/lib/propTemplates.ts`：UI 注册表移除 `checkbox`（12 类 + 列表 = 13 项）；旧 `checkbox` 覆盖 / 模板 / 别称读取时归一 `boolean`。`src-tauri/src/config.rs` 两处 `check_enum` 白名单**保留** `checkbox` 为 legacy 兼容值（旧配置可加载），`src/__tests__/lib/propFieldTypes.test.ts` 以「注册表 + legacy `checkbox`」精确集对账。
- `src/lib/managedDatesOnSave.ts` + `src/lib/fileInfo.ts` + `src-tauri/src/commands/directory.rs`：文件元信息只回 birthtime / mtime，birthtime 不可用不显示不写。
- `src/editors/decorations/frontmatterHide.ts` + `src/components/Content/ContentArea.tsx`：面板内双击不触发选区逃逸与源码显示。
- `src/components/SettingsView.tsx`：移除「显示样式」区块。
- `src/ui/icons.ts` + `docs/design/system/decisions.md`：`fieldNumber` 换「123」字形；新增 `attachment` 概念。
- `src/styles/doc-property.css`：日期面板几何、picker/胶囊高度与圆角、关闭按钮滑出、footer 居中、输入宽度。
- 测试：`src/__tests__/components/Content/DocPropertyBar.test.tsx`、`src/__tests__/managedDatesOnSave.test.ts`、`e2e/doc-property-panel.spec.ts` 及新增用例。

## Non-goals

- A 一行条模式恢复与重新启用（本批只移除入口，代码暂留）。
- 用 git 首次/最后提交日期作为 created/updated 来源。
- 「复选框」类型以复选组形式回归（本批取消；未来若恢复需另立迁移票）。
- 文件附件复制、缩略图、媒体预览（维持只存路径/URL）。
- 面板整体重设计、主题色重做、字段类型新增。
- 非 macOS 平台的字体/滚动差异专项优化。

## 需求输入包（L-1 契约门）

| 契约 | 内容 |
|---|---|
| 来源可追溯 | spec issue #2286 正文（Problem/Solution/User Stories/Implementation Decisions/Out of Scope）+ 其首评七列对账表（含 `确认：` 行）；每条反馈编号（#1–#15、A）可在对账表回指。 |
| 空白显式化 | 无阻断性空白；对账表中所有歧义点均已在「处置」列给出默认并为用户确认（如 #3 选 B、#5 单击、#9 取消复选框、#11 垂直居中、#14 只用文件元信息、#15 不自动加 title）。无 `open-question`。 |
| 一手证据 | 用户 2026-12-08 实测原话；7 张原始截图（单选多选复选样式、字段类型样式及标签窗口、日期时间窗口时间选择、双击录入行显示源码、录入框宽度、插入字段后的信息提示、预览态多选）；现行实现代码（`origin/main`）。 |
| 冲突显式 | 见 design.md「规格冲突与 delta 处置」：P-2 两态切换、P-3 提示默认隐藏 / 单选禁自由文本 / 复选框布尔 / 文件单击 / 胶囊占位、P-10 footer 垂直居中与 A/B 双态、托管日期 created 回落 modified、AB 切换入口 requirement，均在本 change delta 中 MODIFIED。 |
| 验收锚点 | `openspec/changes/doc-property-feedback-1208/anchors.md`（R-1..R-16，含具体期望值与来源）；机读层 `conformance.json` + `conformance.lock`。 |
