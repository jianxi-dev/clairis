# Tasks — drawio-sidebar-picker-fixes

## 1. 折叠单图标、右格式面板与形状选择浮层修复

- [x] 1.1 `[change=drawio-sidebar-picker-fixes/1.1]` 合并折叠/展开为单个上下三角图标、修复右侧格式面板布局、修复形状选择浮层离开隐藏与预览方向
  - **做什么**: `biaoyue.html` 将折叠/展开两按钮改为单状态切换按钮（动态上下三角）；将 `.geSidebarContainer > div:first-child` 滚动规则限定到非 Format 容器；重写 `ensureShapePickerGrace`（坐标判定、强制单浮层、离开即隐藏与 tooltip 清理）并包装 `Sidebar.prototype.getTooltipOffset` 按浮层方向定位预览；更新 e2e（导航/refine）新增格式面板与形状浮层用例与 state-coverage。
  - **为什么**: 用户要求折叠展开单图标上下三角切换；右侧格式面板布局被上一轮左侧栏 CSS 破坏；vsdx 形状选择浮层离开不消失且预览方向不对；磁贴/分类交互按用户要求暂停。
  - **验收**: 打开页面仅 1 个折叠/展开切换图标（初始有分类展开显示向上三角/折叠所有，折叠后变向下三角/展开所有，再点恢复）；右侧格式面板标题区高度恢复 34px 且样式/文本/排列列紧凑正常；形状选择浮层鼠标离开后立即不可见且页面最多 1 个浮层，向东/西展开时悬停预览分别位于浮层右侧/左侧且不出屏；磁贴/分类交互无改动；tsc/vitest/e2e/openspec/data-surface 通过。
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
