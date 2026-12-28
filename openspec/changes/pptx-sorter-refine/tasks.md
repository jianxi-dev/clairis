# tasks — pptx-sorter-refine

> 1 任务 = 1 票；票标题前缀 `[change=pptx-sorter-refine/<任务号>]`。
> 验收锚点：`openspec/changes/pptx-sorter-refine/anchors.md`（R-1..R-5）。
> 对账：spec issue [#3340](https://github.com/jianxi-dev/clairis/issues/3340) `## 输入对账（6 行）` 已确认（#1 选备选 A 浏览态独立缩放记忆；其余全按默认，2026-12-28）。
> 依赖：1.3 依赖 1.4（整组选择的边框口径）；2.1 依赖 1.1–1.4。
> 票数 5 < 6，不强制 QG-6 集成 checkpoint。
> 无数据面（见 design.md `## 数据面`）。

## 1. 修正任务

- [x] 1.1 `[change=pptx-sorter-refine/1.1]` 幻灯片浏览支持缩放（备选 A：浏览态与阅读态各自记忆缩放）
  - 用户可见结果：进入幻灯片浏览后点工具条 +/-（或 ⌘+/⌘-/⌘0、Ctrl+滚轮/捏合），页网格缩略图随比例等比放大缩小；浏览视图记住自己的缩放，退出再进入不重置；切回阅读视图时阅读视图沿用阅读视图上次的缩放；⌘0 把当前视图复位到 100%；放大后网格仍按窗格宽自动换行
  - 实现：新增浏览态独立 zoom（0.5–3，会话级记忆，与阅读态 zoom 互不覆写）；`.pptx-sorter-grid` 列宽基准 `11.25rem` × zoom（CSS 变量注入）；工具条缩放控件与快捷键按当前视图路由到对应 zoom；页码字号不随缩放（可读性优先）
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts` 扩展（浏览态 + 后网格项宽 ≈ 基准×zoom；⌘0 复位；切视图记忆保留；阅读态缩放语义不回归）
  - 视觉锚点：ledger:pptx 幻灯片浏览与多选选中态
- [x] 1.2 `[change=pptx-sorter-refine/1.2]` Esc 退出幻灯片浏览 + 开关文案互换
  - 用户可见结果：浏览态按 Esc 直接回到阅读视图（已选页保留）；工具条按钮普通态显示「幻灯片浏览」、浏览态显示「阅读视图」，点击互切；演示全屏打开时 Esc 仍优先退出演示
  - 实现：浏览态 keydown（capture）绑定 Escape → 退出（不清选中集）；演示/浮层存在时不抢 Esc；按钮文案与 aria-label 按 sorter 状态互换（aria-pressed 保留）
  - e2e：浏览态 Escape → 页网格节点数 = 0 且选中数保留；文案互换断言；演示态 Esc 优先不回归
  - 视觉锚点：ledger:pptx 幻灯片浏览与多选选中态
- [x] 1.3 `[change=pptx-sorter-refine/1.3]` 分组标题小一号 + 点击分组名选中整组（依赖 1.4）
  - 用户可见结果：分区标题文字比之前小一号；点击分组标题一次选中该分组全部页（已选的其他页保留、计数叠加、重复点击不取消）；无分区的 PPTX 无分组标题不受影响
  - 实现：`.pptx-sorter-section-title` 字号 12px → 11px + `docs/design/system/decisions.md` 追加一行台账；标题改可点击（并入该组 indices 的纯函数 `groupSelection`，忽略修饰键，anchor 更新为组首索引）；无分区平铺态无此交互
  - e2e：点击分组标题 → 该组页全部选中且计数正确、其他已选页保留；字号断言引用台账
  - 视觉锚点：ledger:pptx 幻灯片浏览分组标题字号与整组选择
- [x] 1.4 `[change=pptx-sorter-refine/1.4]` 选中态单边框 + 无修饰键单击替换（缺陷修复）
  - 用户可见结果：单击某页只显示一条强调色边框（当前页改用页码高亮/底色标记，不再叠一条边框）；缩略图栏与幻灯片浏览一致；无修饰键单击其他页时前一页边框消失（选中集替换），点空白清选中后无边框残留
  - 实现：`.pptx-sorter-item` / `.pptx-thumbnail` 的当前页不再画 accent border（改页码高亮 + soft 底），选中页保留 outline；先红复现单击残留根因再修（候选：选中集与 is-selected 类同步竞态）；e2e 计算样式断言（选中页 outline=accent 且 border 透明；非选中当前页无 outline；单击替换后旧页无边框）
  - e2e：`e2e/tauri/pptx-pages-view.spec.ts` 双边框用例改单边框口径 + 新增单击替换断言
  - 视觉锚点：ledger:pptx 幻灯片浏览与多选选中态
## 2. 汇验

- [x] 2.1 `[change=pptx-sorter-refine/2.1]` 全量汇验 + 真机清单（四态 state-coverage；真机清单 `.artifacts/pptx-sorter-refine/real-device-checklist.md` 含「需真机确认」）
  - 用户可见结果：6 条反馈全部用户路径端到端通过；真机清单落档标注「需真机确认」项（WKWebView 缩放记忆、Esc、拖拽圈选、剪贴板）
  - 实现：全量 e2e / vitest / cargo 回归；QG-5 独立探针（构建后逐场景浏览器打开记录用户可见行为 + 四态 state-coverage）；真机清单文档
  - e2e：pptx-pages-view spec 全绿（新增用例 ≥ 6 条）
  - 视觉锚点：design-system:§7.1 控件密度
