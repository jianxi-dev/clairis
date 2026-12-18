> 垂直切片（QG-7）：每票做完用户能看到点东西。每行 `｜` 后为票面元数据（数据面 / 粒度 / 视觉锚点 / 接线归属），供 to-tickets 继承（C8/C10 机检）。
> 1 task = 1 ticket。数据面机检 SKIP（`cw-data-surface.sh new` 未命中信号），全部为「无」。

## 1. 悬停浮层与拖拽收起

- [x] 1.1 隐藏态悬停浮层核心：入口 pointerenter/leave 绑定（dwell 90ms 打开、飞过不开）；浮层 = ReadingRail 内容复用（portal，不复制列表渲染逻辑），宽度 280px 贴左缘浮于正文之上（不挤压正文）；「入口 ∪ 浮层」并集保持（R1 进入即取消排期）；离开并集宽限 120ms 收起（上限 150ms）；入口与浮层间隙透明内边距桥接（R2）；e2e：唤出 / 飞过不开 / 并集保持 / 宽限收起 / 几何断言（宽度 280px、贴左缘、正文不变）。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§布局｜接线归属: 无新增导出（改 `PaneTreeView.tsx` + `ReadingRail.tsx` + 浮层样式）
- [x] 1.2 逃生与可访问性 + 显示态共存：外部点击（入口/面板分别 contains 守卫）、Esc（归还焦点到入口）、页面滚动（capture）、resize 关闭；卸载清 timer 与监听器；入口 `aria-haspopup` + `aria-expanded` 真实状态；键盘通路（聚焦 Enter 打开、Esc 归还焦点）；显示态悬停无效果；点击 / `⌘\` 持久两态切换回归；e2e：Esc / 滚动 / 外部点击 / resize / 显示态 no-op / 持久切换往返 / 键盘通路。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§布局｜接线归属: 无新增导出（改 `PaneTreeView.tsx` + `ReadingRail.tsx` + 浮层样式）｜Blocked by: 1.1
- [x] 1.3 分隔线拖拽收起 + 勘误登记：显示态向左拖动栏与窗格分隔线至最小宽度（240px）以下松手 → 栏收起为隐藏态（宽度记忆保留，再展开恢复记忆值）；≥240px 松手保持显示并持久化；浮层形态不适用（浮层不可拖拽）；approved 设计勘误索引追加一行（layout-portal §4 勘误之上：隐藏态入口悬停浮层 + 拖线收起）；e2e：拖线收起 / 记忆恢复 / ≥240 保持。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§布局｜接线归属: 无新增导出（改栏容器 resize 路径 + `docs/design/approved/README.md` 勘误索引）
