# 设计 — markdown-presentation

> 归属：优先级 9（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「PPT」裁定（44 行）/ §4 优先级 9（59 行）。
> 复用前置：现有 Markdown 渲染管线 `src/renderers/markdown.ts`（`renderMarkdown` + `postProcess` + sanitize + 媒体解析 + 深色变量注入）；既有只读预览视图 `src/components/Content/PreviewView.tsx` 与 `ContentArea.tsx` 的模式切换（preview / edit / source 用 CSS display 切换、不 remount）。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 分页规则（固定规则，非可配置）**：把 Markdown 源按有序幻灯片列表切分，规则固定、不引入用户配置——
  - **主规则**：`---`（CommonMark thematic break，含 `***` / `___` 等价形态）为分页符，其所在位置切分为「上一张结束 / 下一张开始」。
  - **回退规则**：文档不含任何 `---` 时，按 ATX 标题（`#` / `##`）分节——每个一级 / 二级标题起一张新幻灯片（标题本身并入新页正文）。
  - **空文档**：无可演示内容（空 / 纯空白 / 只有 frontmatter）SHALL NOT 可进入演示（入口禁用或进入即退出，见 D5）。
  - 分页只读：切片过程 SHALL NOT 改写文档字节；产物是 `{ index, sourceStart, sourceEnd, html }` 的只读列表。
  - 分页在渲染前对**剥离 frontmatter 后**的正文进行（frontmatter 不参与分页，与 `renderMarkdown` 的 `FRONTMATTER_RE` 剥离同源）。

- **D2 演示数据模型（纯函数）**：新增 `src/renderers/markdownSlides.ts`，导出 `splitMarkdownSlides(source: string): MarkdownSlide[]`——
  - `MarkdownSlide = { index: number; sourceStart: number; sourceEnd: number; html: string }`。
  - `html` 由既有 `renderMarkdown(slice, { resolveMedia })` 产出（同一渲染管线，不另写渲染器）。
  - 纯函数、无副作用、不碰 DOM、不碰 store；输入字符串 → 输出幻灯片数组。
  - 单张幻灯片无上限字节硬门（沿用渲染管线既有约束）；超长文档分页后逐页渲染，避免一次性渲染全文。

- **D3 全屏演示视图（复用渲染管线，不进 CM6）**：新增 `src/components/Content/PresentationView.tsx`——
  - 逐页渲染当前幻灯片 `html`，铺满视口（`position: fixed` 全屏层，或替换内容区为演示层）；水平 / 垂直居中，按视口宽高缩放（`transform: scale(...)` 或等比 `zoom`），保持幻灯片宽高比。
  - **复用 `renderMarkdown`**：不新写 Markdown 渲染器、不复制 sanitize / 媒体解析 / 深色变量注入逻辑；调用既有 `renderMarkdown` 与既有 post-process（callout / 图片属性 / 公式 / 链接）。
  - **不进 CM6**：演示态 SHALL NOT 挂载 EditorView、SHALL NOT 进入编辑 / 源码模式、SHALL NOT 出现保存 / 自动保存入口；`Cmd+S` 在演示态不写回文件。
  - **只读**：演示视图内不可编辑、不可选区工具条、不可触发文档内交互（链接点击行为见 D6）。
  - **无边栏零弹窗**：演示态不渲染页签条 / 侧栏 / 属性面板 / 工具条；唯一 chrome 是右下角轻量页码指示 `n / N`（可自动淡出）。

- **D4 键盘翻页 / 退出 / 演讲者视图**：
  - 翻页：`→` / `空格` / `PageDown` 下一页；`←` / `PageUp` 上一页；`Home` 首张；`End` 末张；到头 / 尾 SHALL 停住（不循环、不越界）。
  - 退出：`Esc` 退出演示，回到进入前的视图（保留原页签、原模式、原滚动位置）。
  - 演讲者视图（可选开关）：双窗格——左「当前页」、右「下一页 + 备注」；备注取该页正文纯文本前 N 字或 frontmatter `speaker` 字段（若有）。演讲者视图是**同一演示态的另一种布局**，不引入第二状态机。
  - 键位 SHALL 与既有快捷键数据面解耦：演示态键位为局部上下文键（仅演示态生效），不注册进全局 `keybindings` 数据面、不与全局键冲突。

- **D5 入口 + 只读约束**：
  - 入口：当前 Markdown 页签 → 格头 ⋯ 菜单「演示」项 + 局部快捷键（仅 Markdown 页签可用）；非 Markdown 页签不出现该入口。
  - **仅在有内容时进入**：空文档 / 无可演示内容 SHALL NOT 进入（入口禁用或进入即退出并提示「无内容可演示」）。
  - 进入演示 SHALL NOT 改变文档本身（字节不变）、SHALL NOT 触发保存 / 自动保存、SHALL NOT 改变页签的 `editorMode`（演示态与 `editorMode` 正交，退出后回到原模式）。
  - 演示态是**只读全屏**，不是新页签、不是新窗口、不是新路由。

- **D6 零执行（铁律）**：演示视图 SHALL NOT 执行任何脚本 / 宏 / 外链资源。复用渲染管线时 SHALL 沿用既有 sanitize 与 CSP 边界（`SANITIZE_CONFIG`、DOMPurify 白名单、媒体解析器）；文档内链接在演示态 SHALL NOT 触发跳转（点击无副作用或仅在新窗口打开本地文档，与预览态同口径）。含脚本 / 外链的元素 SHALL 被既有 sanitize 剥离，不执行。

- **D7 明确不做**：`.pptx` 打开 / 解析（优先级 7 已独立交付，与本需求无关）；导出 pptx；模板市场；编辑 / 保存演示；常驻演示 UI（无边栏、零弹窗）；演示态脚本 / 外链执行；把分页规则做成用户可配置数据面（固定规则，见「## 数据面」说明）。

## 数据面

> 六栏说明：本 change **不引入新的可配置面**——分页规则为固定规则（非用户可配置），演示视图复用既有渲染管线与既有主题 / 图标 / 快捷键数据面，不新增配置字段、不新增数据面文件。脚本 `cw-data-surface.sh new` 因 design / proposal 正文出现「图标」「主题色」「菜单项」等关键词而命中信号，故按契约补六栏表；表中「存储 / 回滚」为「无写入」，真实改动落在规格 / 校验 / 桥接 / 消费四行。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D4,D5,D6,D7 | — | 分页规则 / 只读全屏视图 / 键盘翻页 / 演讲者视图 / 入口 / 零执行写入 `openspec/specs/reading/spec.md`；只读与无边栏语义引 `docs/design/system/spec.md` §7.7（chrome 显隐） |
| 存储 | 无（只读，不落盘） | 无（演示态不写用户数据、不改文档） | 演示不写用户数据、不改配置、不改文档字节；无临时目录残留 |
| 校验 | `src/renderers/markdownSlides.ts` | `splitMarkdownSlides` | 分页规则（`---` 主 / 标题回退 / frontmatter 剥离 / 代码块内不分页）；产物索引连续、源区间不重叠；空文档产物为空数组 |
| 桥接 | `src/components/Content/ContentArea.tsx`、`src/stores/editorStore.ts`、`src/stores/index.ts` | 演示态布尔 + 进入 / 退出 | 演示态与 `editorMode` 正交；进入 / 退出不改变页签模式与滚动位置；`Cmd+S` 不写回 |
| 消费 | `src/components/Content/PresentationView.tsx`、`src/renderers/markdown.ts` | `PresentationView` / `renderMarkdown` | 演示视图复用既有渲染管线（callout / 图片 / 公式 / 链接 / 深色变量）；沿用既有 sanitize 与 CSP；不执行脚本 / 外链 |
| 回滚 | 无（只读） | 缺省即「退出演示」 | 演示不写文件、不写配置；不存在需要回滚的写入，退出演示即缺省 |

> **若实现中确需把分页规则 / 演讲者视图做成用户可配置**（当前设计明确不做），则按 `docs/agents/data-surface.md` 补真实落点并跑 `cw-data-surface.sh new|tickets|diff`；届时本节结论作废。

## 非目标

- `.pptx` 打开 / 解析——不做（优先级 7 已独立交付，与本需求无关）。
- 导出 pptx——不做。
- 模板市场——不做。
- 编辑 / 保存演示——不做（只读）。
- 常驻演示 UI——不做（无边栏、零弹窗）。
- 演示态脚本 / 外链执行——不做（零执行铁律）。
- 分页规则用户可配置——不做（固定规则）。
- 把演示态接入全局 `keybindings` 数据面——不做（局部上下文键）。

## 风险与回退

- **D1 分页规则歧义（`---` 与 `***` / `___` 等价形态）** → 以 CommonMark thematic break 定义为准，复用 marked 既有词法（不另写正则歧义）。
- **D1 标题分节回退误切（`#` 出现在代码块 / 围栏内）** → 分页在剥离 frontmatter 后、按 marked 块边界切分，代码块内 `#` 不作标题（复用既有 `splitTopLevelBlocks` / 块词法）。
- **D2 超长文档一次性渲染** → 分页后逐页渲染，单页失败不影响其它页（错误态见 D5）。
- **D3 演示态误写文档** → 演示态不挂 EditorView、不注册保存路径；`Cmd+S` 不写回。
- **D3 缩放失真** → 等比缩放 + 居中，保持幻灯片宽高比；不做非等比拉伸。
- **D4 键位冲突** → 演示键位仅演示态生效（局部上下文），退出即失效；不注册进全局数据面。
- **D5 空文档进入** → 入口禁用或进入即退出并提示；不出现空白演示。
- **D6 脚本 / 外链** → 沿用既有 sanitize / CSP，不执行。
- **只读无回滚** → 无写入即无需回滚；「退出演示」即缺省。
