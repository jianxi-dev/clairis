# 设计 — editor-feedback-1219

spec issue: #2875；输入对账（七列）已固化在该 issue `## 输入对账` 段（14 行，确认：全按默认）。

## 决策

### D1 文档属性：恢复「单选」字段入口（对账 #6c）

现状 `DocPropertyBar.tsx:220-224` 的 `PICKABLE_TYPES` 从注册表过滤掉 `select`（#2338/#2447 决策）；注册表 `src/lib/propFieldTypes.ts:38` 已有 `select`（标签 → 单选 → 多选 → 开关），存量单选字段的编辑/渲染链路完整保留。

修复：移除 `PICKABLE_TYPES` 过滤（或改为 `PROP_FIELD_TYPE_IDS`），新增字段选择区与修改类型菜单统一从注册表取全量 13 项，顺序保持注册表原序——「单选」已排在「开关」之前。同步修订 `doc-property-panel` P-3（把「修改类型菜单 SHALL NOT 列出单选」改为「SHALL 列出单选且排在开关之前」、场景「修改类型菜单隐藏单选」改写为「修改类型菜单含单选且在开关前」、项数 12→13）；更新既有断言「无单选」的 e2e / 单测（`e2e/doc-property-panel.spec.ts` 的 #2447/#2338/#2194 等用例与 `DocPropertyBar.test.tsx`「12 项平铺选择区（无单选）」）为「13 项含单选」并保留「既有单选字段仍可用」回归。数据面无（无配置/存储形态变化）。

### D2 文档属性：标题栏高度减半（对账 #6d）

现状 `.dpb-b-head { padding: 7px 12px }` + 工具按钮约 22px → 实测约 36px；`docs/design/system/spec.md §7.2` 尚无标题栏高度 token（视觉数值唯一来源，须先补条款）。

修复：在 `docs/design/system/spec.md §7.2` 增加 token `--dpb-head-height: 18px`（现状约 36px 的一半，取偶数值），`docs/design/system/decisions.md` 追加一行台账（append-only）；`src/styles/tokens.css` 定义该 token；`.dpb-b-head` 改用 `height: var(--dpb-head-height); padding: 0 12px; box-sizing: border-box; align-items: center`，折叠三角与更多按钮热区收至不低于 18px 高（图标尺寸不变），标题 `line-height: 1`。A 一行条形态（`.dpb-a-line`）不变。既有双击标题栏折叠（#2719/#2720）与更多菜单交互的 e2e 必须保持通过（点击点仍落在标题行内）。

### D3 编辑态表格顶部不占位（对账 #7）

现状 `.cm-table-wrap { margin: 0.35em auto; padding: 28px 0 12px }` 的顶部 28px 是为行列插入 pin 预留的布局空间（table-interaction-v2 1.1）。pin 本体已 `position: absolute`（`table.ts:4329`），定位在表格上边框外，不依赖 wrap 的 padding-top 占位即可显示（只需 wrap `overflow: visible` 不变、边界层不裁剪）。

修复：`.cm-table-wrap` 顶部 padding 改为 0（保留底部 12px），pin 以既有绝对定位溢出在表格上边框外；同时核对 `<!-- table-widths: … -->` 注释行的隐藏方式（`table.ts` 隐藏装饰）不再额外占一行高度（若隐藏装饰留了空行，改为 replace 型隐藏/零高）。回归：悬停表格 pin 节点仍出现且可点击插入行列、列宽拖拽命中不变、无横向滚动条；editing 新增「编辑态表格顶部无预留留白」要求。

### D4 引用块默认宽度与正文一致（对账 #8）

现状：编辑态 `.cm-quote-container { max-width: calc(var(--type-measure) + 2em + var(--quote-border-w)) }`（`editor.css:896`），预览态 `.preview-content blockquote { max-width: calc(var(--type-measure) + 2em + 2px) }`（`reader.css:703`）。这是为「边框+左右 padding 2em」做外扩补偿的边框盒口径，导致引用卡片外沿比正文宽 2em。

修复：两态默认宽度都改为与正文同宽——`max-width: var(--type-measure)`，`box-sizing: border-box`，内边距（`padding: 0.7em 1em`）在卡片内收敛；缩进档（`data-quote-indent=1..3`）的 `max-width` 与 `margin-inline-start` 算式同步减掉原 `+2em` 补偿，保持右缘不越正文。同步修订 editing E-8 引用条款（去掉 `+2em+2px` 外扩）并新增「引用块默认宽度与正文一致」场景；预览态与编辑态左右缘仍对齐（≤2px）。与 OPEN #893（E-23 块宽度统一，涉代码块/引用块边框盒口径）关系：本票只改「引用块默认宽度＝正文列宽」，不扩散到代码块/表格等其他块型，设计注明避免反向冲突。

### D5 格头关闭与预览/编辑切换收进更多菜单（对账 #9，数据面）

现状格头右侧有独立模式按钮（`data-testid` 类 `eye`/`pencil`，`PaneTreeView.tsx:860-872`）、全屏按钮、⋯ 菜单、关闭按钮（`pane-close`，`:987`）。⋯ 菜单项唯一来源为数据面 `menus.default.json` 的 `pane-header` 组（当前 7 项：新建文件/分享/右分/下分/源码模式/定位/演示），经 `getMenuItems("pane-header")` 读取并由 `PaneTreeView.tsx` `runMenu` 分派。

修复：
- `menus.default.json` 的 `pane-header` 组新增两项：`pane-mode-toggle`（label「预览/编辑切换」或按当前态文案，icon 复用 `eye`/`pencil`，action `toggleMode`）与 `pane-close`（label「关闭此格」，icon `close`，action `closePane`），排在既有项之后；关闭项仅在可关闭格由 UI 过滤/禁用。
- `surfaces.rs` 的 `menu_action_allowed` 查 `commands.default.json` 命令目录：需把 `toggleMode`、`closePane` 加入 `src-tauri/src/resources/commands.default.json`（或沿用目录中既有 id），否则 `validate_menu_item` 会静默过滤新项（这正是数据面校验落点）。
- `src/lib/paneHeaderMenu.ts` 的 `PaneMenuAction` 联合补 `"toggleMode"`、`"closePane"`；`PaneTreeView.tsx` 的 `runMenu` 补两个 case（`toggleMode` → `setMode(nextPaneMode(editorMode))`；`closePane` → `store.closePane(leafId)`，不可关闭格不显示）；移除格头独立的模式按钮与关闭按钮（全屏按钮保留）。
- 修订 navigation「页签条与格头」要求与场景（格头右侧只留全屏图标 + ⋯ 菜单；⋯ 菜单项集更新；场景「⋯ 菜单项」同步）；`e2e/mocks/tauri-mock.js` 若内嵌菜单默认数据同步；更新 `e2e/pane-header.spec.ts` 等格头 e2e。
- 数据面六栏见下节；票 5.1 认领全部六落点。

### D6 页签间距取消（对账 #10）

现状 `TabBar.tsx:768` `.tab-strip` 使用 `gap-8`（32px），与 navigation 规格「相邻页签之间的间距 SHALL 为 32px（容差 ±2px）」一致。

修复：页签条 `gap-8` 改为 `gap-0`（保留页签内 `px-2.5` 内边距与图标/标题间距离）；修订 navigation「页签条与格头」要求（相邻页签间距 32px → 0px）与场景「页签间距为指针尺寸」（改名「相邻页签零间距」，断言 0px ±1px），同步「窗格变窄时页签等比收缩」场景里的 32px 表述；更新/新增 e2e 间距断言（改前 32px，改后 0px）。数据面无。注意「页签名无省略号 / 硬裁」等既有场景不受影响。

### D7 跨格式粘贴按目标文档格式规范化（对账 #11）

现状：`ContentArea.tsx:177-232` 的 `handlePaste` 只处理图片文件，文本粘贴交回 CM6 默认（取 `text/plain`，源格式符号会原样进入文档）；表格单元格 `contenteditable` 粘贴走浏览器默认或 `table.ts:2383` 纯文本路径；HTML 可视化编辑（`HtmlVisualEditor.tsx`）无粘贴清洗。

修复：新增纯函数模块（如 `src/lib/pasteNormalize.ts`），输入 `{ html, plain }` 与目标类型，输出规范化文本：
- **markdown（MD 编辑态 CM6）**：有 `text/html` 时用 `DOMParser` 解析并转换为合法 Markdown 子集（段落、换行、粗 `**`、斜 `*`、删除线 `~~`、下划线 `<u>`、行内代码、链接、引用、无序/有序列表；剥离 `style`/`class`/`script`/`style` 标签/注释/Word 条件注释，未知标签降级为其文本）；无 HTML 或解析失败回落 `text/plain` 并经空白归一（BOM/零宽/NBSP 清理、保留换行结构）。目标文档内不出现原始标签字符，由编辑器渲染为格式。
- **html（HTML 可视化编辑）**：有 `text/html` 时按安全白名单（段落/行内语义/列表/链接，剥 `script`/`style`/`on*`/`class`/`id`/`data-*`）清洗后作为 HTML 片段粘贴；无 HTML 则把文本按纯文本转义插入。
- **plain（表格单元格 / 文档属性字段 / 其他纯文本）**：取 `text/plain`（缺省时从 HTML 提取文本），清理零宽/BOM/NBSP 与不可见控制字符；不产生任何标签。
- **稳定与防卡住**：限制输入大小（如 `> 1MB` 截断或只保留纯文本），限制节点遍历上限，解析/转换无回溯正则；空白/无内容粘贴不改变文档、不崩溃。
- 接线：`ContentArea.tsx` 的 CM6 `paste` 事件处理器改为：图片分支保留，富文本/文本分支按目标 markdown 走 `normalizePastedText` 并 `preventDefault` + 插入事务；`table.ts` 单元格 `contenteditable` 的 `paste` 处理器读取 HTML/plain 走 plain 规范化后插入；`HtmlVisualEditor.tsx` 增加 `paste` 监听走 html 规范化。属性字段 `<input>/<textarea>` 原生粘贴已取纯文本，可套用 plain 清洗。
- 新增 editing 要求「跨格式粘贴按目标文档格式规范化」与场景（富文本→MD 无原始标签、HTML 安全子集、纯文本字段无标签、超大剪贴板不卡住）。

## 数据面

<!-- 本批命中信号：菜单项 / 图标 / 开关（DATA_SURFACE_KEYWORDS）+ menus.default.json、tokens.css（DATA_SURFACE_PATHS）。真实数据面：格头 ⋯ 菜单项（menus.default.json pane-header 组 + 命令目录）；其余命中为文档措辞（字段类型「开关」、图标复用），均非可配置面。票 5.1 认领六落点；其余票写「无」。 -->

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D5 | 预览或编辑切换与关闭此格 | design.md 决策 D5 与 navigation delta 先定菜单项集与动作语义，合并后 sync 主规格 |
| 存储 | src-tauri/src/resources/menus.default.json | pane-close | pane-header 组新增 pane-mode-toggle 与 pane-close 项：id/group/order/label/icon/action/enabled 字段完整，label 中文、顺序排在既有项后 |
| 校验 | src-tauri/src/surfaces.rs | validate_menu_item | 新增 action（toggleMode/closePane）入 commands.default.json 命令目录，validate_menu_item 放行、未知 action 继续被过滤；cargo test 通过 |
| 桥接 | src/lib/dataSurfaces/store.ts | getMenuItems | 按 pane-header 组返回生效项供格头渲染，用户覆盖/缺省回落语义不变 |
| 消费 | src/components/Content/PaneTreeView.tsx | runMenu | 格头菜单渲染新项并按 action 分派到模式切换/关闭窗格；独立模式与关闭按钮移除；mock 同步 |
| 回滚 | src-tauri/src/resources/menus.default.json | git revert 单文件 | 出厂默认源即 menus.default.json，revert 单文件恢复原菜单项；无用户数据需快照 |

## 验证策略

- 单测（vitest，真实链路/纯函数）：单选入口列表（13 项、select 位于 boolean 前）；`pasteNormalize` 各目标类型与边界（富文本、纯文本、空、超大、恶意标签）；`menu`/paneHeaderMenu 纯逻辑。
- e2e（Playwright）：doc-property 单选入口与既有单选字段回归、标题栏高度（计算样式）、更多菜单项与关闭/模式切换动作（计算样式 + DOM 节点数）、页签间距 0px、表格顶部 padding=0 与 pin 命中、引用宽度两态断言、粘贴富文本到 MD/HTML/表格/字段。
- 回归样本：中汽文档（frontmatter 含多字段与开关/多选，可验字段类型面板；引用/表格样本在文档内），并覆盖截图场景。
- 真机确认项：标题栏/菜单/表格 pin 命中与粘贴交互在 `npm run tauri dev` 手点关键路径；WKWebView 特有表现仅作防退化 e2e，交付标注「需真机确认」。
- 数据面机检：`./scripts/cw-data-surface.sh new/tickets/diff editor-feedback-1219`；锚点机检：`./scripts/cw-conformance.sh generate/verify editor-feedback-1219`；拆票：`./scripts/cw-tickets-check.sh --change editor-feedback-1219`（草稿 + `--live`）。
