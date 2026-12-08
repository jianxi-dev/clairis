## Why

文档属性面板（B 精排双列）在 2026-12-08 实测（#2286）暴露一批体验与正确性问题：日期面板底部提示与几何不齐、时分滚轮端点空白；双击值区/多选 chip 会把面板切成 YAML 源码；单选菜单打不开且无法录入；数字图标不可辨；四类输入框不占满值列；文件字段保留「添加文件」且入口是双击；类型 pill 过高过圆；标签/多选关闭按钮长期占位；三种类型提示并存；预览态多选退化为纯文本；缺日期文档回退值像「打开时间」且两值相同；加 `title` 后页签名显示「未命名」。同时 A 一行条模式暂不启用，需要撤掉设置项与切换入口。

用户希望 B 成为唯一形态，面板更紧凑、提示更一致，字段录入「点一下就能写」，并且所有回退/同步值都能解释来源。

## What Changes

- **模式收口**：移除设置页「显示样式」区块与标题栏 L/T 切换；面板固定 B 精排双列。`docPropertyVariant` / `displayStyle` 存储字段保留，A 渲染代码暂留但不再有入口。
- **字段类型注册表**：从 `PROP_FIELD_TYPES` 移除 `checkbox`，UI 类型总数变为 12 类 + 列表 = 13 项；选择区、类型菜单、设置页模板类型下拉全部由注册表派生；旧路径级覆盖、旧 `propTemplates` / `propAliasMap` 配置中的 `checkbox` 读取时归一到 `boolean`（开关）；Rust 两处 `check_enum` 白名单**保留** `checkbox` 为 legacy 兼容值（旧配置仍可加载，不校验失败）；既有 `true/false` 值继续按开关展示，不新增迁移写回。
- **单选双通道**：值区支持直接键入并提交（Enter / 失焦），同时保留右侧 ▾ 打开选项菜单；修复点击值区菜单打不开；键入值写回字符串，不受选项聚合限制。
- **文件/媒体**：移除「添加文件」按钮；单击值区（空白或整行）打开系统文件选择框；已有 file chip 单击仍打开文件、× 仍移除；类型图标改为新增 `attachment`（回形针）概念，经 `src/ui/icons.ts` 注册表渲染。
- **输入宽度**：列表、电话、电子邮件、网址在编辑态的输入框占满值列（`width: 100%`）。
- **日期面板 v3**：删除底部提示与其 hover/focus 逻辑；面板宽度改为内容宽（去掉固定 300px）；footer 按钮顺序改为「清除 | 今天」，分别与月历首/末列对齐；日历-时分 gap 减半；滚轮高度增至与 footer 按钮底对齐；滚轮两端连续循环（端点前后补克隆项或等价回绕），滚动过程中不出现空白带；键盘 Tab / Enter / Esc 行为保持。
- **双击稳定**：在属性面板宿主层拦截非输入控件的 `dblclick` 默认行为与选区逃逸；多选 chip 的 `pointerdown` 拖动区同时纳入守卫；`frontmatterHide` 的「选区命中块 → 显示源码」保留给源码模式 / 显式源码操作，不因面板内双击触发。
- **胶囊**：类型 picker pill 高度收至字段胶囊档、圆角由 `--radius-full` 改为 `--radius-8`；标签/多选/单选 pill 高度收一档；`.dpb-tag-x` 与多选 `.dpb-chip-x` 改为默认宽度 0 + `overflow: hidden`，hover / focus-within 展开到可点宽度；标签前 `TagIcon` 保留。
- **预览多选**：新增只读多选胶囊渲染（无 ×、无拖动、按名稳定着色），预览态与标签/单选一致；空值仍空白。
- **落点**：删除 `dropSlot` 虚线行与文案；类型拖拽仍支持行间落点与字段区末尾落点，末尾落点由最后一行下方区域承担。
- **footer**：`.dpb-dates` 保持右对齐，修正垂直居中（盒中心差 ≤1px）。
- **托管日期**：`created` 只取文件 birthtime，`updated` 只取文件 mtime；birthtime 不可用时不渲染 created、首存也不写 created，不再用 modified 冒充 created；打开时仍只读、不写回；首存只补实际可得的缺失键。
- **标题**：不自动添加 `title`；空 `title` 时页签名保留当前文件名；新增 / 改名 / 提交 `title` / 外部 frontmatter 变化后统一走同一同步函数；重命名页签时若存在标题字段则写回，保持双向同步且避免回写循环。
- **标签字段**：通过选择区添加 `tags` 类型时，字段键自动使用 `tags`（已被占用则 `tags-2`、`tags-3`…），直接进入标签行，不进入 `new-field` 改名态。
- **数字图标**：替换 `fieldNumber` 的 path 为直白的「123」字形（24×24、1.7 描边、≤6 笔画）。
- **提示统一**：移除外层 `.dpb-b-type` 的 `title`；只保留实际可交互元素的一层 `title`（编辑态「开关（点击选择类型）」，只读态「开关」）；`TooltipLayer` 不得对同一控件叠加第二层提示。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：P-1（双击稳定）、P-2（单态 B）、P-3（类型系统 / 单选 / 复选框 / 文件 / 胶囊 / 提示）、P-10（footer 垂直居中、单态 B）、添加字段控件区（dropSlot 移除、标签自动键）、托管日期只读展示（文件元信息唯一来源）、AB 形态切换入口与窄窗自适应（入口停用）、值区整列可点（输入满格）、日期时间面板 v2（面板 v3）、选项值稳定哈希配色（预览多选胶囊）。

## Impact

- 前端：`src/components/Content/DocPropertyBar.tsx`、`src/components/Content/ContentArea.tsx`、`src/components/SettingsView.tsx`、`src/stores/docPropertyPanel.ts`、`src/stores/index.ts`、`src/lib/propFieldTypes.ts`、`src/lib/docFieldTypes.ts`、`src/lib/managedDatesOnSave.ts`、`src/lib/fileInfo.ts`、`src/lib/frontmatter.ts`、`src/editors/decorations/frontmatterHide.ts`、`src/ui/icons.ts`、`src/styles/doc-property.css`。
- 后端：`src-tauri/src/commands/directory.rs`（`get_file_info` 的 `created` 不再回落 `modified`，改为可空）。
- 设计系统：`docs/design/system/decisions.md` 追加单点裁决（数字图标、picker 圆角/高度、日期面板宽度/间距/滚轮高、attachment 概念）。
- 测试：`src/__tests__/components/Content/DocPropertyBar.test.tsx`、`src/__tests__/managedDatesOnSave.test.ts`、`src/__tests__/lib/propFieldTypes.test.ts`（注册表对账）、`e2e/doc-property-panel.spec.ts` 及新增用例。
- 无新增外部依赖；无数据库迁移；触及配置字段（`docPropertyVariant` / `displayStyle` 语义停用但存储保留）与图标注册表、字段类型注册表，属数据面，六栏表见 design.md。
