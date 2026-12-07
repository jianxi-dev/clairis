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

## 2026-12-07 editor-surface-batch21 前四票（#2226 / #2228 / #2230 / #2231）

### 根因层（最值钱）

- **#2226（PR #2239）重启后恢复页签误标蓝点**：根因 = `restorePaneLayout` 回填走 `updateTabContent`，而 `withTabContent` 无条件置 `dirty:true`；修复 = 改走 `refreshTabContent` 干净语义。学习点：**「恢复/导入/回填」类写入必须与「用户编辑」写入区分脏语义——凡是从磁盘灌回内存的路径，先查它用的是哪个 writer，别让它触发 dirty**。视频/PDF 页签不跑编辑器，它们的脏只可能来自这类回填，是排查此类 bug 的强判据。
- **#2228（PR #2238）第 3 层列表行内回车文字跑到 `-` 前**：票面假设（插入位置/缩进捕获错）错误；实测根因 = `smartEnter` 的行内守卫提前 `return false`，把 Enter 交回 CM6 markdown 的 `insertNewlineContinueMarkup`，在光标处劈行。修复 = 列表分支插入点归位 `line.to`；非列表行保持默认断行。学习点：**keymap 里「守卫 return false」等于把该键交给下一个 handler——改 Enter 行为先画清楚 handler 优先级链（`Prec.highest` vs markdown keymap），行内/行尾两种光标位置分别验证**。测试教训：用 `runScopeHandlers` 驱动真实 keymap，能直接暴露「谁接管了 Enter」。
- **#2230（PR #2240）标注标题空白区点击弹菜单**：根因 = document capture 阶段 `pointerdown` 的白名单 `isCalloutControl` 漏了 `.cm-callout-header`（标题在 header 内），capture 挡不住 bubble 的 `stopPropagation`。修复 = 白名单补 header + DEV 门控探针。学习点：**capture 阶段拦截要按「结构祖先」圈白名单而不是只列叶子控件**；探针用 `import.meta.env.DEV` 门控，不污染生产。
- **#2231（PR #2241）关爱模式新增「超大」档 1.4**：数据面改动的完整同步清单 = `care-scale.default.json` + `surfaces.rs` 默认/校验测试 + `config.rs` 白名单/`SKILL_MAP` + TS 类型两处硬编码（`useConfig` 校验 + `SettingsView` 档位 id）+ `ai_agent` reset 测试 + `SettingsView`/`paneScale` 测试。学习点：**加数据面档位 = 7 处同步，漏一处则新档选不中或校验失败；1.4 是 step 0.05 合法值（0.8+12×0.05），边界不变**。

## 2026-12-07 editor-surface-batch21 二波四票（#2227 / #2237 / #2229 / #2232）

### 根因层（最值钱）

- **#2227（PR #2243）MD 右缘多余细线**：残留元素 = `.cm-table-drop-line.cm-table-drop-line-col`（2px 主色、整表高）。双根因：① `BAR_DRAG_DATA` 常量写成 `"barDragging"`（dataset key），而清理用 `removeAttribute` 需要属性名 `data-bar-dragging` —— 常量与用法语义错配导致标记删不掉；② 取消路径不全（Escape 只绑 view.dom，无 window blur、无表外 pointerdown）。修复 = 统一 `clearBarDragArtifacts`/`abortBarDrag`，Escape 改 window 捕获，补 blur 与表外 pointerdown。学习点：**`dataset.foo` 与 `removeAttribute("data-foo")` 是两套命名，常量命名必须以「用在哪个 API」为准；凡是「取消/清理」类逻辑，画一张全路径表（pointerup/pointercancel/Escape/blur/表外点击/widget 销毁）逐条勾，漏一条就残留**。
- **#2237（PR #2242）最大化按钮与首页签间拖动冒出无意义浮层**：该区域属窗口控件避让带，却被当格拖拽入口。修复 = PaneHeader 拖拽起手处加 `closest('[data-testid="window-controls-reserve"]')` 守卫。学习点：**拖拽类交互的「起手区」要显式排除窗口控件避让带；守卫加在 drag-start 判定最外层，一处拦截优于在每个后续路径兜底**。
- **#2229（PR #2244）大纲面板拖高后不再随窗格适配**：拖拽落定写死内联 `height`，其优先级高于 max-height，窗格变化只更新 maxHeight 被压制。修复 = 窗格本地高度变化的 effect 里清 `size.h`；用 `prevPaneLocalHeightRef` 区分「窗格真实变化」与「仅关爱缩放变化」。学习点：**内联 `height` 与 `max-height` 同时存在时前者赢；「用户拖拽持久化值」必须有一个失效条件（容器变化即清），否则任何自适应都被写死值打败；同一数值因两种来源（窗格/缩放）变化时，用 ref 记上一帧以区分来源**。
- **#2232（PR #2245）关爱缩放≠1 时大纲指示条随指针漂移**：`clientY - ulRect.top`（视觉像素）被直接写入 scale 容器内的本地像素（indicator top / ghost translate），漂移 ≈ 视觉偏移×(scale−1)。修复 = 复用同文件既有 `visualToLocal(..., panelZoom)`，zoom=1 恒等。实测 11.31/31.31px → 0.00。学习点：**scale/zoom 容器内的一切坐标写入前先问「这是视觉像素还是本地像素」；同模块已有换算工具就用它，别手写除法**。CI 教训（Px gate）：修复顺带加的 2 处裸 28px 被 `scripts/check-px.mjs` 拦下 —— 视觉数值只走 token/既有变量，改 CSS 前本地先跑 check-px。

## 2026-12-07 第二波收尾（#2248 / #2251 / #2253）

### 根因层（最值钱）

- **#2248/#2249（PR #2261）列表深度两套口径**：主装饰按 `buildBlockTree` 树深，标注/容器显示态按行启发 `floor(indentLen/2)`，4 空格缩进一层时标注内第 3 层被读成第 5 层；`LIST_DEPTH_CAP=6` 又分散在 clamp、Tab 守卫、装饰定档类表三处。修复 = 树深单一来源 + 内联 `--list-depth` + CSS `calc` 缩进（8 层视觉饱和、逻辑不限）+ 退役定档类。学习点：**同一定义多处硬编码的 cap/常量，改动前先 grep 全部消费点；深度/层级语义必须单一口径，行启发只能作回落**。另：`check-tokens` 首次推送失败 —— 新 CSS 自定义属性必须先在 `:root` 显式定义，token gate 会拦未定义变量。
- **#2251（PR #2260）数据面合并语义**：DS-10 规格写「按 id 并入」，实现却把覆盖当全量清单（默认未列出的 id 不补回）；surface 的 `merge: ById` 字段根本没有消费点读取。修复 = 接通 merge 字段，ById 面做真并集。学习点：**spec 措辞与实现冲突时，先找「声明的字段是否真的被消费」——字段存在≠生效；数据面新增默认项后，任何旧全量覆盖都会永久掩蔽它；AI 写边界会把有效集合固化成覆盖，放大这个问题**。
- **#2253（video-embed-artplayer: #2254/#2255/#2256，PRs #2263/#2264/#2262/#2265）视频引擎统一**：主预览路径早已 ArtPlayer，缺口在四处旁路 —— 编辑态视频块（原生 `<video>`）、容器内嵌（block-dom `renderMediaElement`）、悬浮预览窗（完全绕过 hydrate）、在线 URL（iframe 第三方播放器，受防盗链约束不可换引擎，写规格约束即可）。修复模式 = 占位容器（`data-media-slot/src/from`）+ ViewPlugin 注册 + 既有 `MediaPlayerHost` embedded 覆盖层，eq 纳入 `_from`、updateDOM 只刷 dataset 保证播放连续；编辑态覆盖层 `pointer-events:none` 保占位可选中。坑：表格单元格此前没传 `resolveEmbed`（视频退化为链接文本）；callout/columns 就地编辑器需要 `mediaFromBase` 注入。学习点：**「统一某能力」先枚举全部渲染旁路（编辑态/容器/悬浮窗/在线源），再评估每条旁路的技术可行性 —— 在线源这类受外部约束的要在规格里写约束，不要假装能统一**。
- **Px gate 纪律（batch21 教训，本轮复用）**：分支落后 main 时重新生成 px-baseline 会让本地绿而 CI 红；正确做法 = rebase 到最新 main + 从 main 还原基线文件，永不手改基线。
