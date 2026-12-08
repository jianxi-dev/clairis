# 任务 — doc-property-feedback-1208

> 1 任务 = 1 票；13 个垂直切片，每票独立可演示。实现步骤为嵌套普通 bullet（不带 `[ ]`），仅顶层 13 个 checkbox 计入 C1 对账。
> **数据面**: 规格,存储,校验,桥接,消费,回滚（六栏见 design.md「## 数据面」）。
> **集成 checkpoint**: 票数 13 ≥ 6，按 QG-6 在完成第 4 票与第 8 票各做一次集成 checkpoint（合并到集成分支 → `bash scripts/verify.sh` → `npm run tauri dev` 打开一次 → 记录「用户现在能看到什么」）。

## 1. 模式收口（A 停用 + 固定 B）

- [x] 1.1 A 模式入口移除、面板固定 B 精排双列；用户可见结果：设置页无「显示样式」、标题栏无 L/T 切换，任意旧配置启动均为 B。
  - `SettingsView.tsx`：移除 `settings-doc-property` 下的「显示样式」子块（保留预览态/编辑态/新建默认显隐）。
  - `DocPropertyBar.tsx`：移除 `variantToggle` 定义与渲染；`docPropertyPanel.ts` 的 `applyLoadedPreference` / `setNarrow` 生效形态固定 `"B"`（保留 `preference` / `fallback` / `narrow` 字段）。
  - `useConfig.ts`：停用 `applyPropertyBarConfig` 对 `setVariant` 的调用（`displayStyle` 仍持久化，不迁移）。
  - 验收：单测 + e2e 锁「旧配置启动固定 B」「设置页无显示样式」「标题栏无 L/T 图标」。
  - **接线归属**: 本票自身即接线（面板宿主直接读 store 的 `variant`）。
  - **数据面**: 桥接,消费
  - **ui-surface**: 是

## 2. 类型注册表清理 + 图标

- [x] 2.1 UI 注册表 13 项无复选框、旧 `checkbox` 归一为开关、数字/附件图标可辨；用户可见结果：类型选择区与类型菜单不再出现「复选框」，旧文档的布尔值按开关展示，数字图标一眼可辨、文件字段显示回形针。
  - `propFieldTypes.ts`：删除 `checkbox` 行（13 项）；新增 `normalizePropFieldType()` 把 `checkbox` 归一 `boolean`。
  - `docFieldTypes.ts`：`readDocFieldTypes` 改用归一函数；`propTemplates.ts` 的 `normalizeField` 把 raw type `"checkbox"` → `"boolean"`；`frontmatter.ts` 的 `formatFrontmatterValue` / `validateFieldValue` 保留 `checkbox` 分支（旧值兼容）。
  - `src-tauri/src/config.rs`：两处 `check_enum` 白名单**保留** `"checkbox"`（legacy-only，旧配置可加载）；`src/__tests__/lib/propFieldTypes.test.ts` 对账断言改为精确集合：模板白名单 == 注册表 + `unknown` + legacy `checkbox`；别名白名单 == 注册表 + legacy `checkbox`。
  - `src/ui/icons.ts`：`fieldNumber` 换「123」字形；新增 `attachment` 概念；`PROP_FIELD_TYPES` 的 `file` 行 `icon` 改 `attachment`；`decisions.md` 追加两行。
  - 验收：单测锁「注册表 13 项」「旧 checkbox 覆盖/模板/别称归一为开关」「Rust 白名单精确集合含 legacy checkbox」；e2e 锁数字/附件图标渲染。
  - **接线归属**: `normalizePropFieldType` 由 `docFieldTypes` / `propTemplates` 消费；`attachment` 由注册表 `file` 行消费。
  - **数据面**: 规格,校验,消费
  - **ui-surface**: 是

## 3. 日期/日期时间面板 v3

- [x] 3.1 日期面板删提示、内容宽、footer 按钮对齐首末列、间距减半、滚轮底与 footer 底齐、0↔max 连续循环无空白；用户可见结果：面板更窄更整体，滚轮端点不再出现空白停留。
  - `DocPropertyBar.tsx`：删除 `.dpb-dt-hint` 元素与 `hintActive`；footer 按钮顺序改「清除 | 今天」。
  - `doc-property.css`：`.dpb-dt-cal-col` 改内容宽；`.dpb-dt-main` gap 减半；滚轮高与 footer 底齐；footer 两列对齐首/末列。
  - `DocPropertyBar.tsx` 的 `TimeWheel`：端点克隆项回绕，`commitNearest` 映射真实值。
  - 验收：e2e 锁「无提示」「清除/今天对齐首/末列（≤2px）」「gap 减半」「滚轮底与 footer 底差 ≤1px」「0↔max 循环无空白」。
  - **接线归属**: 本票自身即接线（面板组件内）。
  - **数据面**: 规格
  - **ui-surface**: 是

## 4. 双击稳定 + 提示统一

- [x] 4.1 面板内双击不再逃逸到源码、类型提示只剩一层；用户可见结果：双击多选/普通值区仍停留面板，类型图标只有一种提示文案。
  - `DocPropertyBar.tsx`：`.dpb-panel` 加 `onDoubleClickCapture` 守卫（非输入控件 preventDefault + stopPropagation），覆盖 chip / 值区。
  - 删除 `.dpb-b-type` 外层 `title`，只留内层可交互元素一层。
  - 验收：e2e 锁「双击多选 chip / 普通值区后仍停留面板、源码不可见」「编辑态提示唯一」。
  - **接线归属**: 本票自身即接线（面板宿主）。
  - **数据面**: 无
  - **ui-surface**: 是

## 5. 单选双通道 + 菜单修复

- [ ] 5.1 单选值区可直接键入并保留 ▾ 菜单；用户可见结果：新值不需先造选项，点击 ▾ 仍能打开选项菜单。
  - `DocPropertyBar.tsx` 的 `SelectEditor`：值区改文本输入（Enter / 失焦提交），右侧 ▾ 独立 `onClick` + `stopPropagation` 打开 `OptionMenu`。
  - 验收：单测 + e2e 锁「可键入新值」「菜单可打开并选择」「失焦提交一次」。
  - **接线归属**: 本票自身即接线（值编辑器组件内）。
  - **数据面**: 无
  - **ui-surface**: 是

## 6. 文件/媒体单击录入 + 满格输入

- [ ] 6.1 文件字段单击值区即开选择框、无「添加文件」，四类输入框占满值列；用户可见结果：点一下就能选文件，长内容不再被挤在小框里。
  - `DocPropertyBar.tsx` 的 `FilesEditor`：移除 `.dpb-file-add`；空白值区 / 整行单击调 `pick()`；已有 chip 单击打开、× 移除。
  - `doc-property.css`：`.dpb-input` 对 `array / phone / email / url` 满格（`width: 100%; max-width: none`）；`.dpb-link-input, .dpb-ms-input` 改 `flex: 1 1 auto`。
  - 验收：e2e 锁「单击值区打开选择框（mock 桥）」「无添加文件」「四类输入宽 = 值列宽（≤1px）」。
  - **接线归属**: 本票自身即接线（值编辑器 + 样式）。
  - **数据面**: 无
  - **ui-surface**: 是

## 7. 胶囊滑出 + 高度档

- [ ] 7.1 标签/多选/单选胶囊收高、圆角收小，关闭按钮默认不占位、悬停滑出撑开；用户可见结果：平时没有一排空白，悬停才出现关闭按钮。
  - `doc-property.css`：`.dpb-chip-x, .dpb-tag-x` 默认 `width: 0; overflow: hidden`，hover/focus-within 展开 14px；`.dpb-opt-chip / .dpb-select-value / .dpb-tag` 圆角改 `--radius-8`、padding 收一档；`.dpb-picker-item` 圆角 `--radius-8`。
  - 验收：单测 + e2e 锁「默认关闭按钮宽度 0」「悬停展开到 14px」「胶囊总宽变化」「TagIcon 保留」。
  - **接线归属**: 本票自身即接线（样式 + 既有 DOM）。
  - **数据面**: 规格
  - **ui-surface**: 是

## 8. 预览态多选胶囊

- [ ] 8.1 预览态多选渲染只读彩色胶囊；用户可见结果：预览与编辑态语义一致，多选不再是逗号纯文本。
  - `DocPropertyBar.tsx`：新增 `ReadonlyMultiselectValue`（只读 `.dpb-opt-chip.dpb-hash-color`，无 × / 无拖动）；`ValueView` 的 `multiselect` 分支改用它。
  - 验收：e2e 锁「预览态多选为彩色胶囊、色索引与编辑态一致、无 ×」。
  - **接线归属**: 本票自身即接线（`ValueView` 调用点）。
  - **数据面**: 无
  - **ui-surface**: 是

## 9. dropSlot 移除 + 末尾落点

- [ ] 9.1 「拖入此处添加字段」行消失、末尾拖入仍新增字段；用户可见结果：界面少一行噪音但不丢能力。
  - `DocPropertyBar.tsx`：删除 `dropSlot` JSX 与 `dropSlotHot` 状态；保留行间与末尾落点（`over === fields.length` 分支）。
  - `doc-property.css`：删除 `.dpb-drop-slot*`。
  - 验收：e2e 锁「无 `.dpb-drop-slot`」「拖到末尾仍新增字段并进入改名」。
  - **接线归属**: 本票自身即接线（面板拖拽逻辑）。
  - **数据面**: 无
  - **ui-surface**: 是

## 10. footer 垂直居中

- [ ] 10.1 footer 创建/修改日期保持右对齐且垂直居中；用户可见结果：日期不再贴上缘或下缘。
  - `doc-property.css`：`.dpb-dates` / `.dpb-date` / `.dpb-lock` 垂直居中修正（`align-self: center` + `line-height` 对齐 footer 行高）。
  - 验收：e2e 锁「footer 内容盒中心与日期盒中心差 ≤1px」。
  - **接线归属**: 本票自身即接线（样式）。
  - **数据面**: 无
  - **ui-surface**: 是

## 11. 托管日期文件元信息唯一来源

- [ ] 11.1 缺失日期只用文件元信息，birthtime 不可用不显示不写；用户可见结果：不再把「打开时间」或相同的两个值伪装成文档日期。
  - `src-tauri/src/commands/directory.rs`：`FileInfo.created` 改 `Option<u64>`（不再 `unwrap_or(modified)`）。
  - `src/lib/fileInfo.ts`：`created` 不再 `?? modified`；`DocPropertyBar` 的 `fileTimes.created` 为 null 时不渲染 created。
  - `managedDatesOnSave.ts` + `App.tsx`：`createdSec: number | null`，null 时不写 created。
  - 验收：单测 + e2e 锁「birthtime 缺失不显示 created、首存不写 created」「updated 用 mtime」。
  - **接线归属**: `managedDatesOnSave` 由 `App.tsx` 调用点接线；`fileInfo` 由面板消费。
  - **数据面**: 无
  - **ui-surface**: 是

## 12. 标题同步 + 不自动加 title

- [ ] 12.1 不自动加 `title`、空标题保留文件名、四条路径同步；用户可见结果：加 `title` 后页签名立即同步，空标题不再显示「未命名」。
  - `src/lib/frontmatter.ts`：`newDocFrontmatter` 不写 `title` 键。
  - `src/stores/index.ts`：`setTabTitle` 空值保留文件名；抽 `syncTitleField`，`renameTab` / `setTabTitle` 共用。
  - `DocPropertyBar.tsx`：`handleCommitField` 提交 title 时调 `syncTitleField`；`titleView.display` 空值显示文件名。
  - 验收：单测 + e2e 锁「新建无 title」「空 title 保留文件名」「四条路径同步正确」。
  - **接线归属**: `syncTitleField` 由面板提交链路接线。
  - **数据面**: 无
  - **ui-surface**: 是

## 13. 标签自动键 + 收尾验证

- [ ] 13.1 添加标签类型自动命名 `tags`，收尾四道机检全绿；用户可见结果：标签行马上可用，不用先改名。
  - `DocPropertyBar.tsx`：`insertField` 增 `preferredKey`；选择区 / 拖入 `tags` 类型时传 `"tags"`，键名 `uniqueKey("tags", keys)`，跳过改名态。
  - 验收：单测 + e2e 锁「添加标签自动 `tags`」「占用时 `tags-2`」；`openspec validate --strict`、`cw-data-surface.sh new`、`cw-conformance.sh verify` 全绿。
  - **接线归属**: 本票自身即接线（`insertField` 调用点）。
  - **数据面**: 无
  - **ui-surface**: 是
