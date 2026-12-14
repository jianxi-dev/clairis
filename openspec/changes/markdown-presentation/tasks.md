# 任务 — markdown-presentation

> 1 任务 = 1 票；票标题前缀 `[change=markdown-presentation/任务号]`。
> 4 个顶层任务按垂直切片：1 分页规则 + 演示数据模型（纯函数）/ 2 全屏演示视图（复用渲染管线）/ 3 键盘翻页 + 退出 + 演讲者视图 / 4 入口 + 只读约束 + e2e。
> 数据面：无（见 design.md「## 数据面」说明）；票级第 8 字段标 `无`。

## 1. 分页规则 + 演示数据模型
- [ ] 1 分页规则 + 演示数据模型

  - 1.1 分页规则纯函数：新增 `src/renderers/markdownSlides.ts`，导出 `splitMarkdownSlides(source: string): MarkdownSlide[]`——`---`（thematic break，含 `***` / `___` 等价形态）为主分页符；无 `---` 时按 ATX 标题（`#` / `##`）分节回退；切片对剥离 frontmatter 后的正文进行；代码块 / 围栏内的 `#` 与 `---` 不作分页符。
  - 模块：`src/renderers/markdownSlides.ts`
  - AC：给定一篇含 2 个 `---` 的 Markdown，产物为 3 张有序幻灯片（每张含源区间与渲染 HTML）；给定一篇无 `---` 但含 2 个 `##` 的文档，产物按标题分节；给定一篇代码块内含 `#` 与 `---` 的文档，代码块内不被误切；空文档产物为空数组。
  - **数据面**: 无

  - 1.2 演示数据模型 + 渲染复用：`MarkdownSlide = { index, sourceStart, sourceEnd, html }`；`html` 由既有 `renderMarkdown(slice, { resolveMedia })` 产出（不新写渲染器）；纯函数无副作用，不碰 DOM / store。
  - 模块：`src/renderers/markdownSlides.ts`
  - AC：单元测试断言 `splitMarkdownSlides` 对同一输入返回等价的幻灯片数组（索引连续、源区间不重叠且覆盖正文）；`html` 与 `renderMarkdown` 对同一切片的输出一致；函数不修改入参字符串。
  - **数据面**: 无

## 2. 全屏演示视图（复用渲染管线）
- [ ] 2 全屏演示视图（复用渲染管线）

  - 2.1 只读全屏演示视图：新增 `src/components/Content/PresentationView.tsx`，逐页渲染当前幻灯片 `html`，铺满视口、水平垂直居中、按视口等比缩放（保持宽高比）；不挂载 EditorView、不渲染页签条 / 侧栏 / 属性面板 / 工具条；右下角轻量页码指示 `n / N`。
  - 模块：`src/components/Content/PresentationView.tsx`
  - AC：打开一个含 3 张幻灯片的 Markdown 并进入演示，页面出现全屏只读视图，当前页内容可见、居中、等比缩放；页面上无页签条 / 侧栏 / 工具条 / 保存入口；右下角显示 `1 / 3`。
  - **数据面**: 无

  - 2.2 渲染管线复用 + 零执行：演示视图复用 `renderMarkdown` 与其 post-process（callout / 图片属性 / 公式 / 链接 / 深色变量注入）与既有 sanitize；不执行脚本 / 不加载外链资源；文档内链接在演示态不触发跳转。
  - 模块：`src/components/Content/PresentationView.tsx`、`src/renderers/markdown.ts`
  - AC：打开一个含 callout / 图片 / 公式 / 链接的 Markdown 进入演示，演示视图呈现与预览态一致的排版；含 `<script>` 或外链图片的文档在演示态不发起网络请求、不执行脚本；点击文档内链接不改变演示态。
  - **数据面**: 无

## 3. 键盘翻页 + 退出 + 演讲者视图
- [ ] 3 键盘翻页 + 退出 + 演讲者视图

  - 3.1 键盘翻页与退出：演示态内 `→` / `空格` / `PageDown` 下一页，`←` / `PageUp` 上一页，`Home` / `End` 跳首尾，到头 / 尾停住不循环；`Esc` 退出演示回到进入前视图（保留原页签、原模式、原滚动位置）；键位仅演示态生效，不注册进全局 `keybindings` 数据面。
  - 模块：`src/components/Content/PresentationView.tsx`、`src/components/Content/ContentArea.tsx`
  - AC：进入演示后按 `→` 页码从 `1 / 3` 到 `2 / 3`；按 `空格` 到 `3 / 3`；再按 `→` 停在 `3 / 3`；按 `←` 回 `2 / 3`；按 `End` 到 `3 / 3`；按 `Home` 回 `1 / 3`；按 `Esc` 退出演示，页面回到进入前的视图与滚动位置；演示态外 `→` / `空格` 行为不变。
  - **数据面**: 无

  - 3.2 演讲者视图（可选开关）：演示态内可切换演讲者视图——左「当前页」、右「下一页 + 备注」；备注取该页正文纯文本摘要或 frontmatter `speaker` 字段（若有）；是同一演示态的另一种布局，不引入第二状态机。
  - 模块：`src/components/Content/PresentationView.tsx`
  - AC：进入演示后开启演讲者视图，左窗格显示当前页、右窗格显示下一页与其备注；关闭后回到单页演示；翻页时两窗格同步更新；末页时右窗格显示「末页」而非空白。
  - **数据面**: 无

## 4. 入口 + 只读约束 + e2e
- [ ] 4 入口 + 只读约束 + e2e

  - 4.1 入口与只读约束：当前 Markdown 页签格头 ⋯ 菜单新增「演示」项 + 局部快捷键（仅 Markdown 页签可用，非 Markdown 页签不出现）；空文档 / 无可演示内容不可进入（入口禁用或进入即退出并提示「无内容可演示」）；进入演示不改变文档字节、不触发保存 / 自动保存、不改变页签 `editorMode`。
  - 模块：`src/components/Content/ContentArea.tsx`、`src/stores/editorStore.ts`、`src/stores/index.ts`
  - AC：打开一个 Markdown 页签，格头 ⋯ 菜单出现「演示」项，点击进入演示；打开一个图片 / 视频页签，格头 ⋯ 菜单不出现「演示」项；打开一个空 Markdown，入口禁用或进入即退出并出现「无内容可演示」提示；进入 / 退出演示前后文件字节不变，页签模式与滚动位置保持。
  - **数据面**: 无

  - 4.2 e2e：新增 e2e 覆盖分页、翻页、退出、只读不可编辑、入口可见性与空文档不可进入。
  - 模块：`e2e/tauri/markdown-presentation.spec.ts`
  - AC：e2e 断言含 `---` 的 Markdown 进入演示后页码为 `1 / 3`；按 `→` 后页码为 `2 / 3`；按 `Esc` 退出后页签可见且无编辑 / 保存入口；空文档进入演示出现「无内容可演示」提示；演示态触发 `Cmd+S` 后文件字节不变。
  - **数据面**: 无
