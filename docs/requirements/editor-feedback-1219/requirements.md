# editor-feedback-1219 需求四要素

- spec issue: #2875（https://github.com/jianxi-dev/clairis/issues/2875）；正文与 `## 输入对账`（14 行，确认：全按默认）见 `spec-issue.md`。
- 输入源：用户 2026-12-19 批阅反馈 11 条（14 对账行：7 缺陷走缺陷线、7 需求/优化由本 change 承载）。
- 回归样本：`/Users/mason/Desktop/中汽系统搭建情况对称1110.repaired.md`（同道附件目录 `Desktop/assets/`）。
- 验收锚点：`openspec/changes/editor-feedback-1219/anchors.md`（R-1..R-7）。
- 对账确认：`确认：全按默认`（已固化在 spec issue #2875 `## 输入对账` 段）。

## What（做什么）

1. **文档属性：恢复「单选」字段入口**——「添加字段」选择区与修改字段类型菜单重新列出「单选」，位置排在「开关」之前（与注册表原序一致），沿用既有 `select` 类型与存储，不新增字段形态。
2. **文档属性：标题栏高度减半**——B 精排双列形态标题栏（`.dpb-b-head`）高度减至现状约一半（新增设计 token `--dpb-head-height`，现状实测约 36px → 目标约 18px，容差 ±2px）；折叠三角与更多按钮热区保持可点，A 一行条形态不变。
3. **表格：编辑态上方不占额外空间**——`.cm-table-wrap` 顶部不再为行列插入 pin 预留布局空白（顶部 padding 归零）；pin 仍以溢出定位显示在表格上边框外且可命中；同时核对隐藏的列宽注释行不再额外占行高。
4. **引用块：默认宽度与正文一致**——编辑态 `.cm-quote-container` 与预览态 `blockquote` 默认外沿宽度与正文文字列同宽（`--type-measure`），不再叠加 `+2em + 2px` 外扩补偿；内边距在卡片内收敛，左右缘与正文对齐。
5. **格头菜单收编**——各窗格格头不再单独显示「预览/编辑切换」与「关闭此格」按钮，二者收进格头「更多（⋯）」菜单；动作走既有格头菜单数据面 `menus`（`menus.default.json` 的 `pane-header` 组），全屏图标仍留在格头。
6. **页签条：取消页签间距**——相邻页签间距由 32px 改为 0（页签内边距、图标与标题间距保留），并同步 navigation 规格与 e2e 间距断言。
7. **跨格式粘贴规范化**——从富文本来源（Word/网页等）粘贴文字到各类文档时按目标文档格式落地：MD 编辑态转为合法 Markdown（或纯文本降级），HTML 可视化编辑保留安全 HTML 子集，表格单元格与属性字段为纯文本；不卡住、不外露原始格式符号（如 `<u style=…>`、`<span>` 标记）。

## Why（为什么）

- 「单选」入口此前按 #2338/#2447 隐藏，但用户需要把单选作为常用字段类型（排在开关前）；主规格 P-3 的隐藏条款与用户本次要求相反，需按流程以 spec delta 反向修订。
- 文档属性标题栏过高、表格顶部 28px 预留与表格上方空白叠加、引用块默认外扩 2em，都来自既往「补偿式」布局口径，用户明确要求回归紧凑/同宽。
- 格头按钮多且分散，关闭与模式切换收进更多菜单可降低误触；页签 32px 间距在实际多页签场景过宽。
- 跨格式粘贴会把源格式（HTML/富文本标记）带进目标文档或导致卡顿，需要按目标面统一清洗与转换。

## Scope（范围）

- 文档属性：`src/components/Content/DocPropertyBar.tsx`、`src/styles/doc-property.css`、`src/styles/tokens.css`、`docs/design/system/spec.md`、`docs/design/system/decisions.md`。
- 表格/引用/粘贴：`src/styles/editor.css`、`src/styles/reader.css`、`src/editors/decorations/table.ts`、`src/components/Content/ContentArea.tsx`、`src/components/Content/HtmlVisualEditor.tsx`、新增粘贴规范化纯函数模块、表格单元格粘贴路径。
- 导航：`src/components/TabBar.tsx`、`src/components/Content/PaneTreeView.tsx`、`src/lib/paneHeaderMenu.ts`、`src-tauri/src/resources/menus.default.json`、`src-tauri/src/surfaces.rs`（菜单 action 白名单）、`e2e/mocks/tauri-mock.js`、`e2e/` 相关用例。
- 制品：`openspec/changes/editor-feedback-1219/**`、`docs/requirements/editor-feedback-1219/**`、`e2e/**`、`src/__tests__/**`。

## Non-goals（不做什么）

- 不改图片/视频六点手柄锚点与顶部对齐口径（E-17 不动）。
- 不重写文档属性字段类型体系与存储形态（仅恢复「单选」入口与排序）。
- 不重做表格行列插入 pin 形态与列宽拖拽交互（只去掉顶部占位并保命中回归）。
- 不改页签右键菜单与页签迁移四向子菜单；不改分栏窗格全屏按钮位置。
- 跨格式粘贴不做 OCR 或完整富文本还原（公式/复杂样式降级为纯文本，不引入新依赖）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 一手证据（来源可追溯）

| 证据 | 位置 | 观察 |
|---|---|---|
| 单选入口被过滤 | `src/components/Content/DocPropertyBar.tsx:220-224`、`4814-4817` | `PICKABLE_TYPES` 过滤 `select`；注册表 `propFieldTypes.ts:38` 已有 `select`（标签→单选→多选→开关） |
| 标题栏现状 | `src/styles/doc-property.css:356-366` | `.dpb-b-head { padding: 7px 12px }` + 22px 级工具按钮 → 约 36px 高；`docs/design/system/spec.md §7.2` 无标题栏高度 token |
| 表格顶部预留 | `src/styles/editor.css:2831-2847` | `.cm-table-wrap { padding: 28px 0 12px; margin: 0.35em auto }` |
| 引用外扩补偿 | `src/styles/editor.css:896-908`、`src/styles/reader.css:703-711` | `.cm-quote-container` / `blockquote` `max-width: calc(var(--type-measure) + 2em + 2px)` |
| 格头按钮与菜单 | `src/components/Content/PaneTreeView.tsx:786-1000`、`src-tauri/src/resources/menus.default.json:1-10` | 模式切换与关闭按钮在格头；`pane-header` 组 7 项（不含关闭/模式切换） |
| 页签间距 | `src/components/TabBar.tsx:768`、`openspec/specs/navigation/spec.md:107` | `.tab-strip gap-8`（32px）与规格「相邻页签间距 32px」 |
| 粘贴现状 | `src/components/Content/ContentArea.tsx:177-232`、`src/editors/decorations/table.ts:2383-2402` | `handlePaste` 只处理图片，文本走 CM6 默认 `text/plain`；表格单元格粘贴未清洗 HTML/富文本标记 |
| 规格冲突 | `openspec/specs/doc-property-panel/spec.md:129`、`editing/spec.md:249`、`navigation/spec.md:107,111` | P-3 隐藏单选、E-8 引用 `+2em+2px`、navigation 32px 间距与格头按钮集均与本批方向相反（本 change delta 反向修订） |

## 冲突与空白（显式化）

- 单选：P-3 原文禁止列出单选（#2338/#2447）；本 change delta 修订 P-3 并改写相关场景（既有单选字段仍可用不变）。
- 引用宽度：E-8 原文 `calc(--type-measure + 2em + 2px)`；本 change delta 改为同宽并注明与 OPEN #893（E-23 块宽度统一）的关系：本票仅改引用块默认宽度，不扩散到其他块型。
- 页签间距与格头：navigation「页签条与格头」条款同时修订（32px→0；模式/关闭按钮入菜单、菜单项集更新）；application-shell G-6 若含相同表述在 sync 后复核。
- 数据面：格头菜单项进 `menus.default.json`，需六栏表与 `surfaces.rs` 菜单 action 白名单同步；设计见 `openspec/changes/editor-feedback-1219/design.md` `## 数据面`。
- 视觉数值：标题栏高度 token 需先写入 `docs/design/system/spec.md §7.2` 并在 `docs/design/system/decisions.md` 追加台账一行，再在实现引用。
