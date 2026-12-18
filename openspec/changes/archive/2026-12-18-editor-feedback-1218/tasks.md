# 任务 — editor-feedback-1218

> 1 任务 = 1 票；票标题前缀 `[change=editor-feedback-1218/<任务号>]`。
> 视觉锚点：`design-system:§7.5;ledger:页签条`（页签）/ `ledger:块手柄`（手柄）/ `ledger:文字工具条`（工具条）；手柄与菜单几何判据以 openspec `editing` E-17 delta 为准。
> 依赖：1–6 相互独立；7（解析一致）Blocked by 6（共享 list 装饰与深度真相源）；9（格式刷）先于 10（撤销守卫，共享 floating-toolbar.ts）；8 独立。

## 1. 页签重新加载

- [x] 1.1 `[change=editor-feedback-1218/1.1]` 页签菜单「刷新」改名「重新加载」+ 修 MD 页签空转
  - 用户可见结果：右键 MD 页签点「重新加载」必有可见效果（视图以磁盘内容对齐）；有未保存改动时先弹确认，确认后以磁盘为准重灌；菜单文案显示「重新加载」
  - `menus.default.json` label 改名（唯一数据面）；TabBar reload case 脏页签弹确认后走既有 `open_file_direct` 重读；`withTabContent` 内容未变时也推 contentRevision（最小 diff 实现强制重灌）；navigation delta 同步顺序约束
  - e2e：未改动页签点击后视图重灌；脏页签确认/取消两分支；菜单文案断言
  - **数据面**: 负责「存储/校验/消费/回滚」四落点（label 改名 + surfaces 校验回归 + TabBar 消费回归 + revert 即回滚）；规格落点由本 change delta 承载、桥接零改动
  - **视觉锚点**: `design-system:§7.5;ledger:页签条`

## 2. 滚动黑区

- [x] 2.1 `[change=editor-feedback-1218/2.1]` 滚动出界不再露出黑色底
  - 用户可见结果：预览页签与浏览器页签滚到顶/底继续滚动，出界区域呈主题底色，无黑色裸露
  - `.content-scroll` 补 `overscroll-behavior-y: contain`；html/body 铺 `var(--app-bg)` 兜底；BrowserView 侧先读 #2809 方案、最新构建真机复现定性后按结果补漏
  - e2e 防退化守卫（容器样式计算断言）；WKWebView 表现标注需真机确认
  - **数据面**: 无
  - **视觉锚点**: `ledger:页签条`

## 3. 新增手柄菜单锚定

- [x] 3.1 `[change=editor-feedback-1218/3.1]` 空行「+」菜单贴手柄右缘弹出，位置稳定
  - 用户可见结果：空行「+」唤出的插入菜单位置固定贴手柄右缘向右；不同指针落点、hover 与按压多路径位置一致，不随鼠标抖动
  - block-handle 空行分支 anchor 从指针坐标改手柄元素矩形（`getBoundingClientRect`）；按压路径同步同锚点；与 block-menu `anchorRectAt` 口径对齐
  - e2e：两次唤出菜单位置差 ≤2px（计算样式断言）
  - **数据面**: 无
  - **视觉锚点**: `ledger:块手柄`

## 4. 转换手柄顶部对齐

- [x] 4.1 `[change=editor-feedback-1218/4.1]` 转换手柄统一与块顶部对齐
  - 用户可见结果：标题/高亮/标注/表格手柄都与块顶对齐（不再一高一低）；图片/视频手柄既有锚点（六点、与标题手柄中心差 ≤2px）不变
  - `block-handle.ts` position() WIDGET_SELECTOR 分支垂直居中改顶部对齐；引用容器内嵌套分支同步；E-17 既有 mermaid/图片锚点 e2e 防退化
  - e2e：四类块手柄顶缘与块顶缘差 ≤2px（计算样式）
  - **数据面**: 无
  - **视觉锚点**: `ledger:块手柄`

## 5. 转换手柄图标

- [x] 5.1 `[change=editor-feedback-1218/5.1]` 任务/视频/引用块手柄显示正确类型图标
  - 用户可见结果：任务块手柄显示任务（勾选框）图标而非无序列表；视频块手柄显示视频图标而非文本；引用块手柄显示引用图标而非文本
  - 先以中汽文档独立复现锁定 block-model 三处判定漏洞（任务判为 list、视频未识别为媒体块、引用未识别；DQ-2），修判定不改映射表；中汽文档作回归样本
  - e2e：三类块手柄图标断言；中汽文档样本回归
  - **数据面**: 无
  - **视觉锚点**: `ledger:块手柄`

## 6. 任务列表编辑态

- [x] 6.1 `[change=editor-feedback-1218/6.1]` Tab 一次=视觉一级；光标落勾选框后；行首退格先退层
  - 用户可见结果：一级任务按 Tab 进二级，缩进量与预览一致（一次一级）；光标显示在勾选框之后正文处；行首退格先退一层再合并
  - `indentList`/`outdentList` 步长与 CSS 1.5em 对齐（弃 markerLen 插空格）；checkbox 命中/行点击后光标归位正文首；`smartBackspace` 行首补退层语义
  - e2e：Tab 缩进计算样式断言；光标坐标断言；行首退格两分支
  - **数据面**: 无
  - **视觉锚点**: `ledger:块手柄`

## 7. 任务列表编辑/预览一致

- [x] 7.1 `[change=editor-feedback-1218/7.1]` 缩进任务行两态深度一致；预览嵌套任务无多余符号
  - 用户可见结果：中汽文档「空行+2 空格缩进任务行」编辑态与预览态缩进一致；预览嵌套空任务前无无序列表圆点
  - 统一编辑态（树深度+行启发回落）与预览（marked 解析）深度口径；`reader.css` `li:has(> input)` 选择器放宽（或 marked 渲染层修正）
  - e2e：两态同文档深度对比断言；预览嵌套任务符号断言；中汽文档 L26-33 回归
  - **数据面**: 无
  - **视觉锚点**: `ledger:块手柄`

## 8. 下划线恢复默认

- [x] 8.1 `[change=editor-feedback-1218/8.1]` 恢复默认完整剥除带 style 的下划线标签
  - 用户可见结果：选中带样式下划线文字点「恢复默认」后还原为默认正文；光标折叠在下划线内也能剥除
  - restore 分支按带属性标签对整体剥离；diff 区间改为按命中标签直接构造；折叠选区先扩标签对；单测覆盖带 style 样本（中汽 L19-23 形态）
  - e2e/单测：带属性标签剥离断言；折叠选区分支
  - **数据面**: 无
  - **视觉锚点**: `ledger:文字工具条`

## 9. 格式刷状态机（P0）

- [x] 9.1 `[change=editor-feedback-1218/9.1]` 格式刷仅作用选区段落，双击粘滞可退出，卡死根除
  - 用户可见结果：单击格式刷只对选中文字应用格式（后续段落无格式变化、无额外蒙层）；双击粘滞模式逐段刷、Esc/再点/失焦退出，全程不卡死；下划线刷不外溢
  - `applyMarks` 段落夹取（`doc.lineAt`）；painter 重入守卫（dispatch 期间 update 跳过）；`underlinePatchText` 从整篇重写收敛为选区邻域；「下滑图标变红」随票真机复现排查（独立根因另开票）
  - e2e/单测：状态机迁移纯函数断言；单击/双击行为断言；真机回归双击卡死复现场景
  - **数据面**: 无
  - **视觉锚点**: `ledger:文字工具条`

## 10. 撤销不弹工具条

- [x] 10.1 `[change=editor-feedback-1218/10.1]` Ctrl+Z 后文字工具条不再弹出
  - 用户可见结果：选中文字后按 Ctrl+Z 撤销，工具条保持隐藏；正常拖选/键盘选区仍正常弹出
  - `scheduleShow` 前加 undo/redo 事务守卫（floating-toolbar 与 horizontal-toolbar 两处）
  - e2e：撤销后工具条节点数=0 断言；正常选区弹出回归
  - **数据面**: 无
  - **视觉锚点**: `ledger:文字工具条`
