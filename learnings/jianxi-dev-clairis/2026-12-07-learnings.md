## 2026-12-07 标注/分栏容器 WYSIWYG 收敛（约 20 提交）

从「容器显示态不渲染媒体」一路收敛到「编辑态正文颜色/底/边框 + 显示态表格色/代码块色/图片圆角与预览一致」。提交 `38a42728`→`f42a257a`。

### 根因层（最值钱）

- **WKWebView 真机问题 headless 根本不复现**：滚动锚定、光标揭示、焦点时序、绘制陈旧在 Chromium 全绿，真机照跳。这类 UI 只能 `npm run tauri dev` 真机验收；headless 只配当「防退化守卫」，不能当验收证据。前期几次用 headless 试图复现纯属浪费轮次（AGENTS.md 早有此条）。
- **拦截/守卫类改动先证明「代码真的跑到」再谈效果**：裁剪跳顶一开始堆「锁所有 scroller」，没先打点确认命中路径，绕约 40 轮（见 `docs/agents/incident-crop-jump-1678.md`）。任何拦截/白名单/门禁，落地前先用 DEV 打点或一次性日志证明「真的会执行」。
- **症状 ≠ 根因**：「跳跃/抖动/卡编辑态」反复出现时一次次在症状层打补丁（锁滚动→pin→同帧拉回→`scrollIntoView:false`→同步 scroll 监听）。真根因是**提交时机与焦点顺序**（工具条按钮抢走焦点导致 blur 提交没触发，`fa87f050`）。先答「哪个事件、哪次 scroll、哪个 focus 触发」，一个补丁说不清「为什么治本」就还是猜。

### 模式层（可复用判断）

- **容器显示态 = widget DOM，预览样式作用域到不了——系统性坑**：`.preview-content` 管不到 `.cm-callout-content` / `.cm-column-body`。表格、`hr`、代码块、`mdb-color-*`、图片圆角，全是同一类「预览有、容器没有」，这轮补了 4 次才发现同根因。**对策**：给所有容器渲染正文加共享类 `cm-rendered-md`，预览镜像样式只写一次挂它（本次落地），以后新增容器只要加这个类即可。
- **颜色系统先画赋值链路再改**：`--callout-text` 只由 `{text=}` 设；tone 类只设 bg/border 不设 text；嵌套编辑器正文走 `.cm-editor .cm-content` 默认色。曾把「改后文字色/透明底/黑块/边框」拆成四轮。改颜色前先列「哪个属性 → 哪个 CSS 变量 → 哪个元素」。
- **区分「继承」与「作用域」**：代码块变色是**继承**（`.cm-callout-content { color }` 渗下去）；单元格丢绿是**作用域**（`.mdb-color-*` 只在 `.preview-content`）。排查看 `getComputedStyle` 的值**来源**，别凭感觉。
- **行内 code 规则会误伤代码块**：`.cm-columns code` 把列内所有 `<code>` 当行内代码上色/加边框，代码块里的 `<code>` 也被命中。用更高优先级的 `.cm-rendered-md .code-block pre code` 重置（`background:none;border:0;padding:0;color:var(--app-text)`）才分离。

### 验证层

- **计算样式探针 > 截图，用于判「值对不对」；截图用于判「看着对不对」**：颜色/圆角/`outlineStyle` 用 `getComputedStyle` 精确断言（如 `outlineStyle:none`、`border-radius:6px`、`#1a7f37`），终判再配截图。
- **维护「已知既有失败清单」，区分回归**：`callout-color:181`、`image-align-anchor:251`、`image-block-edit:231/540`、`image-crop-session:99/434` 是旧代码就挂的，每次 e2e 对比清单，别误报成回归。
- **每轮收口固定动作**：`npx tsc --noEmit` + `bash scripts/css-manifest-check.sh` + 相关 e2e + 真机手点关键路径。缺一次就「编译过但行为没验收」。

### 协作/流程层

- **让用户给「三态截图」是最高效的诊断输入**：这次用户直接给「预览态 / 编辑态未进标注 / 编辑态进入标注」三张对比图，一眼锁定「显示态标注丢样式」，比来回问答快十倍。主动请用户按状态截图。
- **并行 worktree 端口混淆是第一嫌疑**：「改了代码测试结果不变 / 日志没新探针」时先确认 dev server 属于当前 worktree（`lsof -p $(lsof -ti:PORT)`），别怀疑代码。auto-4(1424) 与 main(1420) 本会话踩过。
- **最小 diff + 复用既有模式**：修 `mdb-color` 用 `:is()` 扩展现有选择器（复用同值、单处维护），不新抄一份 hex。
