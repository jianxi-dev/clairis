## Why

文档属性面板已具备 8 类类型、别称识别、属性模板与嵌入正文，但对齐 Notion 的录入体验仍有三类结构性缺口：

1. **类型覆盖不足**：标签、复选框、开关、网址、文件和媒体、电话、电子邮件缺失；单选/多选没有稳定配色。
2. **添加入口错位**：当前「添加字段」是锚定浮层菜单，难连续添加，且与字段落点脱节。
3. **实测交互缺陷**：预览态无折叠按钮；B 模式标签/列表/多选只有局部区域可点出输入框；日期时间面板滚轮过短、不循环、点面板后 Esc 失效、输入框拥挤；footer「N 个字段」干扰且日期未垂直居中；无 frontmatter 的文档属性块在预览态脱离正文；缺失 `created` / `updated` 时不回填。

研究文档 `docs/research/frontmatter-value-analysis.md` §5.1 从**查询价值**视角给出「更多字段类型：不做」。本 change 是**录入/展示体验**视角的产品裁定：类型扩展做，但 YAML 存储模型、查询层、受控词表、vault 级字段定义均不动。类型只作为编辑器注解，落到既有 `string / number / boolean / string[]`，因此 P-9 无损写回与外部文件兼容不变。

## What Changes

- **字段类型 8 → 13 + 保留列表**：新增标签、复选框、开关、网址、文件和媒体、电话、电子邮件；单选/多选值按名称稳定哈希配色；保留「列表（`[[文档链接`）」。建立单一类型注册表，前端与 Rust 白名单同步。
- **添加字段改为内联选择区**：渲染在属性卡片内、字段行之上（与选中操作条同一横向带），14 项分组、点击追加到末尾、拖拽插入落点、可关闭；页签右键「添加字段」打开同一区块。
- **文件和媒体**：单击直接弹系统文件选择框，值存字符串数组（相对库路径）；不做附件复制与缩略图。列表仍为文档链接。
- **日期时间面板**：滚轮加高为竖胶囊、支持 23↔00 / 59↔00 循环、顶部 ‹ › 与日历左右列对齐、点击面板后 Esc 仍可关闭、输入框加宽；底部提示保留全文，仅「点击外部保存」短语触发显现。
- **预览态**：A/B 折叠按钮常显且可折叠；无 frontmatter 的文档属性块作为预览内容流首块嵌入，不再退回固定宿主。
- **B 模式值区**：标签 / 列表 / 多选的值区填满整列，点击任意空白进入录入。
- **footer**：暂不渲染「N 个字段」计数；托管日期下移并在 footer 内垂直居中。
- **托管日期**：缺失 `created` / `updated` 时按文件元信息回退展示（创建时间取 birthtime，不可用回落 modified；更新取 modified）；首次保存时写回 frontmatter。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：P-1（预览折叠、无 frontmatter 预览嵌入）、P-3（十三类 + 列表、选择/多选配色、文件选择）、P-10（footer 计数移除与日期对齐）、`添加字段控件区`（内联选择区、字段之上、14 项）、`托管日期只读展示`（元信息回退与首次保存写回、计数移除）、`控件悬停显隐与折叠淡出`（预览折叠常显）；新增「值区整列可点」「日期时间面板 v2」「选项值稳定哈希配色」三条 requirement。

## Impact

- 前端：`src/lib/frontmatter.ts`（类型枚举 / 校验 / 格式化）、新增 `src/lib/propFieldTypes.ts`（类型注册表）、`src/lib/docFieldTypes.ts`、`src/components/Content/DocPropertyBar.tsx`、`src/components/Content/ContentArea.tsx`、`src/components/SettingsView.tsx`、`src/ui/icons.ts`、`src/styles/doc-property.css`。
- 后端：`src-tauri/src/commands/directory.rs`（`FileInfo` 增 `created`）、`src-tauri/src/config.rs`（两处类型白名单）。
- 设计系统：`docs/design/system/spec.md` §2.3 补新类型图标条款、§7.x 补选择区与时分胶囊 token；`docs/design/system/decisions.md` 追加台账行。
- 测试：`src/__tests__/frontmatter.test.ts`、`src/__tests__/components/Content/DocPropertyBar.test.tsx`、`src/__tests__/config/propertyBar.test.ts`、e2e `doc-property-panel` / `datetime` / `preview` 相关用例。
- 无新增外部依赖；无数据库迁移；无 API key / 权限变更（文件选择复用既有 dialog 能力）。
